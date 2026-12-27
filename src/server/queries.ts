import type { FileKind } from '../domain/layout.ts';
import type { SaleMethod } from '../domain/match.ts';
import type { Category } from '../domain/mdr.ts';
import type { Tx } from './db.ts';
import type { Account } from './ledger.ts';

const wibDay = (column: string) => `to_char(${column} at time zone 'Asia/Jakarta', 'YYYY-MM-DD')`;
const ms = (column: string) => `(extract(epoch from ${column}) * 1000)::bigint`;

export interface Space { store: string; category: Category }
export async function getSpace(tx: Tx): Promise<Space | null> {
  const [row] = await tx.query<Space>('select store, category from workspace');
  return row ?? null;
}

export interface DayTotal { date: string; sold: number; landed: number }
/** Penjualan per hari, dan bagian yang dananya sudah masuk ke bank. */
export const dayTotals = (tx: Tx) => tx.query<DayTotal>(`
  select ${wibDay('s.paid_at')} as date, sum(s.amount)::bigint as sold,
    coalesce(sum(least(l.gross, s.amount)) filter (where b.credit_id is not null), 0)::bigint as landed
  from sale s left join line l on l.sale_id = s.id left join batch b on b.id = l.batch_id
  group by date order by date`);

export interface DaySale { id: number; invoice: string; at: number; amount: number; ref: string | null; lineId: number | null; method: SaleMethod | 'manual' | null }
export interface DayLine { id: number; lineNo: string; ref: string; at: number; gross: number; fee: number; batchId: number; saleId: number | null }
export interface DayBatch { id: number; code: string; net: number; creditId: number | null }
export interface DayCredit { id: number; at: number; amount: number; description: string; batchIds: number[] }
export interface DayDetail { sales: DaySale[]; lines: DayLine[]; batches: DayBatch[]; credits: DayCredit[] }

/** Satu hari penjualan beserta ke mana uangnya pergi, termasuk pencairan yang baru masuk di hari lain. */
export async function getDay(tx: Tx, date: string): Promise<DayDetail> {
  const range = [date];
  const within = (column: string) => `${column} >= $1::date::timestamp at time zone 'Asia/Jakarta' and ${column} < ($1::date + 1)::timestamp at time zone 'Asia/Jakarta'`;
  const sales = await tx.query<DaySale>(`
    select s.id, s.invoice, ${ms('s.paid_at')} as at, s.amount, s.ref, l.id as "lineId", l.method
    from sale s left join line l on l.sale_id = s.id where ${within('s.paid_at')} order by s.paid_at, s.id`, range);
  const lines = await tx.query<DayLine>(`
    select id, line_no as "lineNo", ref, ${ms('paid_at')} as at, gross, fee, batch_id as "batchId", sale_id as "saleId"
    from line where ${within('paid_at')} or sale_id = any($2::bigint[]) order by paid_at, id`, [date, sales.map((s) => s.id)]);
  const batches = await tx.query<DayBatch>(`
    select b.id, b.code, sum(l.net)::bigint as net, b.credit_id as "creditId"
    from batch b join line l on l.batch_id = b.id where b.id = any($1::bigint[]) group by b.id order by max(l.paid_at), b.id`, [lines.map((l) => l.batchId)]);
  const credits = await tx.query<DayCredit>(`
    select c.id, ${ms('c.booked_at')} as at, c.amount, c.description, coalesce(array_agg(b.id) filter (where b.id is not null), '{}') as "batchIds"
    from credit c left join batch b on b.credit_id = c.id
    where c.id = any($2::bigint[]) or (${within('c.booked_at')} and b.id is null)
    group by c.id order by c.booked_at, c.id`, [date, batches.map((b) => b.creditId).filter((id) => id !== null)]);
  return { sales, lines, batches, credits: credits.map((c) => ({ ...c, batchIds: c.batchIds.map(Number) })) };
}

export interface SaleChoice { lineId: number; ref: string; at: number; gross: number }
export type Suggestion =
  | { id: number; kind: 'nota'; saleId: number; invoice: string; at: number; amount: number; ref: string | null; choices: SaleChoice[] }
  | { id: number; kind: 'pencairan'; creditId: number; description: string; at: number; amount: number; batchIds: number[]; codes: string[]; net: number };

export async function listSuggestions(tx: Tx): Promise<Suggestion[]> {
  const sales = await tx.query<Extract<Suggestion, { kind: 'nota' }>>(`
    select g.id, 'nota' as kind, s.id as "saleId", s.invoice, ${ms('s.paid_at')} as at, s.amount, s.ref,
      jsonb_agg(jsonb_build_object('lineId', l.id, 'ref', l.ref, 'at', ${ms('l.paid_at')}, 'gross', l.gross)
        order by abs(extract(epoch from l.paid_at - s.paid_at))) as choices
    from suggestion g join sale s on s.id = g.sale_id join line l on l.id = any(g.line_ids) and l.sale_id is null
    group by g.id, s.id order by s.paid_at`);
  const credits = await tx.query<Extract<Suggestion, { kind: 'pencairan' }>>(`
    select g.id, 'pencairan' as kind, c.id as "creditId", c.description, ${ms('c.booked_at')} as at, c.amount,
      jsonb_agg(distinct b.id) as "batchIds", jsonb_agg(distinct b.code) as codes, sum(l.net)::bigint as net
    from suggestion g join credit c on c.id = g.credit_id join batch b on b.id = any(g.batch_ids) join line l on l.batch_id = b.id
    group by g.id, c.id order by c.booked_at`);
  return [...credits, ...sales];
}

export interface Balance { account: Account; amount: number }
export const balances = (tx: Tx) => tx.query<Balance>('select account, sum(amount)::bigint as amount from entry group by account');

/** Isi kas di perjalanan menurut transaksinya. Harus selalu sama dengan saldo akunnya. */
export async function transitProof(tx: Tx) {
  const [row] = await tx.query<{ waiting: number; mismatch: number }>(`
    select coalesce(sum(s.amount) filter (where b.credit_id is null), 0)::bigint as waiting,
      coalesce(sum(s.amount - l.gross) filter (where b.credit_id is not null), 0)::bigint as mismatch
    from sale s left join line l on l.sale_id = s.id left join batch b on b.id = l.batch_id`);
  return row!;
}

export interface JournalRow { id: number; at: number; memo: string; entries: Balance[] }
export const PAGE = 30;
export const listJournals = (tx: Tx, page: number) => tx.query<JournalRow & { total: number }>(`
  select j.id, ${ms('j.happened_at')} as at, j.memo, count(*) over () as total,
    jsonb_agg(jsonb_build_object('account', e.account, 'amount', e.amount) order by e.amount desc) as entries
  from journal j join entry e on e.journal_id = j.id group by j.id order by j.happened_at desc, j.id desc limit ${PAGE} offset $1`, [(page - 1) * PAGE]);

export interface Coverage { kind: FileKind; rows: number; first: number | null; last: number | null }
/** Berapa banyak dan rentang tanggal apa yang sudah ada dari tiap jenis berkas. */
export const coverage = (tx: Tx) => tx.query<Coverage>(`
  select 'penjualan' as kind, count(*) as rows, ${ms('min(paid_at)')} as first, ${ms('max(paid_at)')} as last from sale
  union all select 'pencairan', count(*), ${ms('min(paid_at)')}, ${ms('max(paid_at)')} from line
  union all select 'mutasi', count(*), ${ms('min(booked_at)')}, ${ms('max(booked_at)')} from credit`);

export interface ImportRow { id: number; kind: FileKind; filename: string; total: number; added: number; at: number }
export const listImports = (tx: Tx) => tx.query<ImportRow>(
  `select id, kind, filename, total, added, ${ms('created_at')} as at from import order by id desc limit 12`);
