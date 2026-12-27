'use client';
import { useState, type CSSProperties } from 'react';
import { overcharge, type Category } from '../domain/mdr.ts';
import { dayShort, rp, rpShort } from '../domain/format.ts';
import { atTime, isWholeDay, wibDate, wibTime } from '../domain/time.ts';
import type { DayBatch, DayCredit, DayDetail, DayLine, DaySale } from '../server/queries.ts';
import { ActionForm } from './ActionForm.tsx';
import { pairSaleAction, unpairCreditAction, unpairSaleAction } from './actions.ts';

const ROW = 34;
const NODE = 58;

interface Row { key: string; at: number; amount: number; sale?: DaySale; line?: DayLine; batch?: DayBatch; y: number }
interface Placed<T> { item: T; y: number }

/** Menjaga jarak antarkotak tanpa mengubah urutannya. */
function spread<T>(nodes: Placed<T>[]): Placed<T>[] {
  let floor = NODE / 2;
  return nodes.sort((a, b) => a.y - b.y).map((n) => {
    const y = Math.max(n.y, floor);
    floor = y + NODE + 8;
    return { ...n, y };
  });
}
/** Bagian akhir nomor panjang yang membedakannya dari yang lain. */
const tail = (text: string, max: number) => (text.length > max ? `…${text.slice(1 - max)}` : text);
const mean = (values: number[]) => values.reduce((n, v) => n + v, 0) / values.length;

function layout(day: DayDetail) {
  const batchOf = new Map(day.batches.map((b) => [b.id, b]));
  const lineOf = new Map(day.lines.map((l) => [l.id, l]));
  const rows: Row[] = [
    ...day.sales.map((sale) => {
      const line = sale.lineId ? lineOf.get(sale.lineId) : undefined;
      return { key: `n${sale.id}`, at: sale.at, amount: sale.amount, sale, line, batch: line && batchOf.get(line.batchId), y: 0 };
    }),
    ...day.lines.filter((l) => !l.saleId).map((line) => ({ key: `b${line.id}`, at: line.at, amount: line.gross, line, batch: batchOf.get(line.batchId), y: 0 })),
  ].sort((a, b) => a.at - b.at).map((r, i) => ({ ...r, y: i * ROW + ROW / 2 }));
  const batches = spread(day.batches.map((item) => ({ item, y: mean(rows.filter((r) => r.batch === item).map((r) => r.y)) })));
  const end = rows.length * ROW;
  const credits = spread(day.credits.map((item) => {
    const from = batches.filter((b) => item.batchIds.includes(b.item.id)).map((b) => b.y);
    return { item, y: from.length ? mean(from) : end };
  }));
  const height = Math.max(end, ...[...batches, ...credits].map((n) => n.y + NODE / 2)) + 4;
  return { rows, batches, credits, height };
}

const curve = (from: number, to: number) => `M0 ${from}C50 ${from} 50 ${to} 100 ${to}`;
const weight = (amount: number) => Math.min(5, 1 + Math.sqrt(amount) / 260);

export function Flow({ day, category, date }: { day: DayDetail; category: Category; date: string }) {
  const { rows, batches, credits, height } = layout(day);
  const [chosen, choose] = useState<string | null>(null);
  const row = rows.find((r) => r.key === chosen) ?? null;
  const yOfBatch = new Map(batches.map((b) => [b.item.id, b.y]));

  return (
    <div className="flow">
      <div className="flow-heads"><span>Kasir</span><span>Penyedia QRIS</span><span>Bank</span></div>
      <div className="flow-map" style={{ height }}>
        <ol className="flow-rows">
          {rows.map((r) => {
            const state = !r.line || !r.sale ? 'lost' : r.batch?.creditId ? 'landed' : 'waiting';
            const label = r.sale ? tail(r.sale.invoice, 14) : 'tanpa nota';
            const body = <><time>{isWholeDay(r.at) ? '' : wibTime(r.at)}</time><span className="flow-name">{label}</span><b><mark>{rp(r.amount)}</mark></b></>;
            return (
              <li key={r.key} className={state}>
                <button className="flow-row" aria-pressed={r.key === chosen} onClick={() => choose(r.key === chosen ? null : r.key)}>{body}</button>
              </li>
            );
          })}
        </ol>
        <svg className="strands" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
          {row?.batch && <path className="glow" d={curve(row.y, yOfBatch.get(row.batch.id)!)} />}
          {rows.map((r) => r.batch
            ? <path key={r.key} className={r.sale ? '' : 'lost'} style={{ strokeWidth: weight(r.amount) }} d={curve(r.y, yOfBatch.get(r.batch.id)!)} />
            : <path key={r.key} className="lost" style={{ strokeWidth: 2 }} d={`M0 ${r.y}H22C30 ${r.y} 34 ${r.y - 3} 38 ${r.y - 9}M22 ${r.y}C30 ${r.y} 35 ${r.y + 2} 41 ${r.y + 8}`} />)}
        </svg>
        <div className="flow-nodes">
          {batches.map(({ item, y }) => {
            const lines = day.lines.filter((l) => l.batchId === item.id);
            const extra = lines.reduce((n, l) => n + overcharge(category, l.gross, l.fee, l.at), 0);
            return (
              <div key={item.id} className="node" style={{ '--y': `${y}px` } as CSSProperties}>
                <span title={item.code}>{tail(item.code, 12)}</span><b>{rpShort(item.net)}</b>
                {extra > 0 && <em>MDR lebih {rp(extra)}</em>}
              </div>
            );
          })}
        </div>
        <svg className="strands" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
          {credits.flatMap(({ item, y }) => batches.filter((b) => item.batchIds.includes(b.item.id)).map((b) => (
            <path key={b.item.id} className={row?.batch === b.item ? 'trunk on' : 'trunk'} d={curve(b.y, y)} />
          )))}
        </svg>
        <div className="flow-nodes">
          {credits.map(({ item, y }) => {
            const linked = item.batchIds.length > 0;
            return (
              <div key={item.id} className={linked ? 'node bank' : 'node bank lost'} style={{ '--y': `${y}px` } as CSSProperties}>
                <span>{(wibDate(item.at) !== date || isWholeDay(item.at)) && `${Number(wibDate(item.at).slice(8))}/${Number(wibDate(item.at).slice(5, 7))} `}{!isWholeDay(item.at) && wibTime(item.at)}</span>
                <b>{linked ? <mark>{rpShort(item.amount)}</mark> : rpShort(item.amount)}</b>
                {!linked && <em>belum cocok</em>}
              </div>
            );
          })}
        </div>
      </div>
      {row
        ? <Trail key={row.key} row={row} day={day} category={category} onClose={() => choose(null)} />
        : <p className="hint">Pilih satu nota untuk melihat perjalanan uangnya.</p>}
    </div>
  );
}

const METHODS = { ref: 'nomor referensi sama', nominal: 'nominal dan waktunya cocok', manual: 'dipasangkan manual' };

function Trail({ row, day, category, onClose }: { row: Row; day: DayDetail; category: Category; onClose: () => void }) {
  const { sale, line, batch } = row;
  const credit: DayCredit | undefined = batch?.creditId ? day.credits.find((c) => c.id === batch.creditId) : undefined;
  const extra = line ? overcharge(category, line.gross, line.fee, line.at) : 0;
  const orphans = day.lines.filter((l) => !l.saleId).sort((a, b) => Math.abs(a.gross - row.amount) - Math.abs(b.gross - row.amount)).slice(0, 4);
  return (
    <aside className="trail" aria-live="polite">
      <header><h2>{sale ? `Nota ${sale.invoice}` : `Referensi ${line!.ref}`}</h2><button className="plain" onClick={onClose}>Tutup</button></header>
      <ol>
        <li className={sale ? '' : 'lost'}>
          <h3>Kasir</h3>
          {sale ? <p>{rp(sale.amount)}{atTime(sale.at)}{!sale.ref && ', referensi tidak ditulis'}</p> : <p>Tidak ada nota untuk pembayaran ini.</p>}
        </li>
        <li className={line ? '' : 'lost'}>
          <h3>Penyedia QRIS</h3>
          {line ? <>
            <p>{rp(line.gross)} dipotong MDR {rp(line.fee)}, bersih {rp(line.gross - line.fee)}</p>
            {extra > 0 && <p className="warn">Tarif resmi {rp(line.fee - extra)}. Kelebihan {rp(extra)}.</p>}
            {sale && line.gross !== sale.amount && <p className="warn">Berbeda {rp(Math.abs(sale.amount - line.gross))} dari nota kasir.</p>}
            {sale?.method && <p className="quiet">Berpasangan karena {METHODS[sale.method]}.</p>}
          </> : <p>Tidak ada di laporan pencairan.</p>}
        </li>
        <li className={credit ? '' : 'lost'}>
          <h3>Bank</h3>
          {credit ? <p>Masuk {dayShort(wibDate(credit.at))}{atTime(credit.at)} bersama {credit.batchIds.length > 1 ? `${credit.batchIds.length} batch` : 'satu batch'}, total {rp(credit.amount)}</p>
            : <p>{batch ? 'Batch ini belum terlihat di mutasi.' : 'Belum ada uang yang masuk.'}</p>}
        </li>
      </ol>
      <div className="trail-actions">
        {sale && line && <ActionForm action={unpairSaleAction} fields={{ sale: sale.id }}><button>Lepas pasangan nota</button></ActionForm>}
        {credit && <ActionForm action={unpairCreditAction} fields={{ credit: credit.id }}><button>Batalkan pencairan</button></ActionForm>}
        {sale && !line && orphans.length > 0 && <>
          <h3>Pasangkan dengan</h3>
          {orphans.map((o) => (
            <ActionForm key={o.id} action={pairSaleAction} fields={{ sale: sale.id, line: o.id }}>
              <button>{rp(o.gross)}{atTime(o.at)}, ref …{o.ref.slice(-6)}</button>
            </ActionForm>
          ))}
        </>}
      </div>
    </aside>
  );
}
