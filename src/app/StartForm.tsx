'use client';
import { useActionState } from 'react';
import { CATEGORIES } from '../domain/mdr.ts';
import { start } from './actions.ts';

export function StartForm() {
  const [state, submit, pending] = useActionState(start, {});
  return (
    <form action={submit} className="start">
      <label>Nama usaha<input name="store" required maxLength={60} autoComplete="organization" /></label>
      <label>Kategori MDR<select name="category" defaultValue="reguler">{Object.entries(CATEGORIES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
      <button className="solid big" disabled={pending}>{pending ? 'Menyiapkan…' : 'Mulai pembukuan'}</button>
      {state.error && <p role="alert" className="error">{state.error}</p>}
    </form>
  );
}
