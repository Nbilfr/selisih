import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { db, type Tx } from './db.ts';
import { getSpace, type Space } from './queries.ts';
import { KEEP_DAYS } from './workspace.ts';

const COOKIE = 'ruang';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Kode ruang kerja acak 122 bit di cookie. Siapa pun yang tidak memegangnya tidak bisa membuka datanya. */
export async function workspaceId(): Promise<string | null> {
  const id = (await cookies()).get(COOKIE)?.value;
  return id && UUID.test(id) ? id : null;
}

export async function rememberWorkspace(id: string) {
  (await cookies()).set(COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: KEEP_DAYS * 86_400 });
}

export async function currentSpace(): Promise<Space | null> {
  const id = await workspaceId();
  return id ? (await db()).workspace(id, getSpace) : null;
}

export const forgetWorkspace = async () => { (await cookies()).delete(COOKIE); };

/** Membaca data ruang kerja pengunjung. Yang belum punya, atau yang sudah kedaluwarsa, kembali ke halaman depan. */
export async function read<T>(work: (tx: Tx, space: Space) => Promise<T>): Promise<T> {
  const id = await workspaceId();
  if (!id) redirect('/');
  const result = await (await db()).workspace(id, async (tx) => {
    const space = await getSpace(tx);
    return space && { value: await work(tx, space) };
  });
  if (!result) redirect('/');
  return result.value;
}
