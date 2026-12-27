import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CsvError, decode, parseCells, parseMoney, parseTime, toCsv } from '../src/domain/csv.ts';
import { guessLayout, readFile, readRows, signature, TEMPLATES, type Layout } from '../src/domain/layout.ts';
import { matchCredits, matchSales, type LineItem, type SaleItem } from '../src/domain/match.ts';
import { expectedFee, overcharge } from '../src/domain/mdr.ts';
import { endOfDay, fromWib, HOUR, isWholeDay, wibDate, wibTime } from '../src/domain/time.ts';
import { sampleFiles } from './sample.ts';

const at = fromWib('2026-12-08', 10);
const sale = (id: number, amount: number, minutes: number, ref: string | null = null): SaleItem => ({ id, ref, amount, paidAt: at + minutes * 60_000 });
const line = (id: number, gross: number, minutes: number, ref = `L${id}`): LineItem => ({ id, ref, gross, paidAt: at + minutes * 60_000 });

test('MDR mengikuti tarif pada tanggal transaksi', () => {
  const before = fromWib('2026-09-30', 23, 59), after = fromWib('2026-10-01');
  assert.equal(expectedFee('reguler', 100_000, before), 700);
  assert.equal(expectedFee('reguler', 100_000, after), 0);
  assert.equal(expectedFee('reguler', 100_001, after), 700);
  assert.equal(expectedFee('mikro', 500_000, after), 0);
  assert.equal(expectedFee('mikro', 1_000_000, after), 3000);
  assert.equal(expectedFee('spbu', 200_000, after), 800);
  assert.equal(overcharge('reguler', 85_000, 595, after), 595);
  assert.equal(overcharge('reguler', 185_000, 1296, after), 0, 'beda pembulatan Rp1 dibiarkan');
});

test('referensi yang sama berpasangan walau nominalnya berbeda, dan catatan dobel tidak dipakai lagi', () => {
  const r = matchSales([sale(1, 185_000, 0, 'A'), sale(2, 158_000, 1)], [line(10, 158_000, 0, 'A'), line(11, 158_000, 0, 'A')]);
  assert.deepEqual(r.matches, [{ saleId: 1, lineId: 10, method: 'ref' }]);
  assert.deepEqual(r.suggestions, []);
});

test('tanpa referensi hanya otomatis kalau kedua sisi tidak punya calon lain', () => {
  assert.deepEqual(matchSales([sale(1, 50_000, 0)], [line(10, 50_000, 2)]).matches, [{ saleId: 1, lineId: 10, method: 'nominal' }]);
  const twins = matchSales([sale(1, 50_000, 0), sale(2, 50_000, 2)], [line(10, 50_000, 0), line(11, 50_000, 2)]);
  assert.equal(twins.matches.length, 0);
  assert.deepEqual(twins.suggestions, [{ saleId: 1, lineIds: [10, 11] }, { saleId: 2, lineIds: [11, 10] }]);
  assert.equal(matchSales([sale(1, 50_000, 0)], [line(10, 50_000, 11)]).matches.length, 0, 'lebih dari 10 menit');
  const typo = matchSales([sale(1, 50_000, 0, 'SALAH')], [line(10, 50_000, 0)]);
  assert.equal(typo.matches.length, 0);
  assert.equal(typo.suggestions.length, 1);
});

test('uang masuk dicocokkan ke satu batch, gabungan berurutan, atau jadi saran', () => {
  const b = (id: number, net: number, hours: number) => ({ id, net, closesAt: at + hours * HOUR });
  const c = (id: number, amount: number, hours: number) => ({ id, amount, bookedAt: at + hours * HOUR });
  const batches = [b(1, 700, 0), b(2, 300, 4), b(3, 555, 8), b(4, 90_000, 9)];
  assert.deepEqual(matchCredits(batches, [c(1, 700, 1), c(2, 855, 10), c(3, 89_000, 11)]), {
    matches: [{ creditId: 1, batchIds: [1] }, { creditId: 2, batchIds: [2, 3] }],
    suggestions: [{ creditId: 3, batchIds: [4], difference: -1000 }],
  });
  assert.deepEqual(matchCredits(batches, [c(1, 1255, 10)]).matches, [], '700 + 555 bukan batch berurutan');
  assert.deepEqual(matchCredits([b(1, 700, 5)], [c(1, 700, 1)]).matches, [], 'uang tidak masuk sebelum batch ditutup');
  assert.deepEqual(matchCredits([b(1, 700, 0)], [c(1, 700, 80)]).matches, [], 'lewat tiga hari');
  assert.equal(matchCredits([b(1, 700, 0), b(2, 700, 1)], [c(1, 700, 2)]).suggestions.length, 1, 'dua calon sama kuat');
});

test('CSV membaca pemisah, kutip, dan pembuka yang lebih pendek', () => {
  assert.deepEqual(parseCells('\uFEFFa;b\r\n"x;1";"kata ""kutip"""\r\n\r\n').map((r) => r.cells), [['a', 'b'], ['x;1', 'kata "kutip"']]);
  assert.deepEqual(parseCells("Nama, Budi\nA;B;C\n'01/12;1,5;x\n1;2,0;3\n").map((r) => r.cells.length), [1, 3, 3, 3]);
  assert.equal(decode(new Uint8Array([0xff, 0xfe, 0x41, 0])), 'A');
  assert.equal(decode(new Uint8Array([0x43, 0xe9])), 'Cé');
});

test('nominal dan tanggal dibaca dalam bentuk yang biasa dipakai bank', () => {
  for (const text of ['Rp1.250.000,00', '1.250.000', '1250000', '1,250,000.00', 'Rp 1250000', '1,250,000.00 CR', 'IDR 1.250.000 K']) assert.equal(parseMoney(text)?.value, 1_250_000, text);
  assert.equal(parseMoney('1,250.00 CR')!.side, 'masuk');
  for (const text of ['1,250.00 DB', '-1.250', '(1.250)', '1.250-', 'Rp-1.250', '-Rp1.250']) assert.deepEqual(parseMoney(text), { value: 1250, side: 'keluar' }, text);
  assert.equal(parseMoney('878.5')!.value, 879);
  assert.equal(parseMoney('878,49')!.value, 878);
  for (const text of ['', '1.25.0', 'abc', '1e6', '12 buah', '1.250,000.00']) assert.equal(parseMoney(text), null, text);

  for (const text of ['08/12/2026 10:00', '2026-12-08 10:00:00', '8 Des 2026 10.00', '08-12-26 10:00', '2026-12-08T03:00:00Z', '2026-12-08T10:00:00+0700', '8 December 2026, 10:00 WIB']) assert.equal(parseTime(text), at, text);
  assert.equal(parseTime('08/12/2026', '10:00'), at);
  assert.equal(parseTime('08/12', '', 2026), endOfDay('2026-12-08'));
  assert.ok(isWholeDay(parseTime('08/12/2026')!));
  for (const text of ['2026-02-30 10:00', '2026-12-08 24:00', '08/12', '12/31/2026', 'kemarin', '1.250.000', '']) assert.equal(parseTime(text), null, text);
});

const credits = (text: string, change: Partial<Layout> = {}) => {
  const rows = parseCells(text);
  const { known: _, ...layout } = guessLayout(rows);
  return readRows(rows, { ...layout, ...change });
};
const WANT = [
  { bookedAt: endOfDay('2026-12-08'), description: 'QRIS 08/12', amount: 1_250_000 },
  { bookedAt: endOfDay('2026-12-09'), description: 'QRIS 09/12', amount: 98_500 },
];

test('empat susunan mutasi yang berbeda menghasilkan catatan yang sama', () => {
  const files = {
    'debit dan kredit terpisah, titik koma': 'Tanggal;Uraian;Debit;Kredit;Saldo\n08/12/2026;QRIS 08/12;0,00;1.250.000,00;5.000.000,00\n08/12/2026;BIAYA ADM;15.000,00;0,00;4.985.000,00\n09/12/2026;QRIS 09/12;;98.500,00;5.083.500,00\n',
    'pembuka, CR/DB di dalam sel, dan penutup': 'Informasi Rekening\nNama :,TOKO SAYA\nPeriode :,01/12/2026 - 31/12/2026\n\nTanggal Transaksi,Keterangan,Cabang,Jumlah,Saldo\n08/12/2026,QRIS 08/12,0000,"1,250,000.00 CR","5,000,000.00"\n08/12/2026,BIAYA ADM,0000,"15,000.00 DB","4,985,000.00"\n09/12/2026,QRIS 09/12,0000,"98,500.00 CR","5,083,500.00"\nSaldo Awal :,"3,750,000.00"\nSaldo Akhir :,"5,083,500.00"\n',
    'penanda di kolom sendiri, bahasa Inggris, tab': 'Posting Date\tDescription\tAmount\tDB/CR\n8 Dec 2026\tQRIS 08/12\t1250000.00\tCR\n8 Dec 2026\tADMIN FEE\t15000.00\tDB\n9 Dec 2026\tQRIS 09/12\t98500.00\tCR\n',
    'tanda minus, tanggal ISO': '"date","description","amount"\n"2026-12-08","QRIS 08/12","1250000"\n"2026-12-08","BIAYA ADM","-15000"\n"2026-12-09","QRIS 09/12","98500"\n',
  };
  for (const [name, text] of Object.entries(files)) {
    const r = credits(text);
    assert.deepEqual(r.errors, [], name);
    assert.equal(r.parsed.kind, 'mutasi', name);
    assert.deepEqual(r.parsed.rows, WANT, name);
    assert.ok(r.skipped.some((s) => s.message === 'bukan uang masuk'), name);
  }
  const footer = credits(files['pembuka, CR/DB di dalam sel, dan penutup']).skipped.filter((s) => s.message.startsWith('penutup'));
  assert.deepEqual(footer.map((s) => s.line), [9, 10]);
});

test('tanggal tanpa tahun meminta tahunnya', () => {
  const text = "Tanggal,Keterangan,Jumlah\n'08/12,QRIS 08/12,\"1,250,000.00 CR\"\n'09/12,QRIS 09/12,\"98,500.00 CR\"\n";
  assert.equal(credits(text).needsYear, true);
  assert.deepEqual(credits(text, { year: 2026 }).parsed.rows, WANT);
});

test('laporan pencairan dan ekspor kasir dengan judul kolom sendiri', () => {
  const report = 'Order ID,Transaction Date,Transaction Status,Gross Amount,MDR,Settlement Date\nA-1,2026-12-08 10:00:00,settlement,185000,1295,2026-12-09\nA-2,2026-12-08 11:00:00,expire,50000,0,\nA-1,2026-12-08 10:00:00,settlement,185000,-1295,2026-12-09\nTOTAL,,,370000,2590,\n';
  const rows = parseCells(report);
  const guess = guessLayout(rows);
  assert.equal(guess.kind, 'pencairan');
  const { known: _, ...layout } = guess;
  const r = readRows(rows, { ...layout, columns: { ...layout.columns, status: 2 }, keep: ['settlement'] });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.parsed.rows.map((l) => ('lineNo' in l ? [l.lineNo, l.fee, l.net, l.batch] : [])), [['A-1#1', 1295, 183_705, '2026-12-09'], ['A-1#2', 1295, 183_705, '2026-12-09']]);
  assert.deepEqual(r.skipped.map((s) => s.line), [3, 5]);

  const till = readFile('No Struk;Tanggal;Jam;Total;RRN\nT01;08/12/2026;10:00;185.000;731904428816\n');
  assert.deepEqual(till.parsed, { kind: 'penjualan', rows: [{ invoice: 'T01', paidAt: at, amount: 185_000, ref: '731904428816' }] });
  assert.throws(() => readFile('No Struk;Tanggal;Jam;Total;RRN\nT01;08/12/2026;10:00;185.000;7,31904E+11\n'), (e: CsvError) => /Excel/.test(e.rows[0]!.message));
  assert.throws(() => readFile('No Struk;Tanggal;Jam;Total;RRN\nT01;08/12/2026;10:00;-185.000;1\n'), (e: CsvError) => /refund/.test(e.rows[0]!.message));
});

test('susunan yang pernah dipakai dikenali walau pembukanya bergeser', () => {
  const layout = { kind: 'mutasi' as const, columns: { time: 0, description: 3, amount: 2 } };
  const remembered = [{ signature: signature(['Kapan', 'Kode', 'Rupiah', 'Berita']), layout }];
  const rows = parseCells('Rekening 123\nMilik,Toko\nKAPAN,Kode,Rupiah,Berita\n2026-12-08,x,1250000,QRIS 08/12\n');
  assert.deepEqual(guessLayout(rows, remembered), { ...layout, header: 2, known: true });
  assert.equal(guessLayout(rows).known, false);
});

test('yang hanya bertanggal tidak dipasangkan otomatis lewat nominal', () => {
  const day = endOfDay('2026-12-08');
  const r = matchSales([{ id: 1, ref: null, amount: 50_000, paidAt: day }], [line(10, 50_000, 0)]);
  assert.deepEqual([r.matches, r.suggestions], [[], [{ saleId: 1, lineIds: [10] }]]);
  assert.equal(matchCredits([{ id: 1, net: 700, closesAt: day }], [{ id: 1, amount: 700, bookedAt: at }]).matches.length, 1);
  assert.equal(matchCredits([{ id: 1, net: 700, closesAt: at }], [{ id: 1, amount: 700, bookedAt: day }]).matches.length, 1);
});

test('berkas yang salah ditolak utuh dengan nomor barisnya', () => {
  const bad = 'id_baris,ref_qris,waktu_transaksi,bruto,mdr,neto,kode_batch\n1,A,2026-12-08 10:00,1000,0,1000,X\n2,B,2026-13-08,1000,0,1000,X\n3,C,2026-12-08 10:00,1000,7,1000,X\n';
  assert.throws(() => readFile(bad), (e: CsvError) => {
    assert.deepEqual(e.rows.map((r) => r.line), [3, 4]);
    assert.match(e.rows[1]!.message, /nilai bersih/);
    return true;
  });
  assert.throws(() => readFile('a,b,c\n1,2,3\n'), /Kolom belum dipilih/);
  assert.throws(() => readFile('a,b\n1,2\n'), /bukan CSV/);
  assert.throws(() => readFile(''), /kosong/);
  assert.throws(() => readFile(`${TEMPLATES.mutasi.join(',')}\n`), /Tidak ada baris/);
  assert.throws(() => readFile('tanggal,keterangan,kredit\n2026-12-08,"buka,100\n'), /kutip/);
});

test('ekspor tidak bisa disusupi rumus Excel', () => {
  assert.equal(toCsv(['a'], [['=HYPERLINK("x")'], ['biasa, saja']]), 'a\n"\'=HYPERLINK(""x"")"\n"biasa, saja"\n');
});

test('data contoh sama untuk benih yang sama dan bisa dibaca kembali', () => {
  const files = sampleFiles('2026-12-26');
  assert.deepEqual(files, sampleFiles('2026-12-26'));
  for (const set of [files.history, files.latest]) for (const [kind, text] of Object.entries(set)) assert.equal(readFile(text).parsed.kind, kind);
  assert.equal(wibDate(fromWib('2026-12-08')), '2026-12-08');
  assert.equal(wibTime(fromWib('2026-12-08', 9, 5)), '09.05');
});
