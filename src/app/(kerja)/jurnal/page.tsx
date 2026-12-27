import type { Metadata } from 'next';
import Link from 'next/link';
import { dayShort, rp } from '../../../domain/format.ts';
import { atTime, wibDate } from '../../../domain/time.ts';
import { ACCOUNTS, type Account } from '../../../server/ledger.ts';
import { balances, listJournals, PAGE, transitProof } from '../../../server/queries.ts';
import { read } from '../../../server/session.ts';

export const metadata: Metadata = { title: 'Buku besar' };

export default async function Ledger({ searchParams }: { searchParams: Promise<{ hal?: string }> }) {
  const asked = Number((await searchParams).hal);
  const page = Number.isInteger(asked) && asked > 0 && asked < 10_000 ? asked : 1;
  const { journals, totals, proof } = await read(async (tx) => ({ journals: await listJournals(tx, page), totals: await balances(tx), proof: await transitProof(tx) }));
  const amount = new Map(totals.map((b) => [b.account, b.amount]));
  const transit = amount.get('perjalanan') ?? 0;
  const last = Math.max(1, Math.ceil((journals[0]?.total ?? 0) / PAGE));
  return (
    <main className="page">
      <h1>Buku besar</h1>
      <div className="books">
        <table className="ledger">
          <thead><tr><th>Akun</th><th>Debit</th><th>Kredit</th></tr></thead>
          <tbody>{(Object.keys(ACCOUNTS) as Account[]).map((a) => <Entry key={a} account={a} amount={amount.get(a) ?? 0} />)}</tbody>
          <tfoot><tr><th>Jumlah</th><td>{rp(totals.reduce((n, b) => n + Math.max(b.amount, 0), 0))}</td><td>{rp(-totals.reduce((n, b) => n + Math.min(b.amount, 0), 0))}</td></tr></tfoot>
        </table>
        <div className="proof">
          <h2>Isi kas di perjalanan</h2>
          <p className="figure">{rp(transit)}</p>
          <p>{rp(proof.waiting)} dari nota yang uangnya belum masuk bank{proof.mismatch !== 0 && <>, ditambah {rp(proof.mismatch)} karena nominal kasir berbeda dari pembayaran</>}.</p>
          <p>{transit === proof.waiting + proof.mismatch ? <mark>Cocok dengan transaksinya.</mark> : <strong className="warn">Tidak cocok dengan transaksinya.</strong>}</p>
        </div>
      </div>
      <h2>Jurnal</h2>
      <div className="journals">
        {journals.map((j) => (
          <article key={j.id}>
            <header><time>{dayShort(wibDate(j.at))}{atTime(j.at).replace(' pukul', ',')}</time><h3>{j.memo}</h3></header>
            <table className="ledger"><tbody>{j.entries.map((e) => <Entry key={e.account} account={e.account} amount={e.amount} />)}</tbody></table>
          </article>
        ))}
        {!journals.length && <p>Jurnal dibuat otomatis setelah berkas penjualan diimpor.</p>}
      </div>
      <nav className="pager" aria-label="Halaman jurnal">
        {page > 1 && <Link href={`/jurnal?hal=${page - 1}`}>Lebih baru</Link>}
        <span>Halaman {page} dari {last}</span>
        {page < last && <Link href={`/jurnal?hal=${page + 1}`}>Lebih lama</Link>}
      </nav>
    </main>
  );
}

const Entry = ({ account, amount }: { account: Account; amount: number }) => (
  <tr><th scope="row">{ACCOUNTS[account]}</th><td>{amount > 0 && rp(amount)}</td><td>{amount < 0 && rp(-amount)}</td></tr>
);
