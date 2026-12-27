'use client';
import { useActionState, useRef, useState, type DragEvent } from 'react';
import { CsvError, decode } from '../../../domain/csv.ts';
import { count } from '../../../domain/format.ts';
import { guessLayout, openFile, type Remembered } from '../../../domain/layout.ts';
import { importAction, type ActionState } from '../../actions.ts';
import { check, FilePreview, isReady, Lines, NAMES, type OpenedFile } from './FilePreview.tsx';

const MAX_FILES = 3;
const MAX_SIZE = 1_000_000;

export function ImportForm({ remembered }: { remembered: Remembered[] }) {
  const [files, setFiles] = useState<OpenedFile[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);

  const [state, submit, pending] = useActionState(async (previous: ActionState, form: FormData) => {
    const result = await importAction(previous, form);
    if (!result.error) setFiles([]);
    return result;
  }, {});

  const add = async (list: FileList | null) => {
    const failed: string[] = [];
    const opened: OpenedFile[] = [];
    for (const file of [...list ?? []]) {
      if (file.size > MAX_SIZE) { failed.push(`${file.name} lebih besar dari 1 MB.`); continue; }
      try {
        const text = decode(new Uint8Array(await file.arrayBuffer()));
        const rows = openFile(text);
        const { known, ...layout } = guessLayout(rows, remembered);
        opened.push({ id: nextId.current++, name: file.name, text, rows, layout, known });
      } catch (error) {
        failed.push(`${file.name}: ${error instanceof CsvError ? error.message : 'berkas ini tidak bisa dibaca.'}`);
      }
    }
    const all = [...files, ...opened];
    if (all.length > MAX_FILES) failed.push('Paling banyak tiga berkas sekaligus.');
    setFiles(all.slice(0, MAX_FILES));
    setProblems(failed);
    if (input.current) input.current.value = ''; // berkas yang sama bisa dipilih lagi setelah diperbaiki
  };
  const drop = (event: DragEvent) => { event.preventDefault(); setOver(false); void add(event.dataTransfer.files); };
  const save = () => {
    const form = new FormData();
    for (const f of files) form.append('berkas', new File([f.text], f.name, { type: 'text/csv' }));
    form.set('susunan', JSON.stringify(files.map((f) => f.layout)));
    submit(form);
  };
  const ready = files.length > 0 && files.every((f) => isReady(check(f.rows, f.layout)));

  return (
    <div className="import">
      <div className={over ? 'drop over' : 'drop'} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
        <p>{files.length ? 'Masih ada berkas lain?' : 'Seret berkas CSV ke sini, sampai tiga sekaligus'}</p>
        <input ref={input} id="berkas" className="picker" type="file" accept=".csv,.txt,text/csv" multiple onChange={(e) => void add(e.target.files)} />
        <label htmlFor="berkas">{files.length ? 'Tambah berkas' : 'Pilih berkas'}</label>
        {problems.map((p) => <p key={p} className="error">{p}</p>)}
      </div>
      {files.map((f) => (
        <FilePreview key={f.id} file={f} onRemove={() => setFiles(files.filter((o) => o.id !== f.id))}
          onChange={(layout) => setFiles(files.map((o) => (o.id === f.id ? { ...o, layout } : o)))} />
      ))}
      {files.length > 0 && <form action={save}><button className="solid big" disabled={pending || !ready}>{pending ? 'Mencocokkan…' : 'Simpan dan cocokkan'}</button></form>}
      <div aria-live="polite" className="outcome">
        {state.error && <p className="error">{state.error}</p>}
        {state.rows && state.rows.length > 0 && <Lines rows={state.rows} />}
        {state.imported && <ul>{state.imported.map((r, i) => <li key={i}>{NAMES[r.kind]}: {count(r.added)} baris baru{r.added < r.total && `, ${count(r.total - r.added)} sudah ada`}</li>)}</ul>}
        {state.matched && <p><mark>{count(state.matched.sales)} nota dan {count(state.matched.credits)} uang masuk berpasangan.</mark>{state.matched.suggestions > 0 && ` ${count(state.matched.suggestions)} perlu keputusan di halaman Temuan.`}</p>}
      </div>
    </div>
  );
}
