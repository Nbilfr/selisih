'use client';
import { useActionState, type ReactNode } from 'react';
import type { ActionState } from './actions.ts';

type Action = (state: ActionState, form: FormData) => Promise<ActionState>;

/** Form untuk satu perubahan. Tombol dikunci selama berjalan, dan pesan gagal muncul di dekat tombolnya. */
export function ActionForm({ action, fields, className, children }: {
  action: Action; fields?: Record<string, string | number | number[]>; className?: string; children: ReactNode;
}) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit} className={className} aria-busy={pending}>
      {Object.entries(fields ?? {}).flatMap(([name, value]) => [value].flat().map((v) => <input key={`${name}${v}`} type="hidden" name={name} value={v} />))}
      <fieldset disabled={pending}>{children}</fieldset>
      {state.error && <p role="alert" className="error">{state.error}</p>}
    </form>
  );
}
