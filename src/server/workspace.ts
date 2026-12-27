import { randomUUID } from 'node:crypto';
import type { Category } from '../domain/mdr.ts';
import type { Db, Tx } from './db.ts';
import { UserError } from './errors.ts';

/** Dihitung dari terakhir kali ada perubahan. */
export const KEEP_DAYS = 30;
const MAX_PER_HOUR = 120;

/** Semua perubahan di satu ruang kerja antre, jadi dua tab tidak bisa memasangkan baris yang sama. */
export async function lockWorkspace(tx: Tx, id: string) {
  await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [id]);
  await tx.query('update workspace set used_at = now() where id = $1', [id]);
}

export async function createWorkspace(db: Db, store: string, category: Category): Promise<string> {
  const id = randomUUID();
  await db.admin(async (tx) => {
    await tx.query(`delete from workspace where used_at < now() - interval '${KEEP_DAYS} days'`);
    const [recent] = await tx.query<{ n: number }>("select count(*) as n from workspace where created_at > now() - interval '1 hour'");
    if (recent!.n >= MAX_PER_HOUR) throw new UserError('Terlalu banyak pembukuan baru dalam satu jam terakhir. Coba lagi nanti.');
    await tx.query('insert into workspace (id, store, category) values ($1, $2, $3)', [id, store, category]);
  });
  return id;
}

export const deleteWorkspace = (db: Db, id: string) => db.admin((tx) => tx.query('delete from workspace where id = $1', [id]));
