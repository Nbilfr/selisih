'use client';
import { useMemo } from 'react';
import { CsvError, spanOf, type Cells, type RowError } from '../../../domain/csv.ts';
import { count, dayFull, rp } from '../../../domain/format.ts';
import { FIELDS, FILE_KINDS, guessColumns, guessLayout, missing, readRows, type FileKind, type Layout, type Parsed, type Reading } from '../../../domain/layout.ts';
import { atTime, wibDate } from '../../../domain/time.ts';

export interface OpenedFile { id: number; name: string; text: string; rows: Cells[]; layout: Layout; known: boolean }

export const NAMES: Record<FileKind, string> = { penjualan: 'Penjualan kasir', pencairan: 'Laporan pencairan QRIS', mutasi: 'Mutasi bank' };
const HEADER_CHOICES = 25;

type Check = { reading: Reading; problem: null } | { reading: null; problem: string };
export function check(rows: Cells[], layout: Layout): Check {
  try { return { reading: readRows(rows, layout), problem: null }; } catch (error) {
    if (error instanceof CsvError) return { reading: null, problem: error.message };
    throw error;
  }
}
export const isReady = ({ reading }: Check) => !!reading && !reading.errors.length && reading.parsed.rows.length > 0;

/** Pilihan kolom dan hasil bacanya, dihitung di browser dengan kode yang sama dengan server. */
export function FilePreview({ file, onChange, onRemove }: { file: OpenedFile; onChange: (layout: Layout) => void; onRemove: () => void }) {
  const { rows, layout } = file;
  const { reading, problem } = useMemo(() => check(rows, layout), [rows, layout]);
  const header = rows[layout.header]?.cells ?? [];
  const sample = rows[layout.header + 1]?.cells ?? [];
  const width = Math.max(header.length, sample.length);
  const set = (change: Partial<Layout>) => onChange({ ...layout, ...change });
  const pick = (key: string, value: string) => {
    const { [key]: _, ...others } = layout.columns;
    const next = { ...layout, columns: value ? { ...others, [key]: Number(value) } : others };
    if (key === 'status') delete next.keep;
    onChange(next);
  };
  const reguess = (change: { kind?: FileKind; header?: number }) => {
    const at = change.header ?? layout.header;
    const { known: _, ...guess } = guessLayout(rows.slice(at));
    const kind = change.kind ?? guess.kind;
    onChange({ kind, header: at, columns: kind === guess.kind ? guess.columns : guessColumns(kind, rows[at]?.cells ?? []) });
  };
  const statuses = layout.columns.status === undefined ? [] : [...new Set(rows.slice(layout.header + 1).map((r) => r.cells[layout.columns.status!] ?? ''))].filter(Boolean).slice(0, 12);

  return (
    <section className="file" aria-label={file.name}>
      <header><h2>{file.name}</h2><button type="button" className="plain" onClick={onRemove}>Keluarkan</button></header>
      <details open={!file.known || !!problem || !!reading?.errors.length}>
        <summary>{file.known ? 'Kolomnya sudah dikenali' : 'Cocokkan kolomnya'}</summary>
        <div className="mapping">
          <label>Isi berkas
            <select value={layout.kind} onChange={(e) => reguess({ kind: e.target.value as FileKind })}>{FILE_KINDS.map((k) => <option key={k} value={k}>{NAMES[k]}</option>)}</select>
          </label>
          <label>Baris judul kolom
            <select value={layout.header} onChange={(e) => reguess({ header: Number(e.target.value) })}>
              {rows.slice(0, HEADER_CHOICES).map((r, i) => <option key={r.line} value={i}>{r.line}: {r.cells.filter(Boolean).join(', ').slice(0, 60)}</option>)}
            </select>
          </label>
          {FIELDS[layout.kind].map((f) => (
            <label key={f.key} className={f.required && layout.columns[f.key] === undefined ? 'absent' : undefined}>{f.label}
              <select value={layout.columns[f.key] ?? ''} onChange={(e) => pick(f.key, e.target.value)}>
                <option value="">{f.required ? 'Pilih kolom' : 'Tidak ada'}</option>
                {Array.from({ length: width }, (_, i) => <option key={i} value={i}>{header[i] || `Kolom ${i + 1}`}{sample[i] ? ` (${sample[i]!.slice(0, 24)})` : ''}</option>)}
              </select>
              {f.hint && <small>{f.hint}</small>}
            </label>
          ))}
          {(reading?.needsYear || layout.year) && (
            <label className={layout.year ? undefined : 'absent'}>Tahun
              <input type="number" min={2000} max={2100} value={layout.year ?? ''} placeholder="2026" onChange={(e) => {
                const { year: _, ...rest } = layout;
                onChange(e.target.value ? { ...rest, year: Number(e.target.value) } : rest);
              }} />
              <small>Tanggal di berkas ini ditulis tanpa tahun</small>
            </label>
          )}
          {statuses.length > 0 && (
            <fieldset className="statuses"><legend>Status yang dipakai</legend>
              {statuses.map((s) => {
                const kept = layout.keep ?? statuses;
                return <label key={s}><input type="checkbox" checked={kept.includes(s)} onChange={(e) => {
                  const next = e.target.checked ? [...kept, s] : kept.filter((v) => v !== s);
                  if (next.length) set({ keep: next });
                }} />{s}</label>;
              })}
            </fieldset>
          )}
        </div>
      </details>
      {problem && <p className="error">{missing(layout).length ? `Pilih dulu kolom ${missing(layout).join(', ')}.` : problem}</p>}
      {reading && <Result reading={reading} />}
    </section>
  );
}

const when = (ms: number) => `${dayFull(wibDate(ms))}${atTime(ms).replace(' pukul', ',')}`;
function table(parsed: Parsed): { head: string[]; rows: string[][]; times: number[]; total: number } {
  if (parsed.kind === 'penjualan') return {
    head: ['Nota', 'Waktu', 'Nominal', 'Referensi'], rows: parsed.rows.slice(0, 5).map((r) => [r.invoice, when(r.paidAt), rp(r.amount), r.ref ?? 'kosong']),
    times: parsed.rows.map((r) => r.paidAt), total: parsed.rows.reduce((n, r) => n + r.amount, 0),
  };
  if (parsed.kind === 'pencairan') return {
    head: ['Referensi', 'Waktu', 'Nilai', 'MDR', 'Bersih', 'Pencairan'], rows: parsed.rows.slice(0, 5).map((r) => [r.ref, when(r.paidAt), rp(r.gross), rp(r.fee), rp(r.net), r.batch]),
    times: parsed.rows.map((r) => r.paidAt), total: parsed.rows.reduce((n, r) => n + r.net, 0),
  };
  return {
    head: ['Tanggal', 'Keterangan', 'Uang masuk'], rows: parsed.rows.slice(0, 5).map((r) => [when(r.bookedAt), r.description, rp(r.amount)]),
    times: parsed.rows.map((r) => r.bookedAt), total: parsed.rows.reduce((n, r) => n + r.amount, 0),
  };
}

function Result({ reading }: { reading: Reading }) {
  const { head, rows, times, total } = table(reading.parsed);
  const span = spanOf(times);
  return (
    <div className="result">
      {reading.errors.length > 0 && (
        <div className="error"><p>{count(reading.errors.length)} baris belum bisa dibaca. Berkas ini disimpan utuh atau tidak sama sekali.</p><Lines rows={reading.errors} /></div>
      )}
      {span ? <>
        <p><b>{count(times.length)} baris</b>, {dayFull(span[0])}{span[1] !== span[0] && ` sampai ${dayFull(span[1])}`}, jumlah <b>{rp(total)}</b></p>
        <div className="scroll"><table>
          <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </table></div>
      </> : !reading.errors.length && <p className="error">Tidak ada baris yang bisa dipakai. Periksa pilihan kolomnya.</p>}
      {reading.skipped.length > 0 && <details className="skipped"><summary>{count(reading.skipped.length)} baris dilewati</summary><Lines rows={reading.skipped} /></details>}
    </div>
  );
}

const SHOWN = 12;
export const Lines = ({ rows }: { rows: RowError[] }) => (
  <ul>{rows.slice(0, SHOWN).map((r) => <li key={r.line}>Baris {r.line}: {r.message}</li>)}{rows.length > SHOWN && <li>dan {count(rows.length - SHOWN)} baris lagi</li>}</ul>
);
