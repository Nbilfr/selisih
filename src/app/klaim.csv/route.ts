import { toCsv } from '../../domain/csv.ts';
import { isWholeDay, wibDate, wibTime } from '../../domain/time.ts';
import { KINDS, listFindings, overcharged } from '../../server/findings.ts';
import { read } from '../../server/session.ts';

/** Daftar yang bisa langsung dikirim ke penyedia QRIS: tiap potongan kelebihan ditulis per transaksi. */
export async function GET() {
  const rows = await read(async (tx, space) => {
    const open = (await listFindings(tx)).filter((f) => KINDS[f.kind].claim && f.status !== 'selesai');
    const feeDays = new Set(open.filter((f) => f.kind === 'potongan').map((f) => f.date));
    const fees = (await overcharged(tx, space.category)).filter((l) => feeDays.has(wibDate(+l.paidAt)));
    return [
      ...fees.map((l) => [KINDS.potongan.label, wibDate(+l.paidAt), isWholeDay(+l.paidAt) ? '' : wibTime(+l.paidAt), l.ref, l.gross, l.fee, l.fee - l.extra, l.extra]),
      ...open.filter((f) => f.kind !== 'potongan').map((f) => [KINDS[f.kind].label, f.date, '', f.title, '', '', '', f.amount]),
    ];
  });
  return new Response('\uFEFF' + toCsv(['masalah', 'tanggal', 'jam', 'referensi', 'nilai_transaksi', 'mdr_dipotong', 'mdr_seharusnya', 'selisih'], rows), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="klaim-qris.csv"', 'cache-control': 'private, no-store' },
  });
}
