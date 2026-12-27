import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openEmbedded, openServer, type Db, type Tx } from '../src/server/db.ts';
import { listFindings, reviewFinding } from '../src/server/findings.ts';
import { importFile, listLayouts } from '../src/server/imports.ts';
import { pairCredit, pairSale, runMatching, unpairCredit, unpairSale } from '../src/server/matching.ts';
import { balances, dayTotals, getDay, listJournals, listSuggestions, transitProof } from '../src/server/queries.ts';
import { createWorkspace, deleteWorkspace } from '../src/server/workspace.ts';
import { sampleFiles } from './sample.ts';

const { history, latest } = sampleFiles('2026-12-26');
let db: Db, ws: string;
before(async () => {
  db = process.env.TEST_DATABASE_URL ? await openServer(process.env.TEST_DATABASE_URL) : await openEmbedded();
  ws = await createWorkspace(db, 'Toko uji', 'reguler');
  await inside(async (tx) => {
    for (const [name, text] of Object.entries(history)) await importFile(tx, `${name}.csv`, text);
    await runMatching(tx);
  });
});
after(() => db.close());

const inside = <T,>(work: (tx: Tx) => Promise<T>) => db.workspace(ws, work);
const ledger = async (tx: Tx) => Object.fromEntries((await balances(tx)).map((b) => [b.account, b.amount]));

/** Tiga hal yang harus benar setelah perubahan apa pun. */
async function assertSound() {
  await inside(async (tx) => {
    const book = await ledger(tx);
    assert.equal(Object.values(book).reduce((n, v) => n + v, 0), 0, 'total debit sama dengan kredit');
    const proof = await transitProof(tx);
    assert.equal(book.perjalanan, proof.waiting + proof.mismatch, 'saldo kas di perjalanan bisa dijelaskan per transaksi');
    const [paid] = await tx.query<{ total: number }>('select coalesce(sum(amount), 0)::bigint as total from credit c where exists (select from batch where credit_id = c.id)');
    assert.equal(book.bank, paid!.total, 'saldo bank sama dengan mutasi yang sudah cocok');
  });
}

test('setiap kejanggalan yang ditanam', async () => {
  await assertSound();
  const kinds = Object.groupBy(await inside(listFindings), (f) => f.kind);
  const count = Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, v.length]));
  assert.deepEqual(count, { potongan: 3, 'belum-cair': 2, dobel: 1, 'nominal-beda': 1, 'tanpa-nota': 1, 'tak-dikenal': 1 });
  assert.ok(kinds.potongan!.every((f) => f.amount > 0));
  const suggestions = await inside(listSuggestions);
  assert.deepEqual(suggestions.map((s) => s.kind), ['pencairan', 'nota', 'nota']);
  const short = suggestions[0]!;
  assert.ok(short.kind === 'pencairan' && short.net - short.amount === 25_000);
});

test('hari Senin menampilkan batch Minggu yang digabung dalam satu uang masuk', async () => {
  const sunday = await inside((tx) => getDay(tx, '2026-12-20'));
  assert.ok(sunday.batches.length > 1);
  assert.equal(new Set(sunday.batches.map((b) => b.creditId)).size, 1);
  assert.equal(sunday.sales.filter((s) => s.lineId).length, sunday.sales.length);
});

test('keputusan orang dibukukan, bisa dibatalkan, dan tidak dipasang ulang otomatis', async () => {
  const [short, first] = await inside(listSuggestions);
  assert.ok(short?.kind === 'pencairan' && first?.kind === 'nota');
  const start = await inside(ledger);

  await inside((tx) => pairCredit(tx, short.creditId, short.batchIds));
  await assertSound();
  assert.equal((await inside(ledger)).selisih, 25_000);
  assert.ok((await inside(listFindings)).some((f) => f.kind === 'kurang-cair' && f.amount === 25_000));
  await assert.rejects(inside((tx) => pairCredit(tx, short.creditId, short.batchIds)), /sudah berpasangan/);

  await inside((tx) => pairSale(tx, first.saleId, first.choices[0]!.lineId));
  await assertSound();
  // Dengan satu nota diputuskan, kembarannya tinggal punya satu calon dan selesai sendiri.
  assert.equal((await inside(listSuggestions)).length, 0);

  await inside((tx) => unpairSale(tx, first.saleId));
  await inside((tx) => unpairCredit(tx, short.creditId));
  await inside(runMatching);
  await assertSound();
  const end = await inside(ledger);
  assert.equal(end.bank, start.bank);
  assert.equal(end.selisih ?? 0, start.selisih ?? 0);
  const [held] = await inside((tx) => tx.query('select from line where sale_id = $1', [first.saleId]));
  assert.equal(held, undefined);
});

test('impor hari terakhir menambah data, mengulangnya tidak mengubah apa pun', async () => {
  const load = () => inside(async (tx) => {
    const added = [];
    for (const [name, text] of Object.entries(latest)) added.push((await importFile(tx, `${name}.csv`, text)).added);
    await runMatching(tx);
    return added;
  });
  assert.ok((await load()).every((n) => n > 0));
  await assertSound();
  const book = await inside(ledger);
  assert.deepEqual(await load(), [0, 0, 0]);
  assert.deepEqual(await inside(ledger), book);
  assert.equal((await inside(dayTotals)).length, 28);
});

test('baris yang bertentangan membatalkan seluruh impor', async () => {
  const invoice = await inside(async (tx) => (await tx.query<{ invoice: string }>('select invoice from sale limit 1'))[0]!.invoice);
  const text = `no_nota,waktu,nominal,ref_qris\nBARU-1,2026-12-20 10:00,5000,\n${invoice},2026-12-20 10:00,1,\n`;
  await assert.rejects(inside((tx) => importFile(tx, 'x.csv', text)), /isi yang berbeda/);
  assert.deepEqual(await inside((tx) => tx.query("select from sale where invoice = 'BARU-1'")), []);
});

test('satu ruang kerja tidak bisa melihat atau menyentuh yang lain', async () => {
  const other = await createWorkspace(db, 'Toko lain', 'mikro');
  const [mine] = await inside((tx) => tx.query<{ id: number }>('select s.id from sale s join line l on l.sale_id = s.id limit 1'));
  await db.workspace(other, async (tx) => {
    assert.deepEqual(await tx.query('select from sale where id = $1', [mine!.id]), []);
    assert.equal((await tx.query<{ n: number }>('select count(*) as n from workspace'))[0]!.n, 1);
    await assert.rejects(unpairSale(tx, mine!.id), /belum berpasangan/);
  });
  await assert.rejects(db.workspace(other, (tx) => tx.query(
    "insert into review (workspace_id, finding, status) values ($1, 'x', 'selesai')", [ws])), /row-level security/);
  await assertSound();
});

test('jurnal tidak bisa diubah dan yang tidak seimbang ditolak', async () => {
  await assert.rejects(inside((tx) => tx.query('update entry set amount = 1')), /permission denied/);
  await assert.rejects(inside((tx) => tx.query('delete from journal')), /permission denied/);
  await assert.rejects(inside((tx) => tx.query(
    "with j as (insert into journal (happened_at, memo) values (now(), 'x') returning id) insert into entry (journal_id, account, amount) select id, 'bank', 5 from j")), /tidak seimbang/);
  const journals = await inside((tx) => listJournals(tx, 1));
  assert.ok(journals.every((j) => j.entries.reduce((n, e) => n + e.amount, 0) === 0));
});

test('status temuan tersimpan, dan temuan yang tidak ada ditolak', async () => {
  const [finding] = await inside(listFindings);
  await inside((tx) => reviewFinding(tx, finding!.key, 'ditagih', 'Tiket 4821'));
  assert.equal((await inside(listFindings)).find((f) => f.key === finding!.key)!.note, 'Tiket 4821');
  await inside((tx) => reviewFinding(tx, finding!.key, null, ''));
  await assert.rejects(inside((tx) => reviewFinding(tx, 'potongan:1999-01-01', 'selesai', '')), /tidak ada/);
});

/** Satu ruang kerja baru dengan berkas yang disebut saja. */
async function fresh(files: string[]) {
  const id = await createWorkspace(db, 'Toko baru', 'reguler');
  await db.workspace(id, async (tx) => {
    for (const text of files) await importFile(tx, 'x.csv', text);
    await runMatching(tx);
  });
  return <T,>(work: (tx: Tx) => Promise<T>) => db.workspace(id, work);
}

test('berkas pasangan yang belum ada tidak membuat semuanya dianggap hilang', async () => {
  assert.deepEqual(await (await fresh([history.penjualan]))(listFindings), []);
  assert.deepEqual(await (await fresh([history.penjualan, history.mutasi]))(listFindings), []);
  const early = 'no_nota,waktu,nominal,ref_qris\nA,2026-12-01 10:00,50000,1\nB,2026-12-08 10:00,50000,2\nC,2026-12-09 10:00,50000,3\nD,2026-12-20 10:00,50000,4\n';
  const report = 'id_baris,ref_qris,waktu_transaksi,bruto,mdr,neto,kode_batch\n1,9,2026-12-08 09:00,70000,0,70000,X\n2,3,2026-12-09 10:00,50000,0,50000,X\n';
  const found = await (await fresh([early, report]))(listFindings);
  assert.deepEqual(found.map((f) => f.key), ['belum-cair:B', 'tanpa-nota:1'], 'A dan D di luar tanggal laporan');
});

test('mutasi bank biasa: susunannya diingat, dan impor ulang tidak menggandakan', async () => {
  const bank = (rows: string) => `Rekening,123\nTanggal,Keterangan,Jumlah,Saldo\n${rows}Saldo Akhir,,,1\n`;
  const first = '08/12/2026,QRIS,"50,000.00 CR",1\n08/12/2026,QRIS,"50,000.00 CR",1\n08/12/2026,ADM,"5,000.00 DB",1\n';
  const run = await fresh([]);
  const load = (rows: string) => run((tx) => importFile(tx, 'bank.csv', bank(rows)));
  assert.deepEqual(await load(first), { kind: 'mutasi', total: 2, added: 2 });
  assert.deepEqual(await load(first), { kind: 'mutasi', total: 2, added: 0 });
  assert.deepEqual(await load(`${first}09/12/2026,QRIS,"70,000.00 CR",1\n`), { kind: 'mutasi', total: 3, added: 1 });
  const layouts = await run(listLayouts);
  assert.equal(layouts.length, 1);
  assert.equal(layouts[0]!.signature, 'tanggal|keterangan|jumlah|saldo');
  assert.deepEqual(await inside(async (tx) => (await listLayouts(tx)).filter((l) => l.signature === layouts[0]!.signature)), []);
});

test('ruang kerja yang lama tidak dipakai dibersihkan, dan bisa dihapus sendiri', async () => {
  const count = async (id: string) => (await db.admin((tx) => tx.query('select from sale where workspace_id = $1', [id]))).length;
  const other = await createWorkspace(db, 'Lain', 'reguler');
  await db.workspace(other, (tx) => importFile(tx, 'x.csv', history.penjualan));
  await deleteWorkspace(db, other);
  assert.equal(await count(other), 0);
  assert.ok(await count(ws) > 0);
  await db.admin((tx) => tx.query("update workspace set used_at = now() - interval '31 days' where id = $1", [ws]));
  await createWorkspace(db, 'Baru', 'reguler');
  assert.equal(await count(ws), 0);
});
