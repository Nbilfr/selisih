import type { Metadata } from 'next';
import Link from 'next/link';
import { dayLong, dayShort, rp } from '../../../domain/format.ts';
import { KINDS, listFindings } from '../../../server/findings.ts';
import { coverage, dayTotals, getDay } from '../../../server/queries.ts';
import { read } from '../../../server/session.ts';
import { Flow } from '../../Flow.tsx';

export const metadata: Metadata = { title: 'Harian' };

export default async function Daily({ searchParams }: { searchParams: Promise<{ hari?: string }> }) {
  const asked = (await searchParams).hari;
  const { days, date, day, category, findings, complete } = await read(async (tx, space) => {
    const days = await dayTotals(tx);
    const findings = await listFindings(tx);
    // Tanpa pilihan, buka hari terbaru yang uangnya kurang supaya langsung ada yang bisa diperiksa.
    const fallback = findings.find((f) => f.kind === 'belum-cair')?.date ?? days.at(-1)?.date;
    const date = days.some((d) => d.date === asked) ? asked! : fallback;
    const complete = (await coverage(tx)).every((c) => c.rows > 0);
    return { days, date, findings, complete, category: space.category, day: date ? await getDay(tx, date) : null };
  });
  if (!date || !day) return <main className="page"><h1>Belum ada penjualan</h1><p>Halaman ini terisi setelah berkas penjualan diimpor.</p><p className="next"><Link className="solid" href="/impor">Impor berkas</Link></p></main>;

  const short = findings.filter((f) => f.amount > 0 && KINDS[f.kind].claim && f.status !== 'selesai');
  const total = short.reduce((n, f) => n + f.amount, 0);
  const causes = [...Map.groupBy(short, (f) => f.kind)].map(([kind, list]) => ({ kind, amount: list.reduce((n, f) => n + f.amount, 0) })).sort((a, b) => b.amount - a.amount);
  const peak = days.reduce((n, d) => Math.max(n, d.sold), 1);
  const index = days.findIndex((d) => d.date === date);
  // Lebih dari 45 batang tidak terbaca, jadi yang tampil hari-hari di sekitar pilihan.
  const first = Math.max(0, Math.min(index - 22, days.length - 45));
  const shown = days.slice(first, first + 45);
  const today = findings.filter((f) => f.kind !== 'tak-dikenal' && f.date === date);
  const [previous, next] = [days[index - 1], days[index + 1]];

  return (
    <main>
      <section className="summary">
        <div>
          <p>{dayShort(days[0]!.date)} sampai {dayShort(days.at(-1)!.date)}, toko kurang menerima</p>
          <h1>{rp(total)}</h1>
          <ul>{causes.map((c) => <li key={c.kind}><b>{rp(c.amount)}</b> {KINDS[c.kind].label.replace(/^./, (first) => first.toLowerCase())}</li>)}</ul>
          {total === 0 && <p>{complete ? 'Tidak ada yang perlu ditagih.' : <>Angka ini baru benar setelah laporan pencairan dan mutasi bank ikut <Link href="/impor">diimpor</Link>.</>}</p>}
        </div>
        <nav className="month" aria-label="Pilih hari">
          {shown.map((d) => (
            <Link key={d.date} href={`/harian?hari=${d.date}`} scroll={false} aria-current={d.date === date ? 'date' : undefined}
              aria-label={`${dayLong(d.date)}, terjual ${rp(d.sold)}, belum sampai ${rp(d.sold - d.landed)}`}>
              <i style={{ height: `${(d.sold / peak) * 100}%` }}><u style={{ height: `${(d.landed / d.sold) * 100}%` }} /></i>
              <span>{Number(d.date.slice(8))}</span>
            </Link>
          ))}
        </nav>
      </section>
      <section className="page">
        <div className="day-head">
          <h2>{dayLong(date)}</h2>
          <p>{rp(days[index]!.sold)} terjual, <mark>{rp(days[index]!.landed)}</mark> sudah di bank</p>
          <nav aria-label="Hari sebelum dan sesudah">
            {previous && <Link href={`/harian?hari=${previous.date}`} scroll={false}>{dayShort(previous.date)}</Link>}
            {next && <Link href={`/harian?hari=${next.date}`} scroll={false}>{dayShort(next.date)}</Link>}
          </nav>
        </div>
        {today.length > 0 && <ul className="day-notes">{today.map((f) => <li key={f.key}><b>{KINDS[f.kind].label}.</b> {f.title}. {f.detail}</li>)}</ul>}
        <Flow key={date} day={day} category={category} date={date} />
      </section>
    </main>
  );
}
