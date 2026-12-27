/** Semua tanggal pembukuan memakai WIB (UTC+7, tanpa waktu musim panas). */
const WIB = 7 * 3_600_000;
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** 'YYYY-MM-DD' menurut WIB. */
export const wibDate = (ms: number): string => new Date(ms + WIB).toISOString().slice(0, 10);
/** 'HH.MM' menurut WIB. */
export const wibTime = (ms: number): string => new Date(ms + WIB).toISOString().slice(11, 16).replace(':', '.');
export const fromWib = (date: string, hour = 0, minute = 0, second = 0): number =>
  Date.parse(`${date}T00:00:00Z`) - WIB + hour * HOUR + minute * 60_000 + second * 1000;
export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Tanggal tanpa jam disimpan sebagai detik terakhir hari itu, dan jamnya tidak pernah ditampilkan. */
export const endOfDay = (date: string): number => fromWib(date, 23, 59, 59);
export const isWholeDay = (ms: number): boolean => ms === endOfDay(wibDate(ms));
/** ' pukul 09.14', atau kosong kalau jamnya tidak diketahui. */
export const atTime = (ms: number): string => (isWholeDay(ms) ? '' : ` pukul ${wibTime(ms)}`);
