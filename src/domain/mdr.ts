import { wibDate } from './time.ts';

export const CATEGORIES = {
  mikro: 'Usaha mikro',
  reguler: 'Usaha kecil, menengah, besar',
  pendidikan: 'Pendidikan',
  spbu: 'SPBU',
} as const;
export type Category = keyof typeof CATEGORIES;

interface Tariff { from: string; freeUpTo: number; basisPoints: number }

/**
 * Tarif MDR QRIS, dari yang terbaru. Sejak 1 Oktober 2026 transaksi sampai Rp100.000 bebas MDR
 * untuk semua kategori (Siaran Pers BI No. 28/159/DKom, 17 Agustus 2026).
 */
const TARIFFS: Record<Category, Tariff[]> = {
  mikro: [{ from: '0000-00-00', freeUpTo: 500_000, basisPoints: 30 }],
  reguler: [{ from: '2026-10-01', freeUpTo: 100_000, basisPoints: 70 }, { from: '0000-00-00', freeUpTo: 0, basisPoints: 70 }],
  pendidikan: [{ from: '2026-10-01', freeUpTo: 100_000, basisPoints: 60 }, { from: '0000-00-00', freeUpTo: 0, basisPoints: 60 }],
  spbu: [{ from: '2026-10-01', freeUpTo: 100_000, basisPoints: 40 }, { from: '0000-00-00', freeUpTo: 0, basisPoints: 40 }],
};

/** MDR yang seharusnya dipotong. Di atas ambang, tarif berlaku atas seluruh nilai transaksi, bukan selisihnya. */
export function expectedFee(category: Category, gross: number, paidAt: number): number {
  const date = wibDate(paidAt);
  const tariff = TARIFFS[category].find((t) => date >= t.from)!;
  return gross <= tariff.freeUpTo ? 0 : Math.round((gross * tariff.basisPoints) / 10_000);
}

/** Pembulatan tiap penyedia bisa berbeda, jadi beda Rp1 tidak dianggap kelebihan potong. */
export function overcharge(category: Category, gross: number, fee: number, paidAt: number): number {
  const extra = fee - expectedFee(category, gross, paidAt);
  return extra > 1 ? extra : 0;
}
