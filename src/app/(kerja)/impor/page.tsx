import type { Metadata } from 'next';
import { COLUMNS, type FileKind } from '../../../domain/csv.ts';
import { dayLong } from '../../../domain/format.ts';
import { wibDate, wibTime } from '../../../domain/time.ts';
import { dayTotals, listImports } from '../../../server/queries.ts';
import { read } from '../../../server/session.ts';
import { ImportForm } from './ImportForm.tsx';

export const metadata: Metadata = { title: 'Impor' };
const SOURCES: Record<FileKind, string> = { penjualan: 'Dari aplikasi kasir', pencairan: 'Dari penyedia QRIS', mutasi: 'Dari internet banking' };

export default async function Import() {
  const { space, imports, ready } = await read(async (tx, space) => ({
    space, imports: await listImports(tx), ready: (await dayTotals(tx)).some((d) => d.date === space.sampleDate),
  }));
  return (
    <main className="page">
      <h1>Impor</h1>
      <ImportForm latest={ready ? null : dayLong(space.sampleDate)} />
      <h2>Bentuk berkas</h2>
      <div className="formats">
        {(Object.keys(COLUMNS) as FileKind[]).map((kind) => (
          <section key={kind}>
            <h3>{kind}.csv</h3><p>{SOURCES[kind]}</p>
            <ul>{COLUMNS[kind].map((c) => <li key={c}><code>{c}</code></li>)}</ul>
            <a href={`/contoh/${kind}.csv`} download>Unduh contoh</a>
          </section>
        ))}
      </div>
      <h2>Riwayat</h2>
      <div className="scroll">
        <table className="history">
          <thead><tr><th>Berkas</th><th>Waktu</th><th>Baris</th><th>Baru</th></tr></thead>
          <tbody>{imports.map((i) => <tr key={i.id}><td>{i.filename}</td><td>{wibDate(i.at).split('-').reverse().join('/')} {wibTime(i.at)}</td><td>{i.total}</td><td>{i.added}</td></tr>)}</tbody>
        </table>
      </div>
    </main>
  );
}
