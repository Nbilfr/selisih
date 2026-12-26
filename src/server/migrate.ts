import pg from 'pg';
import { readSchema } from './db.ts';

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL belum diisi.');
const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15_000 });
await client.connect();
try {
  await client.query('begin');
  await client.query('select pg_advisory_xact_lock(727401)');
  await client.query(await readSchema());
  await client.query('commit');
  console.log('Skema siap.');
} finally {
  await client.end();
}
