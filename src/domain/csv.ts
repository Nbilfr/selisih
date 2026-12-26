import { fromWib } from './time.ts';

export type FileKind = 'penjualan' | 'pencairan' | 'mutasi';
export interface SaleRow { invoice: string; paidAt: number; amount: number; ref: string | null }
export interface LineRow { lineNo: string; ref: string; paidAt: number; gross: number; fee: number; net: number; batch: string }
export interface CreditRow { bookedAt: number; description: string; amount: number }
export interface RowError { line: number; message: string }
export type Parsed =
  | { kind: 'penjualan'; rows: SaleRow[] }
  | { kind: 'pencairan'; rows: LineRow[] }
  | { kind: 'mutasi'; rows: CreditRow[] };

export const COLUMNS: Record<FileKind, string[]> = {
  penjualan: ['no_nota', 'waktu', 'nominal', 'ref_qris'],
  pencairan: ['id_baris', 'ref_qris', 'waktu_transaksi', 'bruto', 'mdr', 'neto', 'kode_batch'],
  mutasi: ['tanggal', 'keterangan', 'kredit'],
};
export const MAX_ROWS = 5000;

export class CsvError extends Error {
  rows: RowError[];
  constructor(message: string, rows: RowError[] = []) { super(message); this.rows = rows; }
}

/** CSV sesuai RFC 4180, dengan pemisah koma, titik koma (Excel Indonesia), atau tab. */
export function parseCells(text: string): { line: number; cells: string[] }[] {
  const input = text.replace(/^\uFEFF/, '');
  const head = input.slice(0, input.search(/\r?\n|$/));
  const separator = [';', '\t', ','].reduce((best, s) => (head.split(s).length > head.split(best).length ? s : best), ',');
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], cell = '', quoted = false, line = 1, start = 1;
  const endRow = () => {
    cells.push(cell); cell = '';
    if (cells.some((c) => c.trim())) rows.push({ line: start, cells: cells.map((c) => c.trim()) });
    cells = [];
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    if (c === '\n') line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (input[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === separator) { cells.push(cell); cell = ''; }
    else if (c === '\n') { endRow(); start = line; }
    else if (c !== '\r') cell += c;
  }
  if (quoted) throw new CsvError(`Tanda kutip di baris ${start} tidak ditutup.`);
  endRow();
  return rows;
}

/** 'Rp1.250.000,00', '1.250.000', '1250000', '1250000.00'. Rupiah selalu bulat di sini. */
export function parseRupiah(text: string): number | null {
  const t = text.replace(/^rp\.?\s*/i, '').replace(/\s/g, '');
  const whole = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,00?)?$/.exec(t)?.[1] ?? /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.00?)?$/.exec(t)?.[1];
  if (!whole) return null;
  const n = Number(whole.replace(/[.,]/g, ''));
  return Number.isSafeInteger(n) && n <= 1e12 ? n : null;
}

/** 'YYYY-MM-DD HH:MM[:SS]' atau 'DD/MM/YYYY HH:MM[:SS]', dibaca sebagai WIB. */
export function parseWaktu(text: string): number | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2})[:.](\d{2})(?:[:.](\d{2}))?)?$/.exec(text);
  const local = /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2})[:.](\d{2})(?:[:.](\d{2}))?)?$/.exec(text);
  const [y, m, d, ...time] = iso ? iso.slice(1) : local ? [local[3], local[2], local[1], ...local.slice(4)] : [];
  if (!y) return null;
  const date = `${y}-${m}-${d}`;
  const midnight = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) return null;
  const [hh, mm, ss] = time.map((v) => Number(v ?? 0)) as [number, number, number];
  return hh > 23 || mm > 59 || ss > 59 ? null : fromWib(date, hh, mm, ss);
}

export function detectKind(header: string[]): FileKind | null {
  const has = new Set(header.map((h) => h.toLowerCase()));
  return (Object.keys(COLUMNS) as FileKind[]).find((k) => COLUMNS[k].every((c) => has.has(c))) ?? null;
}

/** Berkas diterima utuh atau ditolak utuh, dengan alasan per baris. */
export function parseFile(text: string): Parsed {
  const [header, ...body] = parseCells(text);
  if (!header) throw new CsvError('Berkas kosong.');
  const kind = detectKind(header.cells);
  if (!kind) throw new CsvError('Kolom tidak dikenali. Pakai judul kolom seperti di berkas contoh.');
  if (!body.length) throw new CsvError('Berkas hanya berisi judul kolom.');
  if (body.length > MAX_ROWS) throw new CsvError(`Paling banyak ${MAX_ROWS} baris per berkas.`);

  const at = Object.fromEntries(header.cells.map((h, i) => [h.toLowerCase(), i]));
  const errors: RowError[] = [];
  const read = <T,>(convert: (get: (c: string) => string, need: Need) => T): T[] => body.flatMap(({ line, cells }) => {
    const problems: string[] = [];
    const get = (c: string) => cells[at[c]!] ?? '';
    const checked = <V,>(value: V | null, message: string, fallback: V): V => {
      if (value !== null) return value;
      problems.push(message);
      return fallback;
    };
    const row = convert(get, {
      text: (c) => checked(get(c) && get(c).length <= 120 ? get(c) : null, `${c} kosong atau terlalu panjang`, ''),
      time: (c) => checked(parseWaktu(get(c)), `${c} "${get(c)}" bukan tanggal`, 0),
      money: (c, min = 1) => {
        const n = parseRupiah(get(c));
        return checked(n !== null && n >= min ? n : null, `${c} "${get(c)}" bukan nominal`, 0);
      },
      that: (ok, message) => { if (!ok && !problems.length) problems.push(message); },
    });
    if (problems.length) { errors.push({ line, message: problems.join(', ') }); return []; }
    return [row];
  });

  const parsed: Parsed = kind === 'penjualan'
    ? { kind, rows: read((get, need) => ({
      invoice: need.text('no_nota'), paidAt: need.time('waktu'), amount: need.money('nominal'), ref: get('ref_qris').slice(0, 40) || null,
    })) }
    : kind === 'pencairan'
      ? { kind, rows: read((_, need) => {
        const row = {
          lineNo: need.text('id_baris'), ref: need.text('ref_qris'), paidAt: need.time('waktu_transaksi'),
          gross: need.money('bruto'), fee: need.money('mdr', 0), net: need.money('neto', 0), batch: need.text('kode_batch'),
        };
        need.that(row.net === row.gross - row.fee, 'neto tidak sama dengan bruto dikurangi mdr');
        return row;
      }) }
      : { kind, rows: read((_, need) => ({
        bookedAt: need.time('tanggal'), description: need.text('keterangan'), amount: need.money('kredit'),
      })) };

  if (errors.length) throw new CsvError(`${errors.length} baris bermasalah, jadi tidak ada yang disimpan.`, errors.slice(0, 20));
  return parsed;
}

interface Need {
  text(column: string): string;
  time(column: string): number;
  money(column: string, min?: number): number;
  that(ok: boolean, message: string): void;
}

/** Sel yang diawali =, +, -, atau @ bisa dijalankan sebagai rumus oleh Excel. */
export function toCsv(header: string[], rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    const text = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
    return /[",;\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n';
}
