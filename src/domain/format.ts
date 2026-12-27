const whole = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
const short = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });
const long = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const brief = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export const rp = (n: number) => `${n < 0 ? '−' : ''}Rp${whole.format(Math.abs(n))}`;
/** Untuk ruang sempit: Rp1,3 jt, Rp85 rb. */
export const rpShort = (n: number) =>
  Math.abs(n) >= 1e6 ? `Rp${short.format(n / 1e6)} jt` : Math.abs(n) >= 1000 ? `Rp${whole.format(n / 1000)} rb` : `Rp${whole.format(n)}`;
export const dayLong = (date: string) => long.format(new Date(`${date}T00:00:00Z`));
export const dayShort = (date: string) => brief.format(new Date(`${date}T00:00:00Z`));
const dated = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const dayFull = (date: string) => dated.format(new Date(`${date}T00:00:00Z`));
export const count = (n: number) => whole.format(n);
