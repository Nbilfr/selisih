import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { listFindings } from '../../server/findings.ts';
import { listSuggestions } from '../../server/queries.ts';
import { read } from '../../server/session.ts';
import { Tabs } from './Tabs.tsx';

export const metadata: Metadata = { robots: { index: false } };

export default async function WorkLayout({ children }: { children: ReactNode }) {
  const { store, open } = await read(async (tx, space) => ({
    store: space.store,
    open: (await listFindings(tx)).filter((f) => !f.status).length + (await listSuggestions(tx)).length,
  }));
  return (
    <>
      <header className="top"><a href="/" className="brand">Selisih</a><span>{store}</span><Tabs open={open} /></header>
      {children}
    </>
  );
}
