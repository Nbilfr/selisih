import { DAY, fromWib, isWholeDay, wibDate } from './time.ts';

export interface SaleItem { id: number; ref: string | null; amount: number; paidAt: number }
export interface LineItem { id: number; ref: string; gross: number; paidAt: number }
export interface BatchItem { id: number; net: number; closesAt: number }
export interface CreditItem { id: number; amount: number; bookedAt: number }

export type SaleMethod = 'ref' | 'nominal';
export interface SaleResult {
  matches: { saleId: number; lineId: number; method: SaleMethod }[];
  /** Pasangan yang masuk akal tetapi tidak pasti. Orang yang memutuskan. */
  suggestions: { saleId: number; lineIds: number[] }[];
}

/** Jam di kasir dan di penyedia QRIS jarang persis sama. */
const CLOCK_SKEW = 10 * 60_000;
const MAX_CHOICES = 6;

/** Kalau salah satunya hanya punya tanggal, yang bisa dibandingkan hanya harinya. */
const vague = (sale: SaleItem, line: LineItem) => isWholeDay(sale.paidAt) || isWholeDay(line.paidAt);
const isNear = (sale: SaleItem, line: LineItem) =>
  vague(sale, line) ? wibDate(sale.paidAt) === wibDate(line.paidAt) : Math.abs(line.paidAt - sale.paidAt) <= CLOCK_SKEW;

/**
 * Tahap 1: penjualan ke baris laporan pencairan.
 * Referensi yang sama langsung berpasangan. Penjualan tanpa referensi dicocokkan lewat nominal dan waktu,
 * dan hanya otomatis kalau keduanya sama-sama tidak punya calon lain.
 */
export function matchSales(sales: SaleItem[], lines: LineItem[]): SaleResult {
  const matches: SaleResult['matches'] = [];
  const byRef = new Map<string, LineItem[]>();
  for (const line of [...lines].sort((a, b) => a.paidAt - b.paidAt || a.id - b.id)) {
    const same = byRef.get(line.ref);
    if (same) same.push(line); else byRef.set(line.ref, [line]);
  }

  const taken = new Set<number>();
  const open: SaleItem[] = [];
  for (const sale of sales) {
    const line = sale.ref ? byRef.get(sale.ref)?.find((l) => !taken.has(l.id)) : undefined;
    if (!line) { open.push(sale); continue; }
    // Baris lain dengan referensi yang sama adalah catatan dobel, bukan calon untuk penjualan lain.
    for (const twin of byRef.get(line.ref)!) taken.add(twin.id);
    matches.push({ saleId: sale.id, lineId: line.id, method: 'ref' });
  }

  const byAmount = Map.groupBy(lines.filter((l) => !taken.has(l.id)), (l) => l.gross);
  const candidates = new Map<number, LineItem[]>();
  const wanted = new Map<number, number>();
  for (const sale of open) {
    const near = (byAmount.get(sale.amount) ?? [])
      .filter((l) => isNear(sale, l))
      .sort((a, b) => Math.abs(a.paidAt - sale.paidAt) - Math.abs(b.paidAt - sale.paidAt));
    if (!near.length) continue;
    candidates.set(sale.id, near);
    for (const l of near) wanted.set(l.id, (wanted.get(l.id) ?? 0) + 1);
  }

  const suggestions: SaleResult['suggestions'] = [];
  for (const sale of open) {
    const near = candidates.get(sale.id);
    if (!near) continue;
    const only = near.length === 1 && wanted.get(near[0]!.id) === 1;
    // Referensi yang tertulis tetapi berbeda berarti ada yang salah ketik. Jangan diputuskan sendiri.
    if (only && !sale.ref && !vague(sale, near[0]!)) matches.push({ saleId: sale.id, lineId: near[0]!.id, method: 'nominal' });
    else suggestions.push({ saleId: sale.id, lineIds: near.slice(0, MAX_CHOICES).map((l) => l.id) });
  }
  return { matches, suggestions };
}

export interface CreditResult {
  matches: { creditId: number; batchIds: number[] }[];
  suggestions: { creditId: number; batchIds: number[]; difference: number }[];
}

const PAYOUT_WINDOW = 3 * DAY;
const MAX_RUN = 8;
const NEAR = 0.03;

/**
 * Tahap 2: batch pencairan ke uang masuk di mutasi bank.
 * Satu uang masuk bisa berisi beberapa batch (misalnya akhir pekan digabung hari Senin). Yang dicoba hanya
 * batch berurutan: mencoba semua kombinasi cepat menemukan jumlah yang kebetulan sama.
 */
export function matchCredits(batches: BatchItem[], credits: CreditItem[]): CreditResult {
  const result: CreditResult = { matches: [], suggestions: [] };
  // Transaksi yang hanya bertanggal bisa saja cair di hari yang sama.
  const starts = batches.map((b) => (isWholeDay(b.closesAt) ? { ...b, closesAt: fromWib(wibDate(b.closesAt)) } : b));
  let free = starts.sort((a, b) => a.closesAt - b.closesAt || a.id - b.id);
  const eligible = (credit: CreditItem) =>
    free.filter((b) => b.closesAt <= credit.bookedAt && credit.bookedAt - b.closesAt <= PAYOUT_WINDOW);
  const claim = (creditId: number, run: BatchItem[]) => {
    result.matches.push({ creditId, batchIds: run.map((b) => b.id) });
    free = free.filter((b) => !run.includes(b));
  };

  let rest = [...credits].sort((a, b) => a.bookedAt - b.bookedAt || a.id - b.id);
  const ambiguous = new Set<number>();
  for (let length = 1; length <= MAX_RUN; length++) {
    rest = rest.filter((credit) => {
      if (ambiguous.has(credit.id)) return true;
      const runs = runsWithSum(eligible(credit), length, credit.amount);
      if (runs.length === 1) { claim(credit.id, runs[0]!); return false; }
      if (runs.length > 1) {
        ambiguous.add(credit.id);
        result.suggestions.push({ creditId: credit.id, batchIds: runs[0]!.map((b) => b.id), difference: 0 });
      }
      return true;
    });
  }

  for (const credit of rest) {
    if (ambiguous.has(credit.id)) continue;
    const closest = eligible(credit)
      .map((b) => ({ b, difference: credit.amount - b.net }))
      .filter((c) => Math.abs(c.difference) <= c.b.net * NEAR)
      .sort((a, b) => Math.abs(a.difference) - Math.abs(b.difference))[0];
    if (closest) result.suggestions.push({ creditId: credit.id, batchIds: [closest.b.id], difference: closest.difference });
  }
  return result;
}

function runsWithSum(batches: BatchItem[], length: number, target: number): BatchItem[][] {
  const found: BatchItem[][] = [];
  let sum = 0;
  for (let i = 0; i < batches.length; i++) {
    sum += batches[i]!.net;
    if (i >= length) sum -= batches[i - length]!.net;
    if (i >= length - 1 && sum === target) found.push(batches.slice(i - length + 1, i + 1));
  }
  return found;
}
