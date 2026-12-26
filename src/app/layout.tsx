import '@fontsource-variable/familjen-grotesk';
import '@fontsource-variable/hanken-grotesk';
import './style.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: { default: 'Selisih: rekonsiliasi QRIS', template: '%s | Selisih' },
  description: 'Mencocokkan penjualan QRIS, laporan pencairan, dan mutasi bank, lalu menunjukkan uang yang kurang beserta alasannya. Proyek demo dengan data simulasi.',
};
export const viewport: Viewport = { themeColor: '#ffe45c', colorScheme: 'light' };

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="id"><body>{children}</body></html>;
}
