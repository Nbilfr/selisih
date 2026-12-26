'use client';
import { useActionState, useRef, useState, type DragEvent } from 'react';
import { importAction, importLatestAction, type ActionState } from '../../actions.ts';

export function ImportForm({ latest }: { latest: string | null }) {
  const [upload, submit, uploading] = useActionState(importAction, {});
  const [sample, submitSample, loading] = useActionState(importLatestAction, {});
  const [names, setNames] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    if (!input.current || !event.dataTransfer.files.length) return;
    input.current.files = event.dataTransfer.files;
    setNames([...event.dataTransfer.files].map((f) => f.name));
  };
  return (
    <div className="import">
      <form action={submit} className={over ? 'drop over' : 'drop'} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
        <label htmlFor="berkas">Pilih atau seret sampai tiga berkas CSV</label>
        <input ref={input} id="berkas" name="berkas" type="file" accept=".csv,text/csv" multiple onChange={(e) => setNames([...e.target.files ?? []].map((f) => f.name))} />
        {names.length > 0 && <p>{names.join(', ')}</p>}
        <button className="solid" disabled={uploading}>{uploading ? 'Mencocokkan…' : 'Impor dan cocokkan'}</button>
        <Outcome state={upload} />
      </form>
      {(latest || sample.imported) && (
        <form action={submitSample} className="try">
          <h2>{latest ? `${latest} belum diimpor` : 'Hari terakhir sudah masuk'}</h2>
          {latest && <><p>Tiga berkas contohnya sudah siap. Impor untuk melihat pencocokan berjalan.</p>
            <button className="solid" disabled={loading}>{loading ? 'Mencocokkan…' : 'Impor hari terakhir'}</button></>}
          <Outcome state={sample} />
        </form>
      )}
    </div>
  );
}

function Outcome({ state }: { state: ActionState }) {
  return (
    <div aria-live="polite" className="outcome">
      {state.error && <p className="error">{state.error}</p>}
      {state.rows && state.rows.length > 0 && <ul>{state.rows.map((r) => <li key={r.line}>Baris {r.line}: {r.message}</li>)}</ul>}
      {state.imported && <ul>{state.imported.map((r) => <li key={r.kind}>{r.kind}: {r.added} baris baru{r.added < r.total && `, ${r.total - r.added} sudah ada`}</li>)}</ul>}
      {state.matched && <p><mark>{state.matched.sales} nota dan {state.matched.credits} uang masuk berpasangan.</mark>{state.matched.suggestions > 0 && ` ${state.matched.suggestions} perlu keputusan di halaman Temuan.`}</p>}
    </div>
  );
}
