/** Membaca dan menulis teks CSV serta nilai di dalam selnya. Arti tiap kolom diatur di layout.ts. */
import { endOfDay, fromWib, wibDate } from './time.ts';

export interface RowError { line: number; message: string }
export class CsvError extends Error {
  rows: RowError[];
  constructor(message: string, rows: RowError[] = []) { super(message); this.rows = rows; }
}

export interface Cells { line: number; cells: string[] }

function split(input: string, separator: string): Cells[] {
  const rows: Cells[] = [];
  let cells: string[] = [], cell = '', quoted = false, line = 1, start = 1;
  const endRow = () => {
    cells.push(cell); cell = '';
    // Excel dan beberapa bank menulis '0123 atau '01/12 supaya angkanya tidak diubah.
    if (cells.some((c) => c.trim())) rows.push({ line: start, cells: cells.map((c) => c.trim().replace(/^'(?=[\d=+\-@])/, '')) });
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

/**
 * CSV sesuai RFC 4180. Pemisahnya dipilih dari yang membuat jumlah kolom paling seragam, karena baris
 * pertama rekening koran sering hanya berisi nama pemilik rekening.
 */
export function parseCells(text: string): Cells[] {
  const input = text.replace(/^\uFEFF/, '');
  let best: { rows: Cells[]; score: number; width: number } | null = null;
  let failure: unknown;
  for (const separator of [',', ';', '\t', '|']) {
    let rows: Cells[];
    try { rows = split(input, separator); } catch (error) { failure ??= error; continue; }
    const widths = new Map<number, number>();
    for (const { cells } of rows) if (cells.length > 1) widths.set(cells.length, (widths.get(cells.length) ?? 0) + 1);
    const [width, score] = [...widths].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [1, 0];
    if (!best || score > best.score || (score === best.score && width > best.width)) best = { rows, score, width };
  }
  if (!best || (failure && !best.score)) throw failure;
  return best.rows;
}

export interface Money { value: number; /** Arah menurut tanda minus, kurung, atau penanda di dalam sel. */ side: 'masuk' | 'keluar' | null }

const IN = /^(cr|c|k|kr|kredit|credit)$/i;
const OUT = /^(db|d|dr|debit|debet)$/i;
export const sideOf = (text: string): Money['side'] => (IN.test(text.trim()) ? 'masuk' : OUT.test(text.trim()) ? 'keluar' : null);

/** 'Rp1.250.000,00', '1,250,000.00 CR', '(1.250)', '-878.5'. Sen dibulatkan ke rupiah terdekat. */
export function parseMoney(text: string): Money | null {
  let t = text.trim();
  let side: Money['side'] = null;
  const tagged = /^(.*\d\)?)\s*([a-z]+)\.?$/i.exec(t);
  if (tagged) {
    side = sideOf(tagged[2]!);
    if (!side) return null;
    t = tagged[1]!;
  }
  const signed = /^(?:\((.+)\)|[-−]\s*(.+)|(.+?)\s*[-−])$/.exec(t);
  if (signed) { side = 'keluar'; t = (signed[1] ?? signed[2] ?? signed[3])!; }
  t = t.replace(/^(rp|idr)\.?\s*/i, '');
  if (!signed && /^[-−]/.test(t)) { side = 'keluar'; t = t.slice(1); }
  t = t.replace(/^\+/, '').replace(/\s/g, '');
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(t) ?? /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const value = Number(m[1]!.replace(/[.,]/g, '')) + (m[2] && Number(m[2].padEnd(2, '0')) >= 50 ? 1 : 0);
  return Number.isSafeInteger(value) && value <= 1e12 ? { value, side } : null;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, ags: 8, agt: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, nop: 11, des: 12, dec: 12,
};
const CLOCK = String.raw`(\d{1,2})[:.](\d{2})(?:[:.](\d{2})(?:[.,]\d+)?)?`;
const YEARLESS = /^(\d{1,2})[/-](\d{1,2})$/;
export const isYearless = (text: string) => YEARLESS.test(text.trim());

/**
 * Tanggal dengan urutan Indonesia (hari dulu) atau ISO, dibaca sebagai WIB kecuali ada zona waktunya.
 * Tanpa jam, hasilnya akhir hari itu (lihat `endOfDay`), sebab uang bisa masuk kapan saja sepanjang hari.
 */
export function parseTime(text: string, clock = '', year?: number): number | null {
  const t = text.trim();
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(t)) {
    const zoned = Date.parse(t.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    return Number.isNaN(zoned) ? null : Math.floor(zoned / 1000) * 1000;
  }
  const m = new RegExp(String.raw`^(.+?)(?:(?:T|,?\s+)${CLOCK}(?:\s*WIB)?)?$`, 'i').exec(t);
  if (!m) return null;
  const day = m[1]!;
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(day);
  const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(day);
  const named = /^(\d{1,2})[\s-]([a-z]{3,9})\.?[\s-](\d{4}|\d{2})$/i.exec(day);
  const short = year ? YEARLESS.exec(day) : null;
  const [y, mo, d] = iso ? [+iso[1]!, +iso[2]!, +iso[3]!]
    : local ? [+local[3]!, +local[2]!, +local[1]!]
      : named ? [+named[3]!, MONTHS[named[2]!.slice(0, 3).toLowerCase()] ?? 0, +named[1]!]
        : short ? [year!, +short[2]!, +short[1]!] : [0, 0, 0];
  const full = y > 0 && y < 100 ? 2000 + y : y;
  if (full < 2000 || full > 2100) return null;
  const date = `${full}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const midnight = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) return null;
  let parts = m.slice(2, 5);
  if (clock.trim()) {
    const extra = new RegExp(`^${CLOCK}(?:\\s*WIB)?$`, 'i').exec(clock.trim());
    if (!extra) return null;
    parts = extra.slice(1, 4);
  }
  if (parts[0] === undefined) return endOfDay(date);
  const [hh, mm, ss] = parts.map((v) => Number(v ?? 0)) as [number, number, number];
  return hh > 23 || mm > 59 || ss > 59 ? null : fromWib(date, hh, mm, ss);
}

/** Referensi QRIS yang sudah diubah Excel menjadi 7,31904E+11 tidak bisa dipulihkan. */
export const isMangled = (text: string) => /^\d([.,]\d+)?E\+?\d+$/i.test(text);

/** Sel yang diawali =, +, -, atau @ bisa dijalankan sebagai rumus oleh Excel. */
export function toCsv(header: string[], rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    const text = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
    return /[",;\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

/** Excel di Windows kadang menyimpan CSV sebagai UTF-16 atau Windows-1252. */
export function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

export const spanOf = (times: number[]): [string, string] | null =>
  times.length ? [wibDate(times.reduce((a, b) => Math.min(a, b))), wibDate(times.reduce((a, b) => Math.max(a, b)))] : null;
