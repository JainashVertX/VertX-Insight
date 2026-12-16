import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { JobProgress, JobStep } from '@/lib/types';

// Voortgang van lange taken (uitschrijven, modelleren). De browser geeft een jobId mee met het verzoek en vraagt
// zolang het loopt elke seconde /api/progress/<jobId> op. Diep in de code (AI-aanroepen, transcriptie) kan de
// voortgang worden bijgewerkt zonder dat de jobId overal doorgegeven hoeft te worden (AsyncLocalStorage).

// Op globalThis: Next.js bundelt elke route apart, en de voortgangsroute moet dezelfde lijst zien als de taakroute.
const g = globalThis as unknown as { __vxiJobs?: Map<string, JobProgress & { ownerId: string }>; __vxiJobCtx?: AsyncLocalStorage<string>; __vxiExpected?: Map<string, number> };
const jobs = (g.__vxiJobs ??= new Map());
const ctx = (g.__vxiJobCtx ??= new AsyncLocalStorage<string>());
const KEEP_MS = 60 * 60_000;

function cleanup() {
  const now = Date.now();
  for (const [id, j] of jobs) if (now - j.updatedAt > KEEP_MS) jobs.delete(id);
}

/** Start een taak met vaste stappen en voert `fn` uit binnen die taak. Zonder (geldige) jobId gewoon `fn`. */
export async function withJob<T>(jobId: unknown, ownerId: string, steps: Omit<JobStep, 'state'>[], fn: () => Promise<T>): Promise<T> {
  if (typeof jobId !== 'string' || !/^[\w-]{8,64}$/.test(jobId)) return fn();
  cleanup();
  const now = Date.now();
  jobs.set(jobId, { ownerId, steps: steps.map((s) => ({ ...s, state: 'pending' })), startedAt: now, updatedAt: now, finished: false });
  try {
    const result = await ctx.run(jobId, fn).finally(() => expected.delete(jobId));
    update(jobId, (j) => {
      for (const s of j.steps) if (s.state !== 'skipped') s.state = 'done';
      j.finished = true;
      j.fraction = 1;
    });
    return result;
  } catch (e) {
    update(jobId, (j) => {
      j.finished = true;
      j.error = (e as Error).message;
    });
    throw e;
  }
}

function update(jobId: string | undefined, fn: (j: JobProgress) => void) {
  const j = jobId ? jobs.get(jobId) : undefined;
  if (!j) return;
  fn(j);
  j.updatedAt = Date.now();
}

const expected = (g.__vxiExpected ??= new Map<string, number>());

/** Stap `key` actief maken; eerdere stappen gelden dan als klaar. `expectChars`: verwachte lengte van een AI-antwoord. */
export function stepStart(key: string, detail?: string, expectChars?: number) {
  const id = ctx.getStore();
  if (id) {
    if (expectChars) expected.set(id, expectChars);
    else expected.delete(id);
  }
  update(ctx.getStore(), (j) => {
    const idx = j.steps.findIndex((s) => s.key === key);
    if (idx < 0) return;
    j.steps.forEach((s, i) => {
      if (i < idx && s.state !== 'skipped') s.state = 'done';
    });
    j.steps[idx].state = 'active';
    j.steps[idx].startedAt = Date.now();
    j.detail = detail;
    j.fraction = undefined;
  });
}

/** Stap overslaan (bijv. broncontrole uitgezet). */
export function stepSkip(key: string) {
  update(ctx.getStore(), (j) => {
    const s = j.steps.find((x) => x.key === key);
    if (s) s.state = 'skipped';
  });
}

/** Voortgang binnen de actieve stap: fractie 0–1 en/of een korte toelichting. */
export function stepProgress(fraction?: number, detail?: string) {
  update(ctx.getStore(), (j) => {
    if (fraction !== undefined) j.fraction = Math.max(0, Math.min(1, fraction));
    if (detail !== undefined) j.detail = detail;
  });
}

/** Vanuit de AI-aanroep: zoveel tekens van het antwoord zijn binnen. Geeft een geschatte voortgang. */
export function streamed(chars: number) {
  const id = ctx.getStore();
  const exp = id ? expected.get(id) : undefined;
  if (!exp) return;
  update(id, (j) => {
    j.fraction = Math.min(0.95, chars / exp);
    j.detail = `${Math.round(chars / 6).toLocaleString('nl-NL')} woorden geschreven`;
  });
}

/** Voor de API: alleen de eigenaar mag de voortgang zien. */
export function getJob(jobId: string, userId: string): JobProgress | undefined {
  const j = jobs.get(jobId);
  if (!j || j.ownerId !== userId) return undefined;
  const { ownerId: _o, ...rest } = j;
  return rest;
}
