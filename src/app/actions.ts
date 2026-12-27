'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { RowError } from '../domain/csv.ts';
import { FIELDS, FILE_KINDS, type FileKind, type Layout } from '../domain/layout.ts';
import { CATEGORIES, type Category } from '../domain/mdr.ts';
import { db, type Tx } from '../server/db.ts';
import { UserError } from '../server/errors.ts';
import { reviewFinding } from '../server/findings.ts';
import { importFile, type ImportResult } from '../server/imports.ts';
import { pairCredit, pairSale, runMatching, unpairCredit, unpairSale, type MatchCount } from '../server/matching.ts';
import { getSpace } from '../server/queries.ts';
import { currentSpace, forgetWorkspace, rememberWorkspace, workspaceId } from '../server/session.ts';
import { createWorkspace, deleteWorkspace, lockWorkspace } from '../server/workspace.ts';

export interface ActionState { error?: string; rows?: RowError[]; imported?: ImportResult[]; matched?: MatchCount }

const id = z.coerce.number().int().positive();
const MAX_FILE = 1_000_000;

function toState(error: unknown): ActionState {
  if (error instanceof UserError) return { error: error.message, rows: error.rows };
  if (error instanceof z.ZodError) return { error: 'Isian tidak lengkap. Muat ulang halaman lalu coba lagi.' };
  console.error(error);
  return { error: 'Perubahan gagal disimpan karena gangguan di server. Coba lagi.' };
}

async function change(work: (tx: Tx) => Promise<ActionState | void>): Promise<ActionState> {
  const workspace = await workspaceId();
  if (!workspace) redirect('/');
  try {
    const state = await (await db()).workspace(workspace, async (tx) => {
      await lockWorkspace(tx, workspace);
      if (!(await getSpace(tx))) throw new UserError('Pembukuan ini sudah dihapus. Mulai yang baru dari halaman depan.');
      return work(tx);
    });
    await rememberWorkspace(workspace); // masa simpannya dihitung ulang dari sekarang
    revalidatePath('/', 'layout');
    return state ?? {};
  } catch (error) {
    return toState(error);
  }
}

const newSpace = z.object({
  store: z.string().trim().min(1).max(60),
  category: z.enum(Object.keys(CATEGORIES) as [Category, ...Category[]]),
});

export async function start(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await currentSpace().catch(() => null))) {
    const input = newSpace.safeParse(Object.fromEntries(form));
    if (!input.success) return { error: 'Isi nama usaha, paling banyak 60 huruf.' };
    try { await rememberWorkspace(await createWorkspace(await db(), input.data.store, input.data.category)); } catch (error) { return toState(error); }
  }
  redirect('/impor');
}

export async function removeAction(_: ActionState): Promise<ActionState> {
  const id = await workspaceId();
  if (id) {
    try { await deleteWorkspace(await db(), id); } catch (error) { return toState(error); }
    await forgetWorkspace();
  }
  redirect('/');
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

const index = z.number().int().min(0).max(500);
const layoutInput = z.object({
  kind: z.enum(FILE_KINDS as [FileKind, ...FileKind[]]),
  header: index,
  columns: z.record(z.string(), index),
  keep: z.array(z.string().max(200)).max(50).optional(),
  year: z.number().int().min(2000).max(2100).optional(),
}).refine((l) => Object.keys(l.columns).every((key) => FIELDS[l.kind].some((f) => f.key === key)));

async function importAll(tx: Tx, files: { name: string; text: string; layout: Layout }[]): Promise<ActionState> {
  const imported: ImportResult[] = [];
  for (const file of files) {
    try { imported.push(await importFile(tx, file.name, file.text, file.layout)); } catch (error) {
      if (error instanceof UserError) throw new UserError(`${file.name}: ${error.message}`, error.rows);
      throw error;
    }
  }
  return { imported, matched: await runMatching(tx) };
}

function parseJson(value: unknown): unknown {
  try { return JSON.parse(String(value)); } catch { return null; }
}

export async function importAction(_: ActionState, form: FormData): Promise<ActionState> {
  const files = form.getAll('berkas').filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return { error: 'Pilih minimal satu berkas CSV.' };
  if (files.length > 3) return { error: 'Paling banyak tiga berkas sekaligus.' };
  const large = files.find((f) => f.size > MAX_FILE);
  if (large) return { error: `${large.name} lebih besar dari 1 MB.` };
  const layouts = z.array(layoutInput).length(files.length).safeParse(parseJson(form.get('susunan')));
  if (!layouts.success) return { error: 'Pilihan kolomnya tidak lengkap. Pilih ulang berkasnya.' };
  const texts = await Promise.all(files.map(async (f, i) => ({ name: f.name, text: await f.text(), layout: layouts.data[i] as Layout })));
  return change((tx) => importAll(tx, texts));
}
