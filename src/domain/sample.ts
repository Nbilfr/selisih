import { toCsv, COLUMNS } from './csv.ts';
import { expectedFee } from './mdr.ts';
import { addDays, DAY, fromWib, HOUR, wibDate, wibTime } from './time.ts';

export const SAMPLE_STORE = 'Toko Sepeda Roda Kota';
export const SAMPLE_DAYS = 28;

export interface SampleFiles { penjualan: string; pencairan: string; mutasi: string }

/** Mulberry32: acak yang selalu sama untuk benih yang sama, supaya contoh dan tes bisa diulang. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const PRICES = [
  15_000, 18_000, 25_000, 35_000, 45_000, 48_000, 60_000, 75_000, 85_000, 95_000, 100_000, 110_000, 125_000,
  145_000, 165_000, 185_000, 210_000, 275_000, 320_000, 385_000, 450_000, 620_000, 875_000, 1_250_000,
];
/** Batas jam tiap batch pencairan. Toko buka 09.00 sampai 21.00. */
const CUTOFFS = [11 + 40 / 60, 14, 19, 27];

interface Tx { invoice: string; amount: number; paidAt: number; ref: string }
interface Line { no: string; ref: string; paidAt: number; gross: number; fee: number; batch: string }

/**
 * Membuat berkas penjualan, pencairan, dan mutasi yang saling cocok, lalu menanam kejanggalan yang biasa terjadi.
 * `history` berisi 27 hari pertama; `latest` berisi hari terakhir untuk dicoba diimpor sendiri.
 */
export function sampleFiles(lastDate: string, seed = 20261208): { history: SampleFiles; latest: SampleFiles } {
  const rnd = random(seed);
  const dates = Array.from({ length: SAMPLE_DAYS }, (_, i) => addDays(lastDate, i - SAMPLE_DAYS + 1));
  const sales: { date: string; row: (string | number)[]; at: number }[] = [];
  const lines: (Line & { date: string })[] = [];
  const credits: { at: number; description: string; amount: number; date: string }[] = [];
  let held: number[] = [];

  dates.forEach((date, day) => {
    const compact = date.slice(2).replaceAll('-', '');
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const count = (weekday === 0 || weekday === 6 ? 24 : 14) + Math.floor(rnd() * 8);
    const day0: Tx[] = Array.from({ length: count }, () => fromWib(date, 9) + Math.floor(rnd() * 12 * HOUR))
      .sort((a, b) => a - b)
      .map((paidAt, i) => ({
        invoice: `RK-${compact}-${String(i + 1).padStart(3, '0')}`,
        amount: PRICES[Math.floor(rnd() ** 1.35 * PRICES.length)]!,
        paidAt: Math.floor(paidAt / 1000) * 1000,
        ref: String(Math.floor(rnd() * 9e11) + 1e11),
      }));
    // Dua pelanggan membeli barang yang sama berselang dua menit, dan kasir lupa menulis referensinya.
    if (day === 23) Object.assign(day0[6]!, { amount: 85_000, paidAt: day0[5]!.paidAt + 120_000 }), day0[5]!.amount = 85_000;

    day0.forEach((tx, i) => {
      const noRef = (day === 4 && i === 2) || (day === 12 && i === 7) || (day === 19 && i === 4) || (day === 23 && (i === 5 || i === 6)) || (day === 27 && i === 3);
      const typo = day === 9 && i === 5;
      const ref = noRef ? '' : tx.ref;
      sales.push({ date, at: tx.paidAt, row: [tx.invoice, stamp(tx.paidAt), typo ? tx.amount + 90_000 : tx.amount, ref] });

      const neverSettled = (day === 14 && i === 8) || (day === 22 && i === 3) || (day === 27 && i === 5);
      if (neverSettled) return;
      const hour = (tx.paidAt - fromWib(date)) / HOUR;
      const batch = `${compact}-${CUTOFFS.findIndex((c) => hour < c) + 1}`;
      // Tiga hari penyedia masih memakai tarif sebelum 1 Oktober 2026: 0,7% untuk semua nominal.
      const oldTariff = day >= 20 && day <= 22;
      const fee = oldTariff ? Math.round(tx.amount * 0.007) : expectedFee('reguler', tx.amount, tx.paidAt);
      const settledAt = tx.paidAt + 1000 * (3 + Math.floor(rnd() * 40));
      const line = { date, no: '', ref: tx.ref, paidAt: settledAt, gross: tx.amount, fee, batch };
      lines.push(line);
      if (day === 17 && i === 6) lines.push({ ...line });
    });
    // Pembeli membayar lewat QRIS, tetapi kasir tidak membuat nota.
    if (day === 25) lines.push({ date, no: '', ref: '731904428816', paidAt: fromWib(date, 16, 12, 40), gross: 145_000, fee: 1015, batch: `${compact}-3` });

    CUTOFFS.forEach((cutoff, i) => {
      const net = lines.filter((l) => l.batch === `${compact}-${i + 1}`).reduce((n, l) => n + l.gross - l.fee, 0);
      if (net) held.push(net);
      if (weekday === 0 || !held.length) return; // Hari Minggu ditahan, lalu digabung dengan batch pertama hari Senin.
      let amount = held.reduce((n, v) => n + v, 0);
      held = [];
      if (day === 16 && i === 1) amount -= 25_000;
      const at = fromWib(date) + (cutoff + 0.25 + rnd() * 0.6) * HOUR;
      credits.push({ date: wibDate(at), at: Math.floor(at / 1000) * 1000, amount, description: `KR OTOMATIS QRIS MID 885001742 ${wibDate(at).slice(8)}/${wibDate(at).slice(5, 7)}` });
    });
    if (day === 11) credits.push({ date, at: fromWib(date, 15, 27, 9), amount: 350_000, description: 'TRSF E-BANKING CR DEWI ANGGRAINI' });
  });

  const byDate = new Map<string, number>();
  for (const line of lines.sort((a, b) => a.paidAt - b.paidAt)) {
    const n = (byDate.get(line.date) ?? 0) + 1;
    byDate.set(line.date, n);
    line.no = `${line.date.replaceAll('-', '')}${String(n).padStart(4, '0')}`;
  }
  const pick = (keep: (date: string) => boolean): SampleFiles => ({
    penjualan: toCsv(COLUMNS.penjualan, sales.filter((s) => keep(s.date)).map((s) => s.row)),
    pencairan: toCsv(COLUMNS.pencairan, lines.filter((l) => keep(l.date)).map((l) => [l.no, l.ref, stamp(l.paidAt), l.gross, l.fee, l.gross - l.fee, l.batch])),
    mutasi: toCsv(COLUMNS.mutasi, credits.filter((c) => keep(c.date)).sort((a, b) => a.at - b.at).map((c) => [stamp(c.at), c.description, c.amount])),
  });
  return { history: pick((d) => d < lastDate), latest: pick((d) => d >= lastDate) };
}

const stamp = (ms: number) => `${wibDate(ms)} ${wibTime(ms).replace('.', ':')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
/** Hari penuh terakhir menurut WIB. */
export const sampleLastDate = (now: number) => wibDate(now - DAY);
