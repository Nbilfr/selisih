import { createHash } from 'node:crypto';
import { CsvError } from '../domain/csv.ts';
import { readFile, signature, type CreditRow, type FileKind, type Layout, type LineRow, type Remembered, type SaleRow } from '../domain/layout.ts';
import type { Tx } from './db.ts';
import { UserError } from './errors.ts';
import { postSales } from './ledger.ts';

export interface ImportResult { kind: FileKind; total: number; added: number }

/** Mengimpor berkas yang sama dua kali aman: baris yang sudah ada dilewati, yang bertentangan ditolak. */
export async function importFile(tx: Tx, filename: string, text: string, layout?: Layout): Promise<ImportResult> {
  let file;
  try { file = readFile(text, layout); } catch (error) {
    throw error instanceof CsvError ? new UserError(error.message, error.rows) : error;
  }
  const { parsed } = file;
  const { kind } = parsed;
  await remember(tx, file.header, file.layout);
  const existing = kind === 'penjualan' ? await knownSales(tx, parsed.rows)
    : kind === 'pencairan' ? await knownLines(tx, parsed.rows) : await knownCredits(tx, withFingerprint(parsed.rows));
  const total = parsed.rows.length;
  const added = total - existing.size;
  const [record] = await tx.query<{ id: number }>(
    'insert into import (kind, filename, total, added) values ($1, $2, $3, $4) returning id', [kind, filename.slice(0, 120), total, added]);
  const id = record!.id;
  if (added) {
    if (kind === 'penjualan') {
      await insertSales(tx, id, parsed.rows.filter((r) => !existing.has(r.invoice)));
      await postSales(tx, id);
    } else if (kind === 'pencairan') await insertLines(tx, id, parsed.rows.filter((r) => !existing.has(r.lineNo)));
    else await insertCredits(tx, id, withFingerprint(parsed.rows).filter((r) => !existing.has(r.fingerprint)));
  }
  return { kind, total, added };
}

const MAX_LAYOUTS = 30;

async function remember(tx: Tx, header: string[], { kind, columns, keep }: Layout) {
  await tx.query(`
    insert into layout (signature, layout) select $1, $2::jsonb
    where (select count(*) from layout) < ${MAX_LAYOUTS} or exists (select from layout where signature = $1)
    on conflict (workspace_id, signature) do update set layout = excluded.layout, used_at = now()`,
    [signature(header), JSON.stringify({ kind, columns, ...(keep?.length && { keep }) })]);
}

export const listLayouts = (tx: Tx) => tx.query<Remembered>('select signature, layout from layout order by used_at desc');

function rejectRepeats(keys: string[], label: string) {
  const seen = new Set<string>();
  const repeated = keys.find((k) => seen.size === seen.add(k).size);
  if (repeated) throw new UserError(`${label} ${repeated} muncul lebih dari sekali di berkas ini.`);
}

function rejectConflicts(conflicts: { key: string }[], label: string) {
  if (conflicts.length) {
    throw new UserError(`${label} ${conflicts[0]!.key} sudah tersimpan dengan isi yang berbeda. Berkas ini tidak disimpan.`);
  }
}

async function knownSales(tx: Tx, rows: SaleRow[]) {
  rejectRepeats(rows.map((r) => r.invoice), 'Nota');
  const known = await tx.query<{ key: string; same: boolean }>(`
    select s.invoice as key, s.amount = r.amount and s.paid_at = to_timestamp(r."paidAt" / 1000.0) as same
    from sale s join jsonb_to_recordset($1::jsonb) as r(invoice text, amount bigint, "paidAt" bigint) using (invoice)`, [JSON.stringify(rows)]);
  rejectConflicts(known.filter((k) => !k.same), 'Nota');
  return new Set(known.map((k) => k.key));
}

async function knownLines(tx: Tx, rows: LineRow[]) {
  rejectRepeats(rows.map((r) => r.lineNo), 'Baris');
  const known = await tx.query<{ key: string; same: boolean }>(`
    select l.line_no as key, l.gross = r.gross and l.fee = r.fee and l.ref = r.ref and b.code = r.batch as same
    from line l join batch b on b.id = l.batch_id
    join jsonb_to_recordset($1::jsonb) as r("lineNo" text, gross bigint, fee bigint, ref text, batch text) on r."lineNo" = l.line_no`, [JSON.stringify(rows)]);
  rejectConflicts(known.filter((k) => !k.same), 'Baris');
  // Batch yang sudah cocok dengan uang masuk sudah dibukukan, jadi isinya tidak boleh bertambah diam-diam.
  const fresh = rows.filter((r) => !known.some((k) => k.key === r.lineNo)).map((r) => r.batch);
  const closed = await tx.query<{ key: string }>('select code as key from batch where code = any($1::text[]) and credit_id is not null limit 1', [fresh]);
  if (closed.length) throw new UserError(`Batch ${closed[0]!.key} sudah cocok dengan uang masuk. Batalkan pencairannya dulu sebelum menambah baris.`);
  return new Set(known.map((k) => k.key));
}

type MarkedCredit = CreditRow & { fingerprint: string };

/** Mutasi bank tidak punya nomor baris. Baris kembar di satu berkas dibedakan dengan urutannya. */
function withFingerprint(rows: CreditRow[]): MarkedCredit[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const text = `${row.bookedAt}|${row.description}|${row.amount}`;
    const nth = (seen.get(text) ?? 0) + 1;
    seen.set(text, nth);
    return { ...row, fingerprint: createHash('sha256').update(`${text}|${nth}`).digest('base64url') };
  });
}

async function knownCredits(tx: Tx, rows: MarkedCredit[]) {
  const known = await tx.query<{ key: string }>('select fingerprint as key from credit where fingerprint = any($1::text[])', [rows.map((r) => r.fingerprint)]);
  return new Set(known.map((k) => k.key));
}

const insertSales = (tx: Tx, id: number, rows: SaleRow[]) => tx.query(`
  insert into sale (import_id, invoice, ref, amount, paid_at)
  select $1, invoice, ref, amount, to_timestamp("paidAt" / 1000.0)
  from jsonb_to_recordset($2::jsonb) as r(invoice text, ref text, amount bigint, "paidAt" bigint)`, [id, JSON.stringify(rows)]);

async function insertLines(tx: Tx, id: number, rows: LineRow[]) {
  await tx.query('insert into batch (code) select distinct unnest($1::text[]) on conflict (workspace_id, code) do nothing', [rows.map((r) => r.batch)]);
  await tx.query(`
    insert into line (import_id, batch_id, line_no, ref, paid_at, gross, fee, net)
    select $1, b.id, r."lineNo", r.ref, to_timestamp(r."paidAt" / 1000.0), r.gross, r.fee, r.net
    from jsonb_to_recordset($2::jsonb) as r("lineNo" text, ref text, "paidAt" bigint, gross bigint, fee bigint, net bigint, batch text)
    join batch b on b.code = r.batch`, [id, JSON.stringify(rows)]);
}

const insertCredits = (tx: Tx, id: number, rows: MarkedCredit[]) => tx.query(`
  insert into credit (import_id, fingerprint, description, amount, booked_at)
  select $1, fingerprint, description, amount, to_timestamp("bookedAt" / 1000.0)
  from jsonb_to_recordset($2::jsonb) as r(fingerprint text, description text, amount bigint, "bookedAt" bigint)`, [id, JSON.stringify(rows)]);
