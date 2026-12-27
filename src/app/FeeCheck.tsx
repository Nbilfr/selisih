'use client';
import { useState } from 'react';
import { parseMoney } from '../domain/csv.ts';
import { dayFull, rp } from '../domain/format.ts';
import { CATEGORIES, expectedFee, overcharge, type Category } from '../domain/mdr.ts';
import { fromWib } from '../domain/time.ts';

/** Satu pembayaran dari kasir sampai bank, dihitung dengan kode yang sama dengan pencocokan berkas. */
export function FeeCheck({ today }: { today: string }) {
  const [amount, setAmount] = useState('185.000');
  const [fee, setFee] = useState('');
  const [category, setCategory] = useState<Category>('reguler');
  const [date, setDate] = useState(today);
  const gross = parseMoney(amount)?.value ?? 0;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(date) ? fromWib(date, 12) : fromWib(today, 12);
  const fair = expectedFee(category, gross, at);
  const charged = fee.trim() ? parseMoney(fee)?.value ?? null : fair;
  const extra = charged === null ? 0 : overcharge(category, gross, charged, at);
  const valid = gross > 0 && charged !== null && charged <= gross;

  return (
    <div className="check">
      <h2>Periksa satu pembayaran</h2>
      <ol>
        <li>
          <label>Pelanggan membayar<input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <div className="pair">
            <label>Tanggal<input type="date" value={date} min="2020-01-01" onChange={(e) => setDate(e.target.value)} /></label>
            <label>Kategori<select value={category} onChange={(e) => setCategory(e.target.value as Category)}>{Object.entries(CATEGORIES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
          </div>
        </li>
        <li className={extra ? 'lost' : undefined}>
          <label>Penyedia memotong<input inputMode="numeric" value={fee} placeholder={`${rp(fair)} menurut tarif`} onChange={(e) => setFee(e.target.value)} /></label>
          <p aria-live="polite">{!valid ? 'Isi nominalnya dengan angka, misalnya 185.000.'
            : extra ? <strong className="warn">Kelebihan {rp(extra)}. Tarif {dayFull(date || today)} hanya {rp(fair)}.</strong>
              : fair ? `Tarifnya ${rp(fair)}.` : 'Transaksi ini bebas MDR.'}</p>
        </li>
        <li><span>Yang harus masuk ke bank</span><b className="figure"><mark>{valid ? rp(gross - fair) : 'Rp0'}</mark></b></li>
      </ol>
      <p className="quiet">Di rekening, jumlah ini tergabung dengan puluhan pembayaran lain. Karena itu Selisih mencocokkannya per transaksi.</p>
    </div>
  );
}
