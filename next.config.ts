import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['pg', '@electric-sql/pglite'],
  poweredByHeader: false,
  turbopack: { root: import.meta.dirname },
  experimental: { serverActions: { bodySizeLimit: '3mb' } },
  headers: async () => [{
    source: '/(.*)',
    headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'same-origin' },
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ],
  }],
};
export default config;
