import { matchCredits, matchSales, type BatchItem, type CreditItem, type LineItem, type SaleItem } from '../domain/match.ts';
import type { Tx } from './db.ts';
import { UserError } from './errors.ts';
import { post, postPayouts } from './ledger.ts';

const ms = (column: string) => `(extract(epoch from ${column}) * 1000)::bigint`;

export interface MatchCount { sales: number; credits: number; suggestions: number }

/** Mencocokkan semua yang masih terbuka. Aman dijalankan berulang kali: yang sudah berpasangan tidak disentuh. */
export async function runMatching(tx: Tx): Promise<MatchCount> {
  const sales = await tx.query<SaleItem>(`
    select s.id, s.ref, s.amount, ${ms('s.paid_at')} as "paidAt" from sale s
    where not s.held and not exists (select from line l where l.sale_id = s.id) order by s.paid_at, s.id`);
  // Kembaran dari baris yang sudah berpasangan adalah catatan dobel, bukan calon.
  const lines = await tx.query<LineItem>(`
    select l.id, l.ref, l.gross, ${ms('l.paid_at')} as "paidAt" from line l
    where l.sale_id is null and not exists (select from line t where t.ref = l.ref and t.sale_id is not null) order by l.paid_at, l.id`);
  const bySale = matchSales(sales, lines);
  if (bySale.matches.length) {
    const moved = await tx.query<{ gross: number; paid: boolean }>(`
      update line l set sale_id = m."saleId", method = m.method
      from jsonb_to_recordset($1::jsonb) as m("saleId" bigint, "lineId" bigint, method text), batch b
      where l.id = m."lineId" and b.id = l.batch_id returning l.gross, b.credit_id is not null as paid`, [JSON.stringify(bySale.matches)]);
    await reclassify(tx, moved.reduce((n, l) => n + (l.paid ? l.gross : 0), 0), 'Nota susulan untuk dana yang sudah cair');
  }

  const batches = await tx.query<BatchItem>(`
    select b.id, sum(l.net)::bigint as net, ${ms('max(l.paid_at)')} as "closesAt"
    from batch b join line l on l.batch_id = b.id where b.credit_id is null group by b.id`);
  const credits = await tx.query<CreditItem>(`
    select c.id, c.amount, ${ms('c.booked_at')} as "bookedAt" from credit c
    where not c.held and not exists (select from batch b where b.credit_id = c.id)`);
  const byCredit = matchCredits(batches, credits);
  if (byCredit.matches.length) {
    await tx.query(`
      update batch b set credit_id = m.credit from jsonb_to_recordset($1::jsonb) as m(credit bigint, batch bigint) where b.id = m.batch`,
      [JSON.stringify(byCredit.matches.flatMap((m) => m.batchIds.map((batch) => ({ credit: m.creditId, batch }))))]);
    await postPayouts(tx, byCredit.matches.map((m) => m.creditId));
  }

  await tx.query('delete from suggestion');
  const suggestions = [
    ...bySale.suggestions.map((s) => ({ sale_id: s.saleId, line_ids: s.lineIds })),
    ...byCredit.suggestions.map((s) => ({ credit_id: s.creditId, batch_ids: s.batchIds })),
  ];
  await tx.query(`
    insert into suggestion (sale_id, line_ids, credit_id, batch_ids)
    select sale_id, line_ids, credit_id, batch_ids
    from jsonb_to_recordset($1::jsonb) as s(sale_id bigint, line_ids bigint[], credit_id bigint, batch_ids bigint[])`, [JSON.stringify(suggestions)]);
  return { sales: bySale.matches.length, credits: byCredit.matches.length, suggestions: suggestions.length };
}

/** Memindahkan dana yang sudah cair antara penerimaan tanpa nota dan kas di perjalanan. */
const reclassify = (tx: Tx, gross: number, memo: string) => post(tx, new Date(), memo, { tak_dikenal: gross, perjalanan: -gross });

export async function pairSale(tx: Tx, saleId: number, lineId: number) {
  const [sale] = await tx.query<{ taken: boolean }>('select exists (select from line where sale_id = s.id) as taken from sale s where s.id = $1', [saleId]);
  const [line] = await tx.query<{ sale_id: number | null; gross: number; paid: boolean }>(
    'select l.sale_id, l.gross, b.credit_id is not null as paid from line l join batch b on b.id = l.batch_id where l.id = $1', [lineId]);
  if (!sale || !line) throw new UserError('Nota atau baris pencairan tidak ditemukan.');
  if (sale.taken || line.sale_id) throw new UserError('Salah satunya sudah berpasangan. Muat ulang halaman untuk melihat yang terbaru.');
  await tx.query("update line set sale_id = $1, method = 'manual' where id = $2", [saleId, lineId]);
  if (line.paid) await reclassify(tx, line.gross, 'Nota dipasangkan manual');
  await runMatching(tx);
}

/** Yang dilepas orang ditandai `held`, supaya pencocokan berikutnya tidak memasangkannya kembali. */
export async function unpairSale(tx: Tx, saleId: number) {
  const [line] = await tx.query<{ id: number; gross: number; paid: boolean }>(
    'select l.id, l.gross, b.credit_id is not null as paid from line l join batch b on b.id = l.batch_id where l.sale_id = $1', [saleId]);
  if (!line) throw new UserError('Nota ini belum berpasangan.');
  await tx.query('update line set sale_id = null, method = null where id = $1', [line.id]);
  await tx.query('update sale set held = true where id = $1', [saleId]);
  if (line.paid) await reclassify(tx, -line.gross, 'Jurnal balik: pasangan nota dilepas');
}

export async function pairCredit(tx: Tx, creditId: number, batchIds: number[]) {
  const [credit] = await tx.query<{ taken: boolean }>('select exists (select from batch where credit_id = c.id) as taken from credit c where c.id = $1', [creditId]);
  const batches = await tx.query<{ credit_id: number | null }>('select credit_id from batch where id = any($1::bigint[])', [batchIds]);
  if (!credit || !batches.length || batches.length !== new Set(batchIds).size) throw new UserError('Uang masuk atau batch tidak ditemukan.');
  if (credit.taken || batches.some((b) => b.credit_id)) throw new UserError('Salah satunya sudah berpasangan. Muat ulang halaman untuk melihat yang terbaru.');
  await tx.query('update batch set credit_id = $1 where id = any($2::bigint[])', [creditId, batchIds]);
  await postPayouts(tx, [creditId]);
  await runMatching(tx);
}

export async function unpairCredit(tx: Tx, creditId: number) {
  const [paired] = await tx.query('select from batch where credit_id = $1 limit 1', [creditId]);
  if (!paired) throw new UserError('Uang masuk ini belum berpasangan.');
  await postPayouts(tx, [creditId], -1);
  await tx.query('update batch set credit_id = null where credit_id = $1', [creditId]);
  await tx.query('update credit set held = true where id = $1', [creditId]);
}
