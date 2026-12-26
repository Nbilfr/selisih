'use client';
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main className="page"><h1>Halaman ini gagal dimuat</h1><p>Data Anda tidak berubah.</p><button className="solid" onClick={reset}>Coba lagi</button></main>;
}
