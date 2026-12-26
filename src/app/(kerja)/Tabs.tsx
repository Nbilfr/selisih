'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [['/harian', 'Harian'], ['/temuan', 'Temuan'], ['/jurnal', 'Buku besar'], ['/impor', 'Impor']] as const;

export function Tabs({ open }: { open: number }) {
  const path = usePathname();
  return (
    <nav aria-label="Halaman">
      {TABS.map(([href, label]) => (
        <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}>
          {label}{href === '/temuan' && open > 0 && <b aria-label={`${open} belum diurus`}>{open}</b>}
        </Link>
      ))}
    </nav>
  );
}
