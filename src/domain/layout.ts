/** Susunan kolom sebuah berkas: baris judulnya, isi tiap kolom, dan cara mengubahnya menjadi catatan. */
import { CsvError, isMangled, isYearless, parseCells, parseMoney, parseTime, sideOf, type Cells, type RowError } from './csv.ts';

export type FileKind = 'penjualan' | 'pencairan' | 'mutasi';
export const FILE_KINDS: FileKind[] = ['penjualan', 'pencairan', 'mutasi'];
export interface SaleRow { invoice: string; paidAt: number; amount: number; ref: string | null }
export interface LineRow { lineNo: string; ref: string; paidAt: number; gross: number; fee: number; net: number; batch: string }
export interface CreditRow { bookedAt: number; description: string; amount: number }
export type Parsed =
  | { kind: 'penjualan'; rows: SaleRow[] }
  | { kind: 'pencairan'; rows: LineRow[] }
  | { kind: 'mutasi'; rows: CreditRow[] };

export interface Field { key: string; label: string; hint?: string; required?: boolean; names: RegExp }
/** `names` hanya menebak pilihan awal. Orang yang memastikan sebelum berkasnya disimpan. */
export const FIELDS: Record<FileKind, Field[]> = {
  penjualan: [
    { key: 'invoice', label: 'Nomor nota', required: true, names: /^((no|nomor|id)?\W*(nota|struk|invoice|order|pesanan|transaksi|receipt|bill)(\W*(no|number|id))?)$/i },
    { key: 'time', label: 'Tanggal bayar', required: true, names: /^(waktu|tanggal|tgl|date|paid\W?at|created\W?at)|^(transaction|order|payment)\W*(date|time)/i },
    { key: 'clock', label: 'Jam', hint: 'Kalau jam ada di kolom terpisah', names: /^(jam|pukul|time)$/i },
    { key: 'amount', label: 'Nominal', required: true, names: /^(nominal|jumlah|total|amount|grand\W?total|nilai|gross)/i },
    { key: 'ref', label: 'Referensi QRIS', hint: 'RRN, nomor referensi, atau order id yang juga ada di laporan pencairan', names: /^(ref|rrn|no\W*ref|order\W?id|reference)/i },
    { key: 'status', label: 'Status', hint: 'Untuk membuang transaksi batal atau gagal', names: /^status/i },
  ],
  pencairan: [
    { key: 'ref', label: 'Referensi QRIS', required: true, names: /^(ref|rrn|no\W*ref|order\W?id|reference)/i },
    { key: 'time', label: 'Tanggal transaksi', required: true, names: /^(waktu|tanggal|tgl)(\W*transaksi)?$|^(transaction|payment)\W*(date|time)|^date$/i },
    { key: 'clock', label: 'Jam', hint: 'Kalau jam ada di kolom terpisah', names: /^(jam|pukul|time)$/i },
    { key: 'gross', label: 'Nilai transaksi', required: true, names: /^(bruto|gross|nominal|jumlah|amount|nilai)/i },
    { key: 'fee', label: 'Potongan MDR', hint: 'Pilih ini, nilai bersih, atau keduanya', names: /mdr|^(fee|biaya|potongan|merchant\W?discount)/i },
    { key: 'net', label: 'Nilai bersih', names: /^(neto|netto|net|bersih|settlement\W*amount)/i },
    { key: 'batch', label: 'Kode atau tanggal pencairan', required: true, hint: 'Yang sama untuk semua transaksi dalam satu transfer', names: /batch|^(settlement|payout|pencairan|disbursement)\W*(id|date|no)?$|tanggal\W*(pencairan|settlement)/i },
    { key: 'lineNo', label: 'Nomor baris', names: /^id baris$/i },
    { key: 'status', label: 'Status', hint: 'Untuk membuang transaksi batal atau gagal', names: /^status/i },
  ],
  mutasi: [
    { key: 'time', label: 'Tanggal', required: true, names: /^(tanggal|tgl|date|posting\W?date|transaction\W?date|post\W?date)/i },
    { key: 'clock', label: 'Jam', hint: 'Kalau jam ada di kolom terpisah', names: /^(jam|pukul|time)$/i },
    { key: 'description', label: 'Keterangan', required: true, names: /^(keterangan|description|uraian|remark|deskripsi|berita)/i },
    { key: 'amount', label: 'Uang masuk', required: true, hint: 'Kolom kredit, atau kolom jumlah kalau debit dan kredit digabung', names: /^(kredit|credit|uang\W?masuk|cr|jumlah|mutasi|amount|nominal)/i },
    { key: 'side', label: 'Penanda CR/DB', hint: 'Kalau penandanya di kolom terpisah', names: /^(cr\W?\/?\W?db|db\W?\/?\W?cr|d\W?\/?\W?[kc]|jenis|tipe|type)$/i },
  ],
};

export interface Layout {
  kind: FileKind;
  /** Urutan baris judul di antara baris yang tidak kosong. */
  header: number;
  columns: Record<string, number>;
  /** Nilai kolom status yang dipakai. Kosong berarti semuanya. */
  keep?: string[];
  /** Untuk tanggal yang ditulis tanpa tahun, misalnya 08/12. */
  year?: number;
}

export const TEMPLATES: Record<FileKind, string[]> = {
  penjualan: ['no_nota', 'waktu', 'nominal', 'ref_qris'],
  pencairan: ['id_baris', 'ref_qris', 'waktu_transaksi', 'bruto', 'mdr', 'neto', 'kode_batch'],
  mutasi: ['tanggal', 'keterangan', 'kredit'],
};

export const MAX_ROWS = 5000;
const MAX_PREAMBLE = 40;

/** Judul kolom yang sama berarti susunan yang sama, di baris mana pun letaknya. */
export const signature = (cells: string[]) => cells.map((c) => c.toLowerCase().replace(/\s+/g, ' ')).join('|').replace(/\|+$/, '').slice(0, 1000);

const looksLikeData = (c: string) => parseTime(c) !== null || isYearless(c) || (/\d/.test(c) && parseMoney(c) !== null);

/** Baris judul: minimal tiga sel terisi, semuanya bukan data, dan tidak jauh di bawahnya ada baris bertanggal. */
export function findHeader(rows: Cells[]): number {
  const names = (r: Cells) => r.cells.filter(Boolean);
  const dated = (r: Cells | undefined) => !!r && r.cells.some((c) => parseTime(c) !== null || isYearless(c));
  for (let i = 0; i < Math.min(rows.length, MAX_PREAMBLE); i++) {
    if (names(rows[i]!).length >= 3 && !rows[i]!.cells.some(looksLikeData) && rows.slice(i + 1, i + 4).some(dated)) return i;
  }
  const first = rows.findIndex((r) => names(r).length >= 3);
  return first < 0 ? 0 : first;
}

export function guessColumns(kind: FileKind, header: string[]): Record<string, number> {
  const columns: Record<string, number> = {};
  for (const field of FIELDS[kind]) {
    const i = header.findIndex((h, at) => field.names.test(h.replace(/[\W_]+/g, ' ').trim()) && !Object.values(columns).includes(at));
    if (i >= 0) columns[field.key] = i;
  }
  return columns;
}

export const missing = (layout: Layout): string[] => {
  const absent = FIELDS[layout.kind].filter((f) => f.required && layout.columns[f.key] === undefined).map((f) => f.label);
  if (layout.kind === 'pencairan' && layout.columns.fee === undefined && layout.columns.net === undefined) absent.push('Potongan MDR atau Nilai bersih');
  return absent;
};

export interface Remembered { signature: string; layout: Omit<Layout, 'header' | 'year'> }

/**
 * Susunan yang pernah dipakai didahulukan. Selebihnya ditebak dari judul kolom. `known` berarti judulnya
 * persis sama dengan yang pernah dipakai atau dengan templat, jadi bukan tebakan.
 */
export function guessLayout(rows: Cells[], remembered: Remembered[] = []): Layout & { known: boolean } {
  for (let i = 0; i < Math.min(rows.length, MAX_PREAMBLE); i++) {
    const same = remembered.find((r) => r.signature === signature(rows[i]!.cells));
    if (same) return { ...same.layout, header: i, known: true };
  }
  const header = findHeader(rows);
  const cells = rows[header]?.cells ?? [];
  const lower = new Set(cells.map((c) => c.toLowerCase()));
  const own = FILE_KINDS.find((kind) => TEMPLATES[kind].every((name) => lower.has(name)));
  const fits = FILE_KINDS.map((kind) => {
    const columns = guessColumns(kind, cells);
    return { kind, columns, absent: missing({ kind, header, columns }).length, found: Object.keys(columns).length };
  }).sort((a, b) => a.absent - b.absent || b.found - a.found);
  const { kind, columns } = fits.find((f) => f.kind === own) ?? fits[0]!;
  return { kind, header, columns, known: kind === own };
}

export interface Reading {
  parsed: Parsed;
  errors: RowError[];
  /** Baris yang sengaja tidak dipakai, beserta alasannya. */
  skipped: RowError[];
  /** Ada tanggal tanpa tahun, jadi tahunnya harus diisi. */
  needsYear: boolean;
}

/** Baris penutup seperti "TOTAL" atau "Saldo Akhir : 1.000": di ujung berkas, dan kolom tanggalnya tidak diawali angka. */
function cutFooter(body: Cells[], time: number): { body: Cells[]; footer: Cells[] } {
  let end = body.length;
  while (end > 0 && !/^\d/.test(body[end - 1]!.cells[time] ?? '')) end--;
  return end ? { body: body.slice(0, end), footer: body.slice(end) } : { body, footer: [] };
}

export function readRows(rows: Cells[], layout: Layout): Reading {
  const absent = missing(layout);
  if (absent.length) throw new CsvError(`Kolom belum dipilih: ${absent.join(', ')}.`);
  const { columns, kind, keep, year } = layout;
  const { body, footer } = cutFooter(rows.slice(layout.header + 1), columns.time!);
  if (!body.length) throw new CsvError('Tidak ada baris data di bawah judul kolom.');
  if (body.length > MAX_ROWS) throw new CsvError(`Paling banyak ${MAX_ROWS} baris per berkas.`);

  const errors: RowError[] = [];
  const skipped: RowError[] = [];
  let needsYear = false;
  const seen = new Map<string, number>();
  const nth = (ref: string) => { const n = (seen.get(ref) ?? 0) + 1; seen.set(ref, n); return n; };

  const read = <T,>(convert: (r: Reader) => T | string): T[] => body.flatMap(({ line, cells }) => {
    const status = columns.status === undefined ? '' : cells[columns.status] ?? '';
    if (columns.status !== undefined && keep?.length && !keep.includes(status)) {
      skipped.push({ line, message: `status "${status}"` });
      return [];
    }
    const problems: string[] = [];
    const get = (key: string) => (columns[key] === undefined ? '' : cells[columns[key]!] ?? '');
    const row = convert({
      get,
      text: (key, max = 120) => {
        const value = get(key);
        if (!value) problems.push(`${nameOf(kind, key)} kosong`);
        else if (value.length > max) problems.push(`${nameOf(kind, key)} lebih dari ${max} huruf`);
        return value;
      },
      ref: (value) => { if (isMangled(value)) problems.push(`referensi "${value}" sudah diubah Excel. Unduh ulang berkasnya dan jangan simpan lewat Excel`); return value; },
      time: () => {
        const value = parseTime(get('time'), get('clock'), year);
        if (value === null) {
          if (!year && isYearless(get('time'))) { needsYear = true; problems.push('tanggalnya tanpa tahun'); }
          else problems.push(`"${[get('time'), get('clock')].filter(Boolean).join(' ')}" bukan tanggal`);
        }
        return value ?? 0;
      },
      money: (key, min) => {
        const money = parseMoney(get(key));
        if (!money || money.value < min) problems.push(`${nameOf(kind, key)} "${get(key)}" bukan nominal`);
        return money?.value ?? 0;
      },
      fail: (message) => problems.push(message),
    });
    if (typeof row === 'string') { skipped.push({ line, message: row }); return []; }
    if (problems.length) { errors.push({ line, message: problems.join(', ') }); return []; }
    return [row];
  });

  const parsed: Parsed = kind === 'penjualan' ? { kind, rows: read<SaleRow>((r) => {
    const amount = r.money('amount', 1);
    if (parseMoney(r.get('amount'))?.side === 'keluar') r.fail('nominalnya minus, dan refund belum didukung');
    return { invoice: r.text('invoice'), paidAt: r.time(), amount, ref: r.ref(r.get('ref').slice(0, 120)) || null };
  }) } : kind === 'pencairan' ? { kind, rows: read<LineRow>((r) => {
    const ref = r.ref(r.text('ref'));
    const paidAt = r.time();
    const gross = r.money('gross', 1);
    if (parseMoney(r.get('gross'))?.side === 'keluar') r.fail('nilainya minus, dan refund belum didukung');
    const net = columns.net === undefined ? null : r.money('net', 0);
    const fee = columns.fee === undefined ? gross - net! : r.money('fee', 0);
    if (fee < 0 || fee > gross) r.fail('potongannya lebih besar dari nilai transaksi');
    // Laporan yang memakai sen bisa berbeda satu rupiah setelah dibulatkan.
    else if (net !== null && Math.abs(net - (gross - fee)) > 1) r.fail('nilai bersih tidak sama dengan nilai transaksi dikurangi MDR');
    const batch = r.text('batch');
    const lineNo = columns.lineNo === undefined ? `${ref.slice(0, 100)}#${nth(ref)}` : r.text('lineNo');
    return { lineNo, ref, paidAt, gross, fee, net: gross - fee, batch };
  }) } : { kind, rows: read<CreditRow>((r) => {
    const text = r.get('amount');
    const money = parseMoney(text);
    const side = columns.side === undefined ? money?.side : sideOf(r.get('side')) ?? money?.side;
    if (columns.side !== undefined && !sideOf(r.get('side'))) r.fail(`penanda "${r.get('side')}" bukan CR atau DB`);
    if (/^[-–]?$/.test(text) || (money && (money.value === 0 || side === 'keluar'))) return 'bukan uang masuk';
    return { bookedAt: r.time(), description: r.text('description', 500), amount: r.money('amount', 1) };
  }) };
  for (const { line, cells } of footer) skipped.push({ line, message: `penutup: ${cells.filter(Boolean).join(' ').slice(0, 60)}` });
  return { parsed, errors, skipped, needsYear };
}

interface Reader {
  get(key: string): string;
  text(key: string, max?: number): string;
  ref(value: string): string;
  time(): number;
  money(key: string, min: number): number;
  fail(message: string): void;
}
const nameOf = (kind: FileKind, key: string) => FIELDS[kind].find((f) => f.key === key)!.label.toLowerCase();

export function openFile(text: string): Cells[] {
  const rows = parseCells(text);
  if (!rows.length) throw new CsvError('Berkas kosong.');
  if (!rows.some((r) => r.cells.length > 2)) throw new CsvError('Ini bukan CSV. Kalau berkasnya Excel atau PDF, simpan dulu sebagai CSV.');
  return rows;
}

/** Berkas diterima utuh atau ditolak utuh, dengan alasan per baris. */
export function readFile(text: string, layout?: Layout): { parsed: Parsed; layout: Layout; header: string[]; skipped: RowError[] } {
  const rows = openFile(text);
  const used = layout ?? guessLayout(rows);
  const header = rows[used.header]?.cells;
  if (!header) throw new CsvError('Baris judul kolom tidak ditemukan.');
  const { parsed, errors, skipped } = readRows(rows, used);
  if (errors.length) throw new CsvError(`${errors.length} baris bermasalah, jadi tidak ada yang disimpan.`, errors.slice(0, 20));
  if (!parsed.rows.length) throw new CsvError('Tidak ada baris yang bisa dipakai di berkas ini.');
  return { parsed, layout: used, header, skipped };
}
