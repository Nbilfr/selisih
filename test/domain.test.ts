import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CsvError, parseCells, parseFile, parseRupiah, parseWaktu, toCsv } from '../src/domain/csv.ts';
import { matchCredits, matchSales, type LineItem, type SaleItem } from '../src/domain/match.ts';
import { expectedFee, overcharge } from '../src/domain/mdr.ts';
import { sampleFiles } from '../src/domain/sample.ts';
import { fromWib, HOUR, wibDate, wibTime } from '../src/domain/time.ts';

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

test('CSV membaca pemisah, kutip, dan format Indonesia', () => {
  assert.deepEqual(parseCells('\uFEFFa;b\r\n"x;1";"kata ""kutip"""\r\n\r\n').map((r) => r.cells), [['a', 'b'], ['x;1', 'kata "kutip"']]);
  for (const text of ['Rp1.250.000,00', '1.250.000', '1250000', '1,250,000.00', 'Rp 1250000']) assert.equal(parseRupiah(text), 1_250_000, text);
  for (const text of ['', '-5', '12,5', '1.25', 'abc', '1e6']) assert.equal(parseRupiah(text), null, text);
  assert.equal(parseWaktu('08/12/2026 10:00'), at);
  assert.equal(parseWaktu('2026-12-08 10:00:00'), at);
  assert.equal(parseWaktu('2026-02-30 10:00'), null);
  assert.equal(parseWaktu('2026-12-08 24:00'), null);
});

test('berkas yang salah ditolak utuh dengan nomor barisnya', () => {
  const bad = 'id_baris,ref_qris,waktu_transaksi,bruto,mdr,neto,kode_batch\n1,A,2026-12-08 10:00,1000,0,1000,X\n2,B,kemarin,1000,0,1000,X\n3,C,2026-12-08 10:00,1000,7,1000,X\n';
  assert.throws(() => parseFile(bad), (e: CsvError) => {
    assert.deepEqual(e.rows.map((r) => r.line), [3, 4]);
    assert.match(e.rows[1]!.message, /neto/);
    return true;
  });
  assert.throws(() => parseFile('a,b\n1,2\n'), /tidak dikenali/);
  assert.throws(() => parseFile(''), /kosong/);
  assert.throws(() => parseFile('tanggal,keterangan,kredit\n2026-12-08,"buka,100\n'), /kutip/);
});

test('ekspor tidak bisa disusupi rumus Excel', () => {
  assert.equal(toCsv(['a'], [['=HYPERLINK("x")'], ['biasa, saja']]), 'a\n"\'=HYPERLINK(""x"")"\n"biasa, saja"\n');
});

test('data contoh sama untuk benih yang sama dan bisa dibaca kembali', () => {
  const files = sampleFiles('2026-12-26');
  assert.deepEqual(files, sampleFiles('2026-12-26'));
  for (const set of [files.history, files.latest]) for (const [kind, text] of Object.entries(set)) assert.equal(parseFile(text).kind, kind);
  assert.equal(wibDate(fromWib('2026-12-08')), '2026-12-08');
  assert.equal(wibTime(fromWib('2026-12-08', 9, 5)), '09.05');
});
