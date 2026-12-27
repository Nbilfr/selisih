/** Dipanggil Next.js sekali saat server menyala. Rentang permintaannya dibuat Next.js sendiri. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') (await import('./server/watch.ts')).telemetry();
}
