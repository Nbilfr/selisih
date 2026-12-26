import type { Metadata } from 'next';
import Link from 'next/link';
import { dayShort, rp } from '../../../domain/format.ts';
import { wibDate, wibTime } from '../../../domain/time.ts';
import { KINDS, listFindings, type Finding, type FindingKind } from '../../../server/findings.ts';
import { listSuggestions, type Suggestion } from '../../../server/queries.ts';
import { read } from '../../../server/session.ts';
import { ActionForm } from '../../ActionForm.tsx';
import { pairCreditAction, pairSaleAction, reviewAction } from '../../actions.ts';

export const metadata: Metadata = { title: 'Temuan' };

export default async function Findings() {
  const { findings, suggestions } = await read(async (tx) => ({ findings: await listFindings(tx), suggestions: await listSuggestions(tx) }));
  const groups = (Object.keys(KINDS) as FindingKind[]).map((kind) => ({ kind, list: findings.filter((f) => f.kind === kind) })).filter((g) => g.list.length);
  return (
    <main className="page">
      <div className="page-head"><h1>Temuan</h1><a className="solid" href="/klaim.csv" download>Unduh daftar klaim</a></div>
      {suggestions.length > 0 && (
        <section className="decide">
          <h2>Perlu keputusan Anda</h2>
          {suggestions.map((s) => <Decision key={s.id} s={s} />)}
        </section>
      )}
      {groups.map(({ kind, list }) => (
        <section key={kind} className="finding-group">
          <h2>{KINDS[kind].label} <span>{rp(Math.abs(list.reduce((n, f) => n + f.amount, 0)))}</span></h2>
          {list.map((f) => <Item key={f.key} f={f} />)}
        </section>
      ))}
      {!groups.length && !suggestions.length && <p>Tidak ada selisih. Semua penjualan sudah cocok dengan uang yang masuk.</p>}
    </main>
  );
}

function Decision({ s }: { s: Suggestion }) {
  const when = `${dayShort(wibDate(s.at))}, ${wibTime(s.at)}`;
  if (s.kind === 'pencairan') {
    const gap = s.net - s.amount;
    return (
      <article>
        <p><b>{rp(s.amount)}</b> masuk {when}. Batch {s.codes.join(', ')} menjanjikan {rp(s.net)}{gap !== 0 && <>, jadi <strong>{gap > 0 ? 'kurang' : 'lebih'} {rp(Math.abs(gap))}</strong></>}.</p>
        <ActionForm action={pairCreditAction} fields={{ credit: s.creditId, batch: s.batchIds }}><button>Pasangkan{gap !== 0 && ' dan catat selisihnya'}</button></ActionForm>
      </article>
    );
  }
  return (
    <article>
      <p>Nota <b>{s.invoice}</b> {rp(s.amount)}, {when}. {s.ref ? 'Referensinya tidak ditemukan.' : 'Kasir tidak menulis referensi.'} Yang mana pembayarannya?</p>
      <div className="choices">
        {s.choices.map((c) => <ActionForm key={c.lineId} action={pairSaleAction} fields={{ sale: s.saleId, line: c.lineId }}><button>Pukul {wibTime(c.at)}, referensi {c.ref.slice(-4)}</button></ActionForm>)}
      </div>
    </article>
  );
}

function Item({ f }: { f: Finding }) {
  const id = `catatan-${f.key}`;
  return (
    <article className={f.status === 'selesai' ? 'finding done' : 'finding'}>
      <Link href={`/harian?hari=${f.date}`}>{dayShort(f.date)}</Link>
      <div><h3>{f.title}</h3><p>{f.detail}</p>{f.note && <p className="quiet">Catatan: {f.note}</p>}</div>
      <b className="money">{rp(Math.abs(f.amount))}</b>
      <ActionForm action={reviewAction} fields={{ finding: f.key }} className="review">
        {f.status ? <><span>{f.status === 'ditagih' ? 'Sudah ditagih' : 'Selesai'}</span><button name="status" value="buka">Buka lagi</button></> : <label htmlFor={id}>Catatan <input id={id} name="note" maxLength={200} autoComplete="off" /></label>}
        {!f.status && KINDS[f.kind].claim && <button name="status" value="ditagih">Tandai ditagih</button>}
        {f.status !== 'selesai' && <button name="status" value="selesai">Selesai</button>}
        {f.status === 'ditagih' && <input type="hidden" name="note" value={f.note} />}
      </ActionForm>
    </article>
  );
}
