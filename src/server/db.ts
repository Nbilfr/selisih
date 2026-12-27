import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { telemetry } from './watch.ts';

export interface Tx { query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]> }
export interface Db {
  /** Transaksi dengan hak pemilik database. Hanya untuk membuat dan menghapus ruang kerja. */
  admin<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  /** Transaksi untuk satu ruang kerja, dibatasi row-level security. */
  workspace<T>(id: string, work: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const INT8 = 20;
export const readSchema = () => readFile(join(process.cwd(), 'src/server/schema.sql'), 'utf8');

function toDb(run: Db['admin'], close: Db['close']): Db {
  const transaction: Db['admin'] = (work) => run((tx) => work({ query: (sql, params) => telemetry().query(sql, () => tx.query(sql, params)) }));
  return {
    admin: transaction,
    workspace: (id, work) => transaction(async (tx) => {
      // SET LOCAL ikut hilang saat transaksi selesai, jadi aman untuk koneksi yang dipakai bergantian.
      await tx.query("select set_config('app.workspace', $1, true), set_config('role', 'selisih_app', true)", [id]);
      return work(tx);
    }),
    close,
  };
}

export async function openServer(url: string, max = 5): Promise<Db> {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({
    connectionString: url, max, idleTimeoutMillis: 5000, connectionTimeoutMillis: 10_000,
    types: { getTypeParser: ((oid: number, format?: 'text') => (oid === INT8 ? Number : pg.types.getTypeParser(oid, format))) as never },
  });
  pool.on('error', (error) => console.error('Koneksi database terputus', error.message));
  return toDb(async (work) => {
    const client = await pool.connect();
    let failed: Error | undefined;
    try {
      await client.query('begin');
      const result = await work({ query: async (sql, params) => (await client.query(sql, params)).rows });
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback').catch((e: Error) => { failed = e; });
      throw error;
    } finally {
      client.release(failed);
    }
  }, () => pool.end());
}

/** PostgreSQL di dalam proses, untuk pengembangan dan tes. */
export async function openEmbedded(directory?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = await PGlite.create({ ...(directory && { dataDir: directory }), parsers: { [INT8]: Number } });
  await lite.exec(await readSchema());
  return toDb(
    (work) => lite.transaction((t) => work({ query: async <T,>(sql: string, params?: unknown[]) => (await t.query<T>(sql, params)).rows })),
    () => lite.close(),
  );
}

const shared = globalThis as { selisihDb?: Promise<Db> };
export function db(): Promise<Db> {
  shared.selisihDb ??= process.env.DATABASE_URL ? openServer(process.env.DATABASE_URL) : openEmbedded('.data');
  // Kegagalan membuka koneksi tidak disimpan, supaya permintaan berikutnya mencoba lagi.
  shared.selisihDb.catch(() => { delete shared.selisihDb; });
  return shared.selisihDb;
}
