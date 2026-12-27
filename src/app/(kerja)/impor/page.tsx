import type { Metadata } from 'next';
import { toCsv } from '../../../domain/csv.ts';
import { count, dayFull } from '../../../domain/format.ts';
import { FILE_KINDS, TEMPLATES, type FileKind } from '../../../domain/layout.ts';
import { wibDate, wibTime } from '../../../domain/time.ts';
import { listLayouts } from '../../../server/imports.ts';
import { coverage, listImports } from '../../../server/queries.ts';
import { read } from '../../../server/session.ts';
import { KEEP_DAYS } from '../../../server/workspace.ts';
import { ActionForm } from '../../ActionForm.tsx';
import { removeAction } from '../../actions.ts';
import { ImportForm } from './ImportForm.tsx';

export const metadata: Metadata = { title: 'Impor' };
const SOURCES: Record<FileKind, { name: string; from: string }> = {
  penjualan: { name: 'Penjualan', from: 'Ekspor transaksi QRIS dari aplikasi kasir' },
  pencairan: { name: 'Pencairan', from: 'Laporan settlement dari penyedia QRIS' },
  mutasi: { name: 'Mutasi bank', from: 'Unduhan mutasi dari internet banking' },
};

export default async function Import() {
  const { imports, layouts, files } = await read(async (tx) => ({ imports: await listImports(tx), layouts: await listLayouts(tx), files: await coverage(tx) }));
  return (
    <main className="page">
      <h1>Impor</h1>
      <ul className="coverage">
        {FILE_KINDS.map((kind) => {
          const have = files.find((f) => f.kind === kind)!;
          return (
            <li key={kind} className={have.rows ? 'have' : undefined}>
              <h2>{SOURCES[kind].name}</h2>
              <p>{have.rows ? `${count(have.rows)} baris, ${dayFull(wibDate(have.first!))} sampai ${dayFull(wibDate(have.last!))}` : SOURCES[kind].from}</p>
            </li>
          );
        })}
      </ul>
      <ImportForm remembered={layouts} />
      {imports.length > 0 && <>
        <h2>Riwayat</h2>
        <div className="scroll">
          <table className="history">
            <thead><tr><th>Berkas</th><th>Waktu</th><th>Baris</th><th>Baru</th></tr></thead>
            <tbody>{imports.map((i) => <tr key={i.id}><td>{i.filename}</td><td>{wibDate(i.at).split('-').reverse().join('/')} {wibTime(i.at)}</td><td>{i.total}</td><td>{i.added}</td></tr>)}</tbody>
          </table>
        </div>
      </>}
      <h2>Berkas buatan sendiri</h2>
      <p>Judul kolomnya bebas karena bisa dicocokkan saat impor. Kalau mau yang langsung dikenali, pakai templat kosong: {FILE_KINDS.map((kind, i) => (
        <span key={kind}>{i > 0 && ', '}<a download={`${kind}.csv`} href={`data:text/csv;charset=utf-8,${encodeURIComponent(toCsv(TEMPLATES[kind], []))}`}>{kind}.csv</a></span>
      ))}.</p>
      <h2>Hapus pembukuan</h2>
      <p>Pembukuan ini hanya bisa dibuka dari browser ini, dan terhapus sendiri {KEEP_DAYS} hari setelah perubahan terakhir.</p>
      <details className="remove"><summary>Hapus sekarang</summary>
        <p>Semua berkas, pasangan, dan jurnal dihapus dari server. Ini tidak bisa dibatalkan.</p>
        <ActionForm action={removeAction}><button className="danger">Ya, hapus semuanya</button></ActionForm>
      </details>
    </main>
  );
}
