import { randomUUID } from 'node:crypto';
import { SAMPLE_STORE, sampleFiles, sampleLastDate } from '../domain/sample.ts';
import type { Db, Tx } from './db.ts';
import { UserError } from './errors.ts';
import { importFile } from './imports.ts';
import { runMatching } from './matching.ts';

const KEEP = '3 days';
const MAX_PER_HOUR = 120;

/** Semua perubahan di satu ruang kerja antre, jadi dua tab tidak bisa memasangkan baris yang sama. */
export const lockWorkspace = (tx: Tx, id: string) => tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [id]);

export async function createWorkspace(db: Db, now = Date.now()): Promise<string> {
  const id = randomUUID();
  const lastDate = sampleLastDate(now);
  await db.admin(async (tx) => {
    await tx.query(`delete from workspace where created_at < now() - interval '${KEEP}'`);
    const [recent] = await tx.query<{ n: number }>("select count(*) as n from workspace where created_at > now() - interval '1 hour'");
    if (recent!.n >= MAX_PER_HOUR) throw new UserError('Contoh sedang banyak dibuka. Coba lagi beberapa menit lagi.');
    await tx.query('insert into workspace (id, store, category, sample_date) values ($1, $2, $3, $4)', [id, SAMPLE_STORE, 'reguler', lastDate]);
  });
  const { history } = sampleFiles(lastDate);
  try {
    await db.workspace(id, async (tx) => {
      await lockWorkspace(tx, id);
      await importFile(tx, 'penjualan-contoh.csv', history.penjualan);
      await importFile(tx, 'pencairan-contoh.csv', history.pencairan);
      await importFile(tx, 'mutasi-contoh.csv', history.mutasi);
      await runMatching(tx);
    });
  } catch (error) {
    await db.admin((tx) => tx.query('delete from workspace where id = $1', [id]));
    throw error;
  }
  return id;
}
