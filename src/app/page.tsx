import { fromWib } from '../domain/time.ts';
import { currentSpace } from '../server/session.ts';
import type { DayDetail } from '../server/queries.ts';
import { Flow } from './Flow.tsx';
import { StartButton } from './StartButton.tsx';

// Tombolnya bergantung pada cookie pengunjung.
export const dynamic = 'force-dynamic';

const DATE = '2026-12-08';
const at = (h: number, m: number) => fromWib(DATE, h, m);
const PAID: [hour: number, minute: number, amount: number, batch: number | null][] = [
  [9, 14, 85_000, 1], [10, 2, 320_000, 1], [11, 25, 45_000, 1], [12, 8, 1_250_000, 2],
  [12, 51, 185_000, null], [13, 30, 60_000, 2], [15, 17, 450_000, 3], [17, 44, 95_000, 3],
];
const fee = (amount: number) => (amount > 100_000 ? Math.round(amount * 0.007) : 0);
const lines = PAID.flatMap(([h, m, gross, batchId], i) => (batchId ? [{ id: i + 1, lineNo: '', ref: '', at: at(h, m), gross, fee: fee(gross), batchId, saleId: i + 1 }] : []));
const batches = [1, 2, 3].map((id) => ({ id, code: `-${id}`, creditId: id, net: lines.filter((l) => l.batchId === id).reduce((n, l) => n + l.gross - l.fee, 0) }));
const PICTURE: DayDetail = {
  sales: PAID.map(([h, m, amount, batch], i) => ({ id: i + 1, invoice: `RK-${String(i + 1).padStart(3, '0')}`, at: at(h, m), amount, ref: null, lineId: batch && i + 1, method: batch ? 'ref' : null })),
  lines, batches,
  credits: [[12, 14], [14, 31], [19, 22]].map(([h, m], i) => ({ id: i + 1, at: at(h!, m!), amount: batches[i]!.net, description: '', batchIds: [i + 1] })),
};

export default async function Home() {
  const space = await currentSpace().catch((error: unknown) => { console.error(error); return null; });
  return (
    <main className="front">
      <section className="front-lead">
        <p className="brand">Selisih</p>
        <h1>Pembayaran QRIS yang tidak pernah sampai ke rekening, ketahuan di sini</h1>
        <p className="lede">Selisih mencocokkan nota kasir, laporan pencairan, dan mutasi bank, lalu menunjukkan nota mana yang uangnya kurang dan kenapa.</p>
        <StartButton label={space ? 'Lanjutkan contoh pembukuan' : 'Buka contoh pembukuan'} />
        <p className="quiet">Tanpa daftar. Tokonya fiktif dan datanya simulasi, dihapus setelah tiga hari.</p>
      </section>
      <section className="front-picture" aria-label="Contoh: delapan nota, tujuh sampai ke bank, satu senilai Rp185.000 tidak ada di laporan pencairan">
        <Flow day={PICTURE} category="reguler" date={DATE} still />
      </section>
      <section className="front-facts">
        <div><h2>Yang pasti dicocokkan otomatis</h2><p>Nomor referensi, lalu nominal dan waktu. Kalau calonnya lebih dari satu, Anda yang memutuskan.</p></div>
        <div><h2>MDR diperiksa per transaksi</h2><p>Sejak 1 Oktober 2026 transaksi sampai Rp100.000 bebas MDR. Penyedia yang masih memotong akan terlihat.</p></div>
        <div><h2>Tercatat di buku besar</h2><p>Setiap pencairan menjadi jurnal yang seimbang. Koreksi memakai jurnal balik, jadi jejaknya tidak hilang.</p></div>
      </section>
      <footer className="front-foot"><a href="https://github.com/Nbilfr/selisih">Kode sumber di GitHub</a><a href="https://www.jurnal.id/id/blog/blog-mdr-qris/">Sumber tarif MDR</a></footer>
    </main>
  );
}
