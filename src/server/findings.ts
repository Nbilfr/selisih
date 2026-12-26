import { overcharge, type Category } from '../domain/mdr.ts';
import { DAY, wibDate, wibTime } from '../domain/time.ts';
import type { Tx } from './db.ts';
import { UserError } from './errors.ts';

export const KINDS = {
  potongan: { label: 'Potongan MDR kelebihan', claim: true },
  'belum-cair': { label: 'Sudah dibayar, belum dicairkan', claim: true },
  'kurang-cair': { label: 'Uang masuk kurang dari laporan', claim: true },
  tertahan: { label: 'Batch tidak pernah masuk ke bank', claim: true },
  dobel: { label: 'Transaksi tercatat dua kali', claim: true },
  'nominal-beda': { label: 'Nominal di kasir berbeda', claim: false },
  'tanpa-nota': { label: 'Dibayar tanpa nota', claim: false },
  'tak-dikenal': { label: 'Uang masuk bukan dari QRIS', claim: false },
} as const;
export type FindingKind = keyof typeof KINDS;
export type ReviewStatus = 'ditagih' | 'selesai';

export interface Finding {
  key: string;
  kind: FindingKind;
  date: string;
  /** Rupiah yang dipertaruhkan. Positif berarti toko kurang menerima. */
  amount: number;
  title: string;
  detail: string;
  status: ReviewStatus | null;
  note: string;
}

interface Raw { kind: FindingKind; id: string; at: Date; amount: number; label: string; other: number }

const rp = (n: number) => `Rp${Math.abs(n).toLocaleString('id-ID')}`;

export async function listFindings(tx: Tx): Promise<Finding[]> {
  const [space] = await tx.query<{ category: Category; as_of: Date | null }>(
    'select category, (select max(booked_at) from credit) as as_of from workspace');
  if (!space) return [];
  const asOf = space.as_of ?? new Date(0);
  const raw = await tx.query<Raw>(`
    with pending_sale as (select sale_id, line_ids from suggestion where sale_id is not null),
         pending_line as (select unnest(line_ids) as id from pending_sale),
         pending_batch as (select unnest(batch_ids) as id from suggestion where credit_id is not null)
    select 'belum-cair' as kind, s.invoice as id, s.paid_at as at, s.amount, s.invoice as label, 0::bigint as other
      from sale s where not exists (select from line l where l.sale_id = s.id)
        and s.id not in (select sale_id from pending_sale) and s.paid_at < $1::timestamptz - interval '1 day'
    union all
    select case when t.id is null then 'tanpa-nota' else 'dobel' end, l.line_no, l.paid_at, l.gross, l.ref, 0
      from line l left join lateral (select id from line t where t.ref = l.ref and t.sale_id is not null limit 1) t on true
      where l.sale_id is null and l.id not in (select id from pending_line)
    union all
    select 'nominal-beda', s.invoice, s.paid_at, s.amount, s.invoice, l.gross
      from line l join sale s on s.id = l.sale_id where l.gross <> s.amount
    union all
    select 'tak-dikenal', c.fingerprint, c.booked_at, c.amount, c.description, 0
      from credit c where not exists (select from batch b where b.credit_id = c.id)
        and not exists (select from suggestion g where g.credit_id = c.id)
    union all
    select 'kurang-cair', c.fingerprint, c.booked_at, c.amount, c.description, sum(l.net)::bigint
      from credit c join batch b on b.credit_id = c.id join line l on l.batch_id = b.id
      group by c.id having sum(l.net) <> c.amount
    union all
    select 'tertahan', b.code, max(l.paid_at), sum(l.net)::bigint, b.code, count(*)
      from batch b join line l on l.batch_id = b.id
      where b.credit_id is null and b.id not in (select id from pending_batch)
      group by b.id having max(l.paid_at) < $1::timestamptz - interval '3 days'`, [asOf]);

  const reviews = new Map((await tx.query<{ finding: string; status: ReviewStatus; note: string }>('select finding, status, note from review'))
    .map((r) => [r.finding, r]));
  const finish = (f: Omit<Finding, 'status' | 'note'>): Finding => {
    const review = reviews.get(f.key);
    return { ...f, status: review?.status ?? null, note: review?.note ?? '' };
  };

  const byDay = Map.groupBy(await overcharged(tx, space.category), (l) => wibDate(+l.paidAt));
  const fees = [...byDay].map(([date, lines]) => {
    const amount = lines.reduce((n, l) => n + l.extra, 0);
    return finish({
      key: `potongan:${date}`, kind: 'potongan', date, amount, title: `${lines.length} transaksi dipotong terlalu besar`,
      detail: `Tarif yang berlaku menghasilkan ${rp(lines.reduce((n, l) => n + l.fee - l.extra, 0))}, tetapi penyedia memotong ${rp(lines.reduce((n, l) => n + l.fee, 0))}.`,
    });
  });
  return [...fees, ...raw.map((r) => finish({ key: `${r.kind}:${r.id}`, kind: r.kind, date: wibDate(+r.at), ...describe(r, asOf) }))]
    .sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount);
}

function describe(r: Raw, asOf: Date): Pick<Finding, 'amount' | 'title' | 'detail'> {
  const time = wibTime(+r.at);
  switch (r.kind) {
    case 'belum-cair': return { amount: r.amount, title: `Nota ${r.label}`, detail: `Dibayar pukul ${time}. Sudah ${Math.floor((+asOf - +r.at) / DAY)} hari tidak ada di laporan pencairan.` };
    case 'dobel': return { amount: -r.amount, title: `Referensi ${r.label}`, detail: `Baris ${r.id} mengulang transaksi yang sudah tercatat. Penyedia bisa menarik kembali dananya.` };
    case 'tanpa-nota': return { amount: -r.amount, title: `Referensi ${r.label}`, detail: `Pelanggan membayar ${rp(r.amount)} pukul ${time}, tetapi tidak ada nota di kasir.` };
    case 'nominal-beda': return { amount: r.amount - r.other, title: `Nota ${r.label}`, detail: `Kasir mencatat ${rp(r.amount)}, pelanggan membayar ${rp(r.other)}.` };
    case 'tak-dikenal': return { amount: -r.amount, title: r.label, detail: `Masuk pukul ${time}. Tidak ada batch pencairan yang cocok.` };
    case 'kurang-cair': return { amount: r.other - r.amount, title: r.label, detail: `Laporan menjanjikan ${rp(r.other)}, yang masuk ${rp(r.amount)}.` };
    case 'tertahan': return { amount: r.amount, title: `Batch ${r.label}`, detail: `${r.other} transaksi sudah dilaporkan cair, tetapi uangnya tidak ada di mutasi.` };
    case 'potongan': throw new Error('Temuan potongan dihitung terpisah.');
  }
}

export interface FeeLine { lineNo: string; ref: string; paidAt: Date; gross: number; fee: number; extra: number }

/** Baris yang MDR-nya melebihi tarif resmi pada tanggal transaksinya. */
export async function overcharged(tx: Tx, category: Category, date?: string): Promise<FeeLine[]> {
  const lines = await tx.query<Omit<FeeLine, 'extra'>>(`
    select line_no as "lineNo", ref, paid_at as "paidAt", gross, fee from line where fee > 0
      and ($1::date is null or (paid_at at time zone 'Asia/Jakarta')::date = $1::date) order by paid_at`, [date ?? null]);
  return lines.map((l) => ({ ...l, extra: overcharge(category, l.gross, l.fee, +l.paidAt) })).filter((l) => l.extra > 0);
}

export async function reviewFinding(tx: Tx, key: string, status: ReviewStatus | null, note: string) {
  if (!(await listFindings(tx)).some((f) => f.key === key)) throw new UserError('Temuan ini sudah tidak ada. Muat ulang halaman.');
  if (!status) return void await tx.query('delete from review where finding = $1', [key]);
  await tx.query(`
    insert into review (finding, status, note) values ($1, $2, $3)
    on conflict (workspace_id, finding) do update set status = excluded.status, note = excluded.note, updated_at = now()`, [key, status, note]);
}
