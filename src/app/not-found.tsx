import Link from 'next/link';
export default function NotFound() {
  return <main className="page"><h1>Halaman tidak ditemukan</h1><p><Link href="/">Kembali ke halaman depan</Link></p></main>;
}
