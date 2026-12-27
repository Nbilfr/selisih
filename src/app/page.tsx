import Link from 'next/link';
import { wibDate } from '../domain/time.ts';
import { currentSpace } from '../server/session.ts';
import { KEEP_DAYS } from '../server/workspace.ts';
import { FeeCheck } from './FeeCheck.tsx';
import { StartForm } from './StartForm.tsx';

// Isinya bergantung pada cookie pengunjung.
export const dynamic = 'force-dynamic';

const CAUSES = [
  ['Pembayaran hilang', 'Ada di kasir, tetapi tidak ada di laporan pencairan pada tanggal yang sama.'],
  ['MDR kelebihan', 'Potongan tiap transaksi dibandingkan dengan tarif pada tanggalnya. Sejak 1 Oktober 2026, transaksi sampai Rp100.000 bebas MDR.'],
  ['Transfer kurang', 'Laporan menjanjikan satu jumlah, tetapi yang masuk ke rekening lebih kecil atau tidak ada.'],
  ['Tercatat dua kali', 'Referensi yang sama muncul lagi di laporan pencairan.'],
  ['Kasir salah catat', 'Nominal di nota berbeda dari yang dibayar, atau pembayarannya tidak punya nota.'],
] as const;

export default async function Home() {
  const space = await currentSpace().catch((error: unknown) => { console.error(error); return null; });
  return (
    <main className="front">
      <section className="front-lead">
        <p className="brand">Selisih</p>
        <h1>Cari uang QRIS yang tidak sampai ke rekening</h1>
        <p className="lede">Unggah ekspor kasir, laporan pencairan, dan mutasi bank. Selisih mencocokkan ketiganya, lalu menunjukkan nota mana yang uangnya kurang dan kenapa.</p>
        {space ? <Link className="solid big" href="/harian">Buka pembukuan {space.store}</Link> : <StartForm />}
        <p className="quiet">Tanpa akun. Berkasnya hanya bisa dibuka dari browser ini dan dihapus {KEEP_DAYS} hari setelah perubahan terakhir.</p>
      </section>
      <section className="front-picture"><FeeCheck today={wibDate(Date.now())} /></section>
      <section className="front-causes">
        <h2>Yang dicari di antara tiga berkas</h2>
        <dl>{CAUSES.map(([name, how]) => <div key={name}><dt>{name}</dt><dd>{how}</dd></div>)}</dl>
      </section>
      <footer className="front-foot"><a href="https://github.com/Nbilfr/selisih">Kode sumber di GitHub</a><a href="https://www.jurnal.id/id/blog/blog-mdr-qris/">Sumber tarif MDR</a></footer>
    </main>
  );
}
