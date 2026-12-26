'use client';
import { useActionState } from 'react';
import { start } from './actions.ts';

export function StartButton({ label }: { label: string }) {
  const [state, submit, pending] = useActionState(start, {});
  return (
    <form action={submit}>
      <button className="solid big" disabled={pending}>{pending ? 'Menyiapkan 27 hari transaksi…' : label}</button>
      {state.error && <p role="alert" className="error">{state.error}</p>}
    </form>
  );
}
