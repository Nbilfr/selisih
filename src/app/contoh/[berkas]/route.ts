import { sampleFiles } from '../../../domain/sample.ts';
import { read } from '../../../server/session.ts';

export async function GET(_: Request, { params }: { params: Promise<{ berkas: string }> }) {
  const kind = /^(penjualan|pencairan|mutasi)\.csv$/.exec((await params).berkas)?.[1];
  if (!kind) return new Response('Berkas tidak ditemukan.', { status: 404 });
  const date = await read(async (_tx, space) => space.sampleDate);
  return new Response(sampleFiles(date).latest[kind as 'mutasi'], { headers: {
    'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${kind}-${date}.csv"`, 'cache-control': 'private, no-store',
  } });
}
