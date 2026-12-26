import type { Tx } from './db.ts';

export const ACCOUNTS = {
  perjalanan: 'Kas di perjalanan, QRIS',
  bank: 'Bank',
  mdr: 'Beban MDR',
  selisih: 'Selisih pencairan',
  tak_dikenal: 'Penerimaan tanpa nota',
  penjualan: 'Penjualan',
} as const;
export type Account = keyof typeof ACCOUNTS;

export async function post(tx: Tx, happenedAt: Date, memo: string, amounts: Partial<Record<Account, number>>, creditId: number | null = null) {
  const entries = Object.entries(amounts).filter(([, amount]) => amount);
  if (!entries.length) return;
  const [journal] = await tx.query<{ id: number }>(
    'insert into journal (credit_id, happened_at, memo) values ($1, $2, $3) returning id', [creditId, happenedAt, memo]);
  await tx.query(
    'insert into entry (journal_id, account, amount) select $1, account, amount from jsonb_to_recordset($2::jsonb) as e(account text, amount bigint)',
    [journal!.id, JSON.stringify(entries.map(([account, amount]) => ({ account, amount })))]);
}

/** Penjualan diakui kotor pada tanggal transaksi. Dananya belum di bank, jadi parkir di kas di perjalanan. */
export async function postSales(tx: Tx, importId: number) {
  const days = await tx.query<{ at: Date; day: string; total: number }>(`
    select min(paid_at) as at, to_char(paid_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as day, sum(amount)::bigint as total
    from sale where import_id = $1 group by day order by day`, [importId]);
  if (!days.length) return;
  const journals = await tx.query<{ id: number }>(`
    insert into journal (happened_at, memo)
    select at, 'Penjualan QRIS ' || day from jsonb_to_recordset($1::jsonb) as d(at timestamptz, day text) order by day returning id`,
    [JSON.stringify(days)]);
  await insertEntries(tx, journals.flatMap(({ id }, i) => [
    { journal: id, account: 'perjalanan', amount: days[i]!.total }, { journal: id, account: 'penjualan', amount: -days[i]!.total },
  ]));
}

interface Payout { credit: number; at: Date; amount: number; known: number; unknown: number; fee: number }

/**
 * Dana masuk ke bank. Bagian yang punya nota mengurangi kas di perjalanan, sisanya masuk penerimaan tanpa nota,
 * dan beda antara uang masuk dengan nilai bersih laporan masuk selisih. `direction` -1 membuat jurnal balik.
 */
export async function postPayouts(tx: Tx, creditIds: number[], direction: 1 | -1 = 1) {
  if (!creditIds.length) return;
  const payouts = await tx.query<Payout>(`
    select c.id as credit, c.booked_at as at, c.amount,
      coalesce(sum(l.gross) filter (where l.sale_id is not null), 0)::bigint as known,
      coalesce(sum(l.gross) filter (where l.sale_id is null), 0)::bigint as unknown,
      sum(l.fee)::bigint as fee
    from credit c join batch b on b.credit_id = c.id join line l on l.batch_id = b.id
    where c.id = any($1::bigint[]) group by c.id order by c.booked_at, c.id`, [creditIds]);
  const journals = await tx.query<{ id: number; credit: number }>(`
    insert into journal (credit_id, happened_at, memo)
    select credit, at, $2 from jsonb_to_recordset($1::jsonb) as p(credit bigint, at timestamptz) returning id, credit_id as credit`,
    [JSON.stringify(payouts), direction === 1 ? 'Pencairan QRIS' : 'Jurnal balik: pencairan QRIS dibatalkan']);
  const journalOf = new Map(journals.map((j) => [j.credit, j.id]));
  await insertEntries(tx, payouts.flatMap((p) => {
    const amounts: Partial<Record<Account, number>> = {
      bank: p.amount, mdr: p.fee, perjalanan: -p.known, tak_dikenal: -p.unknown, selisih: p.known + p.unknown - p.fee - p.amount,
    };
    return Object.entries(amounts).map(([account, amount]) => ({ journal: journalOf.get(p.credit)!, account, amount: amount * direction }));
  }));
}

async function insertEntries(tx: Tx, entries: { journal: number; account: string; amount: number }[]) {
  await tx.query(`
    insert into entry (journal_id, account, amount)
    select journal, account, amount from jsonb_to_recordset($1::jsonb) as e(journal bigint, account text, amount bigint) where amount <> 0`,
    [JSON.stringify(entries)]);
}
