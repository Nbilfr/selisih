'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { RowError } from '../domain/csv.ts';
import { sampleFiles } from '../domain/sample.ts';
import { db, type Tx } from '../server/db.ts';
import { UserError } from '../server/errors.ts';
import { reviewFinding } from '../server/findings.ts';
import { importFile, type ImportResult } from '../server/imports.ts';
import { pairCredit, pairSale, runMatching, unpairCredit, unpairSale, type MatchCount } from '../server/matching.ts';
import { getSpace, type Space } from '../server/queries.ts';
import { currentSpace, rememberWorkspace, workspaceId } from '../server/session.ts';
import { createWorkspace, lockWorkspace } from '../server/workspace.ts';

export interface ActionState { error?: string; rows?: RowError[]; imported?: ImportResult[]; matched?: MatchCount }

const id = z.coerce.number().int().positive();
const MAX_FILE = 1_000_000;

function toState(error: unknown): ActionState {
  if (error instanceof UserError) return { error: error.message, rows: error.rows };
  if (error instanceof z.ZodError) return { error: 'Isian tidak lengkap. Muat ulang halaman lalu coba lagi.' };
  console.error(error);
  return { error: 'Perubahan gagal disimpan karena gangguan di server. Coba lagi.' };
}

async function change(work: (tx: Tx, space: Space) => Promise<ActionState | void>): Promise<ActionState> {
  const workspace = await workspaceId();
  if (!workspace) redirect('/');
  try {
    const state = await (await db()).workspace(workspace, async (tx) => {
      await lockWorkspace(tx, workspace);
      const space = await getSpace(tx);
      if (!space) throw new UserError('Contoh ini sudah kedaluwarsa. Buka contoh baru dari halaman depan.');
      return work(tx, space);
    });
    revalidatePath('/', 'layout');
    return state ?? {};
  } catch (error) {
    return toState(error);
  }
}

export async function start(_: ActionState): Promise<ActionState> {
  if (!(await currentSpace().catch(() => null))) {
    try { await rememberWorkspace(await createWorkspace(await db())); } catch (error) { return toState(error); }
  }
  redirect('/harian');
}

export const pairSaleAction = async (_: ActionState, form: FormData) =>
  change((tx) => pairSale(tx, id.parse(form.get('sale')), id.parse(form.get('line'))));
export const unpairSaleAction = async (_: ActionState, form: FormData) =>
  change((tx) => unpairSale(tx, id.parse(form.get('sale'))));
export const pairCreditAction = async (_: ActionState, form: FormData) =>
  change((tx) => pairCredit(tx, id.parse(form.get('credit')), z.array(id).min(1).max(20).parse(form.getAll('batch'))));
export const unpairCreditAction = async (_: ActionState, form: FormData) =>
  change((tx) => unpairCredit(tx, id.parse(form.get('credit'))));

export const reviewAction = async (_: ActionState, form: FormData) => change((tx) => {
  const status = z.enum(['ditagih', 'selesai', 'buka']).parse(form.get('status'));
  return reviewFinding(tx, z.string().min(1).max(200).parse(form.get('finding')), status === 'buka' ? null : status, z.string().trim().max(200).parse(form.get('note') ?? ''));
});

async function importAll(tx: Tx, files: { name: string; text: string }[]): Promise<ActionState> {
  const imported: ImportResult[] = [];
  for (const file of files) {
    try { imported.push(await importFile(tx, file.name, file.text)); } catch (error) {
      if (error instanceof UserError) throw new UserError(`${file.name}: ${error.message}`, error.rows);
      throw error;
    }
  }
  return { imported, matched: await runMatching(tx) };
}

export async function importAction(_: ActionState, form: FormData): Promise<ActionState> {
  const files = form.getAll('berkas').filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return { error: 'Pilih minimal satu berkas CSV.' };
  if (files.length > 3) return { error: 'Paling banyak tiga berkas sekaligus.' };
  const large = files.find((f) => f.size > MAX_FILE);
  if (large) return { error: `${large.name} lebih besar dari 1 MB.` };
  const texts = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
  return change((tx) => importAll(tx, texts));
}

export async function importLatestAction(_: ActionState): Promise<ActionState> {
  return change((tx, space) => importAll(tx, Object.entries(sampleFiles(space.sampleDate).latest)
    .map(([kind, text]) => ({ name: `${kind}-${space.sampleDate}.csv`, text }))));
}
