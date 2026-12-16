import 'server-only';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { ProcessFlow } from '@/core';
import type {
  HistoryEntry,
  LibraryObject,
  LibraryType,
  ManagedProcess,
  ObjectUsage,
  ProcessCategory,
  ProcessLinks,
  ProcessModel,
  ProcessSummary,
  ProcessVersion,
  Relation,
  RelationCategory,
  TrashItem,
} from '@/lib/types';
import { LIBRARY_TYPES, PROCESS_CATEGORIES, RELATION_CATEGORIES } from '@/lib/types';
import { bpmnXmlToFlow, diffFlows } from '@/core';
import { sanitizeHtml } from '@/lib/richtext';
import { readJsonFile, writeJsonFile } from './fsutil';
import { BadRequest } from './http';
import { NotFoundError } from './store';

// Procesbeheer: het proceshuis (processen in lagen), de centrale bibliotheek, relaties, workflow
// (concept → review → vastgesteld), geschiedenis en prullenbak — per workspace (klantomgeving).
// Opslag: data/procesbeheer/<workspaceId>/
//   processes/<id>.json (+ .versions.json), library.json, relations.json, history.jsonl, trash/<id>.json

const ROOT = path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), 'data'), 'procesbeheer');
const safeId = (id: string) => {
  if (!/^[\w-]{1,64}$/.test(id)) throw new NotFoundError();
  return id;
};
const wsDir = (ws: string) => path.join(ROOT, safeId(ws));
const procDir = (ws: string) => path.join(wsDir(ws), 'processes');
const procFile = (ws: string, id: string) => path.join(procDir(ws), `${safeId(id)}.json`);
const versionsFile = (ws: string, id: string) => path.join(procDir(ws), `${safeId(id)}.versions.json`);
const libFile = (ws: string) => path.join(wsDir(ws), 'library.json');
const relFile = (ws: string) => path.join(wsDir(ws), 'relations.json');
const histFile = (ws: string) => path.join(wsDir(ws), 'history.jsonl');
const trashDir = (ws: string) => path.join(wsDir(ws), 'trash');
const trashFile = (ws: string, id: string) => path.join(trashDir(ws), `${safeId(id)}.json`);

/** Wie iets doet. `role` alleen nodig voor de workflow. */
export interface Actor {
  id: string;
  name: string;
  role?: 'eigenaar' | 'beheerder' | 'lid' | 'lezer';
}
const isAdmin = (a: Actor) => a.role === 'eigenaar' || a.role === 'beheerder';

// Lees-wijzig-schrijf per workspace na elkaar, zodat twee gelijktijdige wijzigingen elkaar niet overschrijven.
const locks = new Map<string, Promise<unknown>>();
function locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  locks.set(key, run);
  run.finally(() => locks.get(key) === run && locks.delete(key)).catch(() => undefined);
  return run;
}

const emptyLinks = (): ProcessLinks => ({ actors: {}, stepObjects: {}, subprocesses: {} });

/** Naam vergelijkbaar maken: kleine letters, zonder leestekens en dubbele spaties. */
export function normName(s: string) {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// ---------------- Geschiedenis ----------------

export async function logHistory(ws: string, e: Omit<HistoryEntry, 'at'>) {
  await mkdir(wsDir(ws), { recursive: true });
  await appendFile(histFile(ws), JSON.stringify({ at: new Date().toISOString(), ...e }) + '\n', 'utf8');
}

export async function readHistory(ws: string, filter?: { processId?: string; id?: string; limit?: number }): Promise<HistoryEntry[]> {
  let text = '';
  try {
    text = await readFile(histFile(ws), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  const out: HistoryEntry[] = [];
  for (const line of text.split('\n').reverse()) {
    if (!line.trim()) continue;
    try {
      const h = JSON.parse(line) as HistoryEntry;
      if (filter?.processId && h.processId !== filter.processId && h.id !== filter.processId) continue;
      if (filter?.id && h.id !== filter.id) continue;
      out.push(h);
      if (out.length >= (filter?.limit ?? 200)) break;
    } catch {
      /* kapotte regel overslaan */
    }
  }
  return out;
}

// ---------------- Processen ----------------

async function allProcesses(ws: string): Promise<ManagedProcess[]> {
  let files: string[] = [];
  try {
    files = (await readdir(procDir(ws))).filter((f) => /^[\w-]+\.json$/.test(f) && !f.endsWith('.versions.json'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  const out: ManagedProcess[] = [];
  for (const f of files) {
    const p = await readJsonFile<ManagedProcess>(path.join(procDir(ws), f)).catch(() => undefined);
    if (p?.id) out.push(p);
  }
  return out.sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));
}

function summary(p: ManagedProcess): ProcessSummary {
  const { model, links: _l, published, stepNotes: _n, ...rest } = p;
  return {
    ...rest,
    status: p.status ?? 'concept',
    hasModel: !!model,
    version: model?.version,
    source: model?.source,
    stepCount: model?.flow.steps.filter((s) => s.kind === 'task').length,
    diagramEditedHere: model?.editedHere,
    published: published && { number: published.number, at: published.at, by: published.by },
  };
}

/** Wat een lezer ziet: alleen gepubliceerde processen (plus groepen waaronder iets gepubliceerd is). */
function readerVisible(all: ManagedProcess[]): Set<string> {
  const visible = new Set(all.filter((p) => p.published).map((p) => p.id));
  for (const id of [...visible]) {
    let cur = all.find((x) => x.id === id)?.parentId;
    while (cur && !visible.has(cur)) {
      visible.add(cur);
      cur = all.find((x) => x.id === cur)?.parentId;
    }
  }
  return visible;
}

/** Een proces zoals een lezer het ziet (de gepubliceerde momentopname). */
function asPublished(p: ManagedProcess): ManagedProcess {
  if (!p.published) return { ...p, model: undefined, links: emptyLinks(), description: undefined, stepNotes: undefined };
  return { ...p, name: p.published.name, description: p.published.description, model: p.published.model, links: p.published.links, stepNotes: p.published.stepNotes };
}

export async function listProcesses(ws: string, opts: { reader?: boolean } = {}): Promise<ProcessSummary[]> {
  const all = await allProcesses(ws);
  if (!opts.reader) return all.map(summary);
  const visible = readerVisible(all);
  return all
    .filter((p) => visible.has(p.id))
    .map(asPublished)
    .map((p) => {
      const s = summary(p);
      return { ...s, review: undefined, owner: s.owner, changedSincePublish: undefined, status: p.published ? 'vastgesteld' : s.status };
    });
}

export async function getProcess(ws: string, id: string, opts: { reader?: boolean } = {}): Promise<ManagedProcess> {
  const p = await readJsonFile<ManagedProcess>(procFile(ws, id));
  if (!p) throw new NotFoundError();
  if (opts.reader) {
    if (!readerVisible(await allProcesses(ws)).has(id)) throw new NotFoundError();
    return asPublished(p);
  }
  return p;
}

export async function listVersions(ws: string, id: string): Promise<ProcessVersion[]> {
  await getProcess(ws, id);
  return (await readJsonFile<ProcessVersion[]>(versionsFile(ws, id))) ?? [];
}

const save = async (ws: string, p: ManagedProcess) => {
  await mkdir(procDir(ws), { recursive: true });
  await writeJsonFile(procFile(ws, p.id), p);
};

/** Inhoud gewijzigd: een vastgesteld proces wordt weer concept (de gepubliceerde versie blijft zichtbaar voor lezers). */
function markChanged(p: ManagedProcess) {
  if (p.published) p.changedSincePublish = true;
  if ((p.status ?? 'concept') === 'vastgesteld') p.status = 'concept';
}

function checkCategory(v: unknown): ProcessCategory | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (!PROCESS_CATEGORIES.includes(v as ProcessCategory)) throw new BadRequest('Onbekende categorie.');
  return v as ProcessCategory;
}

export function createProcess(
  ws: string,
  input: { name: string; parentId?: string | null; description?: string; category?: unknown },
  by: string,
): Promise<ManagedProcess> {
  return locked(`proc:${ws}`, async () => {
    const all = await allProcesses(ws);
    const parentId = input.parentId || null;
    if (parentId && !all.some((p) => p.id === parentId)) throw new BadRequest('Bovenliggend proces bestaat niet.');
    const siblings = all.filter((p) => p.parentId === parentId);
    const now = new Date().toISOString();
    const p: ManagedProcess = {
      id: randomUUID(),
      parentId,
      order: siblings.length ? Math.max(...siblings.map((s) => s.order)) + 1 : 0,
      name: input.name,
      description: input.description,
      category: parentId ? undefined : (checkCategory(input.category) ?? 'primair'),
      links: emptyLinks(),
      status: 'concept',
      createdAt: now,
      updatedAt: now,
      updatedBy: by,
    };
    await save(ws, p);
    await logHistory(ws, { by, action: 'aangemaakt', kind: 'proces', id: p.id, name: p.name, processId: p.id });
    return p;
  });
}

export interface ProcessPatch {
  name?: string;
  description?: string;
  category?: unknown;
  parentId?: string | null;
  index?: number;
  links?: Partial<ProcessLinks>;
  owner?: { id: string; name: string } | null;
  reviewDate?: string | null;
  /** Toelichting bij één stap (leeg = weghalen). */
  stepNote?: { stepId: string; html: string };
}

/** Naam/omschrijving/categorie/eigenaar wijzigen, verplaatsen (parentId + index) of koppelingen aanpassen. */
export function updateProcess(ws: string, id: string, patch: ProcessPatch, by: string): Promise<ManagedProcess> {
  return locked(`proc:${ws}`, async () => {
    const all = await allProcesses(ws);
    const p = all.find((x) => x.id === id);
    if (!p) throw new NotFoundError();
    const what: string[] = [];
    if (patch.name !== undefined && patch.name !== p.name) {
      what.push(`naam: "${p.name}" → "${patch.name}"`);
      p.name = patch.name;
      markChanged(p);
    }
    if (patch.description !== undefined) {
      const html = sanitizeHtml(patch.description) || undefined;
      if (html !== p.description) {
        what.push('beschrijving');
        p.description = html;
        markChanged(p);
      }
    }
    if (patch.stepNote) {
      const { stepId, html } = patch.stepNote;
      if (!p.model?.flow.steps.some((s) => s.id === stepId)) throw new BadRequest('Deze stap bestaat niet in de procesplaat.');
      const clean = sanitizeHtml(html);
      const notes = { ...(p.stepNotes ?? {}) };
      if (clean) notes[stepId] = clean;
      else delete notes[stepId];
      p.stepNotes = notes;
      what.push(`toelichting bij "${p.model.flow.steps.find((s) => s.id === stepId)!.label}"`);
      markChanged(p);
    }
    if (patch.links) {
      const byId = new Set(all.map((x) => x.id));
      if (patch.links.subprocesses)
        for (const target of Object.values(patch.links.subprocesses))
          if (!byId.has(target) || target === id) throw new BadRequest('Subproces bestaat niet.');
      p.links = { ...p.links, ...patch.links };
      what.push('koppelingen');
      markChanged(p);
    }
    if (patch.owner !== undefined) {
      p.owner = patch.owner ?? undefined;
      what.push(`eigenaar: ${patch.owner?.name ?? 'geen'}`);
    }
    if (patch.reviewDate !== undefined) {
      if (patch.reviewDate && !/^\d{4}-\d{2}-\d{2}$/.test(patch.reviewDate)) throw new BadRequest('Ongeldige reviewdatum.');
      p.reviewDate = patch.reviewDate || undefined;
      what.push(`reviewdatum: ${patch.reviewDate || 'geen'}`);
    }

    const changed: ManagedProcess[] = [p];
    if (patch.parentId !== undefined || patch.index !== undefined) {
      const newParent = patch.parentId === undefined ? p.parentId : patch.parentId || null;
      // Niet onder zichzelf of een eigen subproces hangen.
      for (let cur = newParent; cur; cur = all.find((x) => x.id === cur)?.parentId ?? null)
        if (cur === id) throw new BadRequest('Een proces kan niet onder zichzelf of een eigen subproces hangen.');
      if (newParent && !all.some((x) => x.id === newParent)) throw new BadRequest('Bovenliggend proces bestaat niet.');
      const siblings = all.filter((x) => x.parentId === newParent && x.id !== id).sort((a, b) => a.order - b.order);
      const index = Math.max(0, Math.min(siblings.length, patch.index ?? siblings.length));
      siblings.splice(index, 0, p);
      if (p.parentId !== newParent) what.push('verplaatst');
      p.parentId = newParent;
      siblings.forEach((s, i) => {
        if (s.order !== i) {
          s.order = i;
          if (s !== p) changed.push(s);
        }
      });
      if (newParent) p.category = undefined;
      else p.category ??= 'primair';
    }
    if (patch.category !== undefined && !p.parentId) p.category = checkCategory(patch.category) ?? 'primair';
    const now = new Date().toISOString();
    p.updatedAt = now;
    p.updatedBy = by;
    for (const c of changed) await save(ws, c);
    if (what.length) await logHistory(ws, { by, action: 'gewijzigd', kind: 'proces', id, name: p.name, processId: id, detail: what.join(', ') });
    return p;
  });
}

/** Naar de prullenbak (te herstellen). Kan alleen zonder subprocessen. */
export function deleteProcess(ws: string, id: string, by: string): Promise<void> {
  return locked(`proc:${ws}`, async () => {
    const all = await allProcesses(ws);
    const p = all.find((x) => x.id === id);
    if (!p) throw new NotFoundError();
    if (all.some((x) => x.parentId === id)) throw new BadRequest('Verplaats of verwijder eerst de subprocessen.');
    const versions = (await readJsonFile<ProcessVersion[]>(versionsFile(ws, id))) ?? [];
    await mkdir(trashDir(ws), { recursive: true });
    const item: TrashItem & { process: ManagedProcess; versions: ProcessVersion[] } = {
      id,
      kind: 'proces',
      name: p.name,
      deletedAt: new Date().toISOString(),
      deletedBy: by,
      process: p,
      versions,
    };
    await writeJsonFile(trashFile(ws, id), item);
    await rm(procFile(ws, id), { force: true });
    await rm(versionsFile(ws, id), { force: true });
    await logHistory(ws, { by, action: 'naar prullenbak', kind: 'proces', id, name: p.name, processId: id });
  });
}

export interface TransferInput {
  /** Bestaand proces bijwerken (nieuwe versie), of een nieuw proces maken. */
  processId?: string;
  parentId?: string | null;
  name: string;
  category?: unknown;
  note?: string;
  flow: ProcessFlow;
  bpmnXml: string;
  source: ProcessModel['source'];
  /** Lane → bibliotheekobject-id, of { new: type } om een nieuw object te maken met de naam van de lane. */
  actors: Record<string, string | { new: LibraryType; name?: string }>;
  /** Stap → objecten (bestaand id of nieuw). */
  stepObjects: Record<string, (string | { new: LibraryType; name: string })[]>;
}

/** Zet een model uit Modelleren over naar het proceshuis (nieuw proces of nieuwe versie). */
export async function transferModel(ws: string, input: TransferInput, by: string): Promise<ManagedProcess> {
  // Eerst nieuwe bibliotheekobjecten aanmaken (of hergebruiken als ze intussen bestaan).
  const resolve = await ensureObjects(
    ws,
    [
      ...Object.entries(input.actors).map(([actorId, v]) =>
        typeof v === 'string' ? v : { new: v.new, name: v.name ?? input.flow.actors.find((a) => a.id === actorId)?.name ?? actorId },
      ),
      ...Object.values(input.stepObjects).flat(),
    ],
    by,
  );
  const actorIds = new Set(input.flow.actors.map((a) => a.id));
  const stepIds = new Set(input.flow.steps.map((s) => s.id));
  const actors: Record<string, string> = {};
  for (const [actorId, v] of Object.entries(input.actors)) {
    if (!actorIds.has(actorId)) continue;
    const id = resolve(typeof v === 'string' ? v : { new: v.new, name: v.name ?? input.flow.actors.find((a) => a.id === actorId)!.name });
    if (id) actors[actorId] = id;
  }
  const stepObjects: Record<string, string[]> = {};
  for (const [stepId, list] of Object.entries(input.stepObjects)) {
    if (!stepIds.has(stepId)) continue;
    const ids = [...new Set(list.map(resolve).filter((x): x is string => !!x))];
    if (ids.length) stepObjects[stepId] = ids;
  }

  let process = input.processId ? await getProcess(ws, input.processId) : await createProcess(ws, { name: input.name, parentId: input.parentId, category: input.category }, by);
  return locked(`proc:${ws}`, async () => {
    process = await getProcess(ws, process.id);
    const now = new Date().toISOString();
    const version = (process.model?.version ?? 0) + 1;
    // Doorklik-koppelingen van stappen die nog bestaan blijven behouden.
    const subprocesses = Object.fromEntries(Object.entries(process.links.subprocesses).filter(([s]) => stepIds.has(s)));
    process.model = { flow: input.flow, bpmnXml: input.bpmnXml, version, transferredAt: now, transferredBy: by, note: input.note, source: input.source };
    process.links = { actors, stepObjects, subprocesses };
    if (input.processId && input.name) process.name = input.name;
    markChanged(process);
    process.updatedAt = now;
    process.updatedBy = by;
    await save(ws, process);
    const versions = (await readJsonFile<ProcessVersion[]>(versionsFile(ws, process.id))) ?? [];
    versions.push({ version, at: now, by, note: input.note, flow: input.flow, bpmnXml: input.bpmnXml, links: process.links, source: input.source });
    await writeJsonFile(versionsFile(ws, process.id), versions.slice(-50));
    await logHistory(ws, {
      by,
      action: 'procesplaat overgezet',
      kind: 'proces',
      id: process.id,
      name: process.name,
      processId: process.id,
      detail: `versie ${version}${input.source ? ` uit ${input.source.projectName} · ${input.source.analysisTitle}` : ''}${input.note ? ` — ${input.note}` : ''}`,
    });
    return process;
  });
}

/**
 * Een in procesbeheer bewerkte plaat opslaan als nieuwe versie. De server leest de plaat zelf terug naar het model,
 * houdt stappen met hetzelfde element-id aan elkaar gekoppeld en ruimt koppelingen naar verwijderde stappen op.
 */
export async function saveDiagram(
  ws: string,
  id: string,
  input: { bpmnXml: string; note?: string; laneRoles?: Record<string, string | null> },
  by: string,
): Promise<{ process: ManagedProcess; warnings: string[]; removed: { relations: number; links: number } }> {
  if (!input.bpmnXml || input.bpmnXml.length > 5_000_000) throw new BadRequest('Ongeldige of te grote plaat.');
  const lib = await listLibrary(ws);
  const result = await locked(`proc:${ws}`, async () => {
    const p = await getProcess(ws, id);
    let parsed;
    try {
      parsed = bpmnXmlToFlow(input.bpmnXml, p.model?.flow);
    } catch (e) {
      throw new BadRequest(`De plaat kon niet worden gelezen: ${(e as Error).message}`);
    }
    const { flow, warnings, elementToActor } = parsed;
    if (!flow.steps.some((s) => s.kind !== 'start' && s.kind !== 'end')) throw new BadRequest('De plaat bevat nog geen activiteiten.');
    const stepIds = new Set(flow.steps.map((s) => s.id));
    const actorIds = new Set(flow.actors.map((a) => a.id));
    let links = 0;
    const keep = <T,>(rec: Record<string, T>, ok: (k: string) => boolean) =>
      Object.fromEntries(
        Object.entries(rec).filter(([k]) => {
          const yes = ok(k);
          if (!yes) links++;
          return yes;
        }),
      );
    const actors = keep(p.links.actors, (k) => actorIds.has(k));
    for (const [laneEl, objId] of Object.entries(input.laneRoles ?? {})) {
      const actorId = elementToActor[laneEl];
      if (!actorId) continue;
      if (objId && lib.some((o) => o.id === objId && ['rol', 'afdeling', 'extern'].includes(o.type))) actors[actorId] = objId;
      else if (objId === null) delete actors[actorId];
    }
    const before = p.model?.flow;
    p.links = { actors, stepObjects: keep(p.links.stepObjects, (k) => stepIds.has(k)), subprocesses: keep(p.links.subprocesses, (k) => stepIds.has(k)) };
    if (p.stepNotes) p.stepNotes = keep(p.stepNotes, (k) => stepIds.has(k));
    const now = new Date().toISOString();
    const version = (p.model?.version ?? 0) + 1;
    p.model = { flow, bpmnXml: input.bpmnXml, version, transferredAt: now, transferredBy: by, note: input.note?.slice(0, 1000) || undefined, source: p.model?.source, editedHere: true };
    markChanged(p);
    p.updatedAt = now;
    p.updatedBy = by;
    await save(ws, p);
    const versions = (await readJsonFile<ProcessVersion[]>(versionsFile(ws, id))) ?? [];
    versions.push({ version, at: now, by, note: p.model.note, flow, bpmnXml: input.bpmnXml, links: p.links, source: p.model.source });
    await writeJsonFile(versionsFile(ws, id), versions.slice(-50));
    const changes = before ? diffFlows(before, flow).length : flow.steps.length;
    await logHistory(ws, { by, action: 'procesplaat bewerkt', kind: 'proces', id, name: p.name, processId: id, detail: `versie ${version} · ${changes} wijziging${changes === 1 ? '' : 'en'}${p.model.note ? ` — ${p.model.note}` : ''}` });
    return { process: p, warnings, links, stepIds };
  });
  // Relaties bij verwijderde stappen opruimen.
  const relations = await locked(`rel:${ws}`, async () => {
    const rels = await listRelations(ws);
    const next = rels.filter((r) => !(r.processId === id && r.stepId && !result.stepIds.has(r.stepId)));
    if (next.length !== rels.length) await saveRelations(ws, next);
    return rels.length - next.length;
  });
  return { process: result.process, warnings: result.warnings, removed: { relations, links: result.links } };
}

/** Het proces dat uit deze analyse is overgezet (voor 'bijwerken'). */
export async function findBySource(ws: string, analysisId: string): Promise<ProcessSummary | undefined> {
  const p = (await allProcesses(ws)).find((x) => x.model?.source?.analysisId === analysisId);
  return p && summary(p);
}

// ---------------- Workflow: review en publicatie ----------------

export type WorkflowAction = 'indienen' | 'goedkeuren' | 'afkeuren' | 'intrekken' | 'direct-vaststellen' | 'depubliceren';

export function workflow(
  ws: string,
  id: string,
  action: WorkflowAction,
  actor: Actor,
  opts: { reviewer?: { id: string; name: string }; note?: string } = {},
): Promise<ManagedProcess> {
  return locked(`proc:${ws}`, async () => {
    const p = await getProcess(ws, id);
    const status = p.status ?? 'concept';
    const now = new Date().toISOString();
    const note = opts.note?.trim().slice(0, 1000) || undefined;
    let detail = note;
    switch (action) {
      case 'indienen':
        if (status === 'review') throw new BadRequest('Dit proces staat al ter review.');
        if (status === 'vastgesteld' && !p.changedSincePublish) throw new BadRequest('Dit proces is al vastgesteld en niet gewijzigd.');
        p.status = 'review';
        p.review = { requestedBy: actor.name, requestedById: actor.id, requestedAt: now, reviewer: opts.reviewer, note };
        detail = `${opts.reviewer ? `reviewer: ${opts.reviewer.name}` : 'geen vaste reviewer'}${note ? ` — ${note}` : ''}`;
        break;
      case 'goedkeuren':
      case 'afkeuren': {
        if (status !== 'review' || !p.review) throw new BadRequest('Dit proces staat niet ter review.');
        const mayDecide = isAdmin(actor) || (p.review.reviewer ? p.review.reviewer.id === actor.id : p.review.requestedById !== actor.id);
        if (!mayDecide)
          throw new BadRequest(
            p.review.reviewer ? `Alleen ${p.review.reviewer.name} (of een beheerder) kan dit beoordelen.` : 'Je kunt je eigen indiening niet zelf beoordelen; vraag een collega of beheerder.',
          );
        if (action === 'afkeuren' && !note) throw new BadRequest('Geef bij afkeuren aan wat er moet veranderen.');
        if (action === 'goedkeuren') await publish(ws, p, actor.name);
        else p.status = 'concept';
        p.lastDecision = { decision: action === 'goedkeuren' ? 'goedgekeurd' : 'afgekeurd', by: actor.name, at: now, note };
        p.review = undefined;
        break;
      }
      case 'intrekken':
        if (status !== 'review' || !p.review) throw new BadRequest('Dit proces staat niet ter review.');
        if (p.review.requestedById !== actor.id && !isAdmin(actor)) throw new BadRequest('Alleen wie het indiende (of een beheerder) kan de review intrekken.');
        p.status = 'concept';
        p.review = undefined;
        p.lastDecision = { decision: 'ingetrokken', by: actor.name, at: now, note };
        break;
      case 'direct-vaststellen':
        if (!isAdmin(actor)) throw new BadRequest('Alleen een eigenaar of beheerder kan zonder review vaststellen.');
        await publish(ws, p, actor.name);
        p.review = undefined;
        p.lastDecision = { decision: 'goedgekeurd', by: actor.name, at: now, note: note ?? 'Direct vastgesteld (zonder review)' };
        break;
      case 'depubliceren':
        if (!isAdmin(actor)) throw new BadRequest('Alleen een eigenaar of beheerder kan een publicatie intrekken.');
        if (!p.published) throw new BadRequest('Dit proces is niet gepubliceerd.');
        p.published = undefined;
        p.changedSincePublish = undefined;
        if (p.status === 'vastgesteld') p.status = 'concept';
        break;
      default:
        throw new BadRequest('Onbekende actie.');
    }
    p.updatedAt = now;
    p.updatedBy = actor.name;
    await save(ws, p);
    const labels: Record<WorkflowAction, string> = {
      indienen: 'ter review aangeboden',
      goedkeuren: `goedgekeurd en gepubliceerd (publicatie ${p.published?.number ?? ''})`,
      afkeuren: 'afgekeurd',
      intrekken: 'review ingetrokken',
      'direct-vaststellen': `vastgesteld en gepubliceerd (publicatie ${p.published?.number ?? ''})`,
      depubliceren: 'publicatie ingetrokken',
    };
    await logHistory(ws, { by: actor.name, action: labels[action], kind: 'proces', id, name: p.name, processId: id, detail });
    return p;
  });
}

/** Maakt de huidige stand de gepubliceerde versie (die lezers zien). */
async function publish(ws: string, p: ManagedProcess, by: string) {
  const relations = (await listRelations(ws)).filter((r) => r.processId === p.id);
  p.published = {
    number: (p.published?.number ?? 0) + 1,
    at: new Date().toISOString(),
    by,
    name: p.name,
    description: p.description,
    model: p.model,
    links: p.links,
    relations,
    stepNotes: p.stepNotes,
  };
  p.status = 'vastgesteld';
  p.changedSincePublish = false;
}

/** Processen die op een beslissing van deze gebruiker wachten. */
export async function reviewsFor(ws: string, actor: Actor): Promise<ProcessSummary[]> {
  return (await allProcesses(ws))
    .filter((p) => p.status === 'review' && p.review)
    .filter((p) => (p.review!.reviewer ? p.review!.reviewer.id === actor.id : p.review!.requestedById !== actor.id) || (isAdmin(actor) && !p.review!.reviewer))
    .map(summary);
}

// ---------------- Bibliotheek ----------------

export async function listLibrary(ws: string): Promise<LibraryObject[]> {
  const lib = (await readJsonFile<LibraryObject[]>(libFile(ws))) ?? [];
  return lib.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name, 'nl'));
}

const saveLibrary = async (ws: string, lib: LibraryObject[]) => {
  await mkdir(wsDir(ws), { recursive: true });
  await writeJsonFile(libFile(ws), lib);
};

function checkType(t: unknown): LibraryType {
  if (!LIBRARY_TYPES.includes(t as LibraryType)) throw new BadRequest('Onbekend objecttype.');
  return t as LibraryType;
}

/** Zoekt een bestaand object met dezelfde naam of alias (en een passend type). */
export function matchObject(lib: LibraryObject[], name: string, types: readonly LibraryType[]): LibraryObject | undefined {
  const n = normName(name);
  if (!n) return undefined;
  return lib.find((o) => types.includes(o.type) && (normName(o.name) === n || (o.aliases ?? []).some((a) => normName(a) === n)));
}

/** Maakt nieuwe objecten aan (hergebruikt bij gelijke naam) en geeft een functie die verwijzingen naar id's vertaalt. */
async function ensureObjects(ws: string, refs: (string | { new: LibraryType; name: string })[], by: string) {
  return locked(`lib:${ws}`, async () => {
    const lib = await listLibrary(ws);
    const known = new Set(lib.map((o) => o.id));
    const created = new Map<string, string>();
    const fresh: LibraryObject[] = [];
    for (const r of refs) {
      if (typeof r === 'string' || !r?.name?.trim()) continue;
      const type = checkType(r.new);
      const key = `${type}:${normName(r.name)}`;
      if (created.has(key)) continue;
      const existing = matchObject(lib, r.name, [type]);
      if (existing) {
        created.set(key, existing.id);
        continue;
      }
      const now = new Date().toISOString();
      const o: LibraryObject = { id: randomUUID(), type, name: r.name.trim().slice(0, 200), createdAt: now, updatedAt: now };
      lib.push(o);
      fresh.push(o);
      known.add(o.id);
      created.set(key, o.id);
    }
    if (fresh.length) {
      await saveLibrary(ws, lib);
      for (const o of fresh) await logHistory(ws, { by, action: 'aangemaakt bij overzetten', kind: 'object', id: o.id, name: o.name });
    }
    return (r: string | { new: LibraryType; name: string }) =>
      typeof r === 'string' ? (known.has(r) ? r : undefined) : r?.name ? created.get(`${r.new}:${normName(r.name)}`) : undefined;
  });
}

export function createObject(ws: string, input: { type: unknown; name: string; description?: string; aliases?: string[] }, by = 'systeem') {
  return locked(`lib:${ws}`, async () => {
    const lib = await listLibrary(ws);
    const type = checkType(input.type);
    if (matchObject(lib, input.name, [type])) throw new BadRequest(`Er bestaat al een object "${input.name}" van dit type.`);
    const now = new Date().toISOString();
    const o: LibraryObject = { id: randomUUID(), type, name: input.name, description: sanitizeHtml(input.description ?? '') || undefined, aliases: cleanAliases(input.aliases), createdAt: now, updatedAt: now };
    lib.push(o);
    await saveLibrary(ws, lib);
    await logHistory(ws, { by, action: 'aangemaakt', kind: 'object', id: o.id, name: o.name });
    return o;
  });
}

const cleanAliases = (a?: unknown) =>
  Array.isArray(a) ? [...new Set(a.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 200)).filter(Boolean))].slice(0, 30) : undefined;

export function updateObject(ws: string, id: string, patch: { name?: string; description?: string; aliases?: unknown; type?: unknown }, by = 'systeem') {
  return locked(`lib:${ws}`, async () => {
    const lib = await listLibrary(ws);
    const o = lib.find((x) => x.id === id);
    if (!o) throw new NotFoundError();
    const what: string[] = [];
    if (patch.type !== undefined && patch.type !== o.type) {
      o.type = checkType(patch.type);
      what.push('type');
    }
    if (patch.name !== undefined && patch.name !== o.name) {
      const clash = matchObject(
        lib.filter((x) => x.id !== id),
        patch.name,
        [o.type],
      );
      if (clash && normName(clash.name) === normName(patch.name)) throw new BadRequest(`Er bestaat al een object "${patch.name}". Voeg ze samen in plaats van te hernoemen.`);
      what.push(`naam: "${o.name}" → "${patch.name}"`);
      o.name = patch.name;
    }
    if (patch.description !== undefined) {
      o.description = sanitizeHtml(patch.description) || undefined;
      what.push('omschrijving');
    }
    if (patch.aliases !== undefined) {
      o.aliases = cleanAliases(patch.aliases);
      what.push('andere namen');
    }
    o.updatedAt = new Date().toISOString();
    await saveLibrary(ws, lib);
    if (what.length) await logHistory(ws, { by, action: 'gewijzigd', kind: 'object', id, name: o.name, detail: what.join(', ') });
    return o;
  });
}

/** Verwijzingen in alle processen en relaties vervangen (samenvoegen) of weghalen (definitief verwijderen). */
async function rewriteRefs(ws: string, from: string, to: string | null) {
  await locked(`proc:${ws}`, async () => {
    for (const p of await allProcesses(ws)) {
      let dirty = false;
      for (const [a, o] of Object.entries(p.links.actors))
        if (o === from) {
          if (to) p.links.actors[a] = to;
          else delete p.links.actors[a];
          dirty = true;
        }
      for (const [s, list] of Object.entries(p.links.stepObjects))
        if (list.includes(from)) {
          const next = [...new Set(list.map((x) => (x === from ? to : x)).filter((x): x is string => !!x))];
          if (next.length) p.links.stepObjects[s] = next;
          else delete p.links.stepObjects[s];
          dirty = true;
        }
      if (dirty) await save(ws, p);
    }
  });
  await locked(`rel:${ws}`, async () => {
    const rels = await listRelations(ws);
    const next: Relation[] = [];
    for (const r of rels) {
      const objectId = r.objectId === from ? to : r.objectId;
      const otherObjectId = r.otherObjectId === from ? (to ?? undefined) : r.otherObjectId;
      if (!objectId || (r.category === 'beheerst' && !otherObjectId)) continue;
      next.push({ ...r, objectId, otherObjectId });
    }
    // Dubbele relaties na samenvoegen weghalen.
    const seen = new Set<string>();
    const unique = next.filter((r) => {
      const k = [r.category, r.objectId, r.processId, r.stepId, r.otherObjectId, r.characteristic].join('|');
      return seen.has(k) ? false : (seen.add(k), true);
    });
    if (unique.length !== rels.length || rels.some((r) => r.objectId === from || r.otherObjectId === from)) await saveRelations(ws, unique);
  });
}

/** Naar de prullenbak. De koppelingen blijven bewaard (verborgen), zodat herstellen alles terugzet. */
export async function deleteObject(ws: string, id: string, by = 'systeem') {
  await locked(`lib:${ws}`, async () => {
    const lib = await listLibrary(ws);
    const o = lib.find((x) => x.id === id);
    if (!o) throw new NotFoundError();
    await mkdir(trashDir(ws), { recursive: true });
    await writeJsonFile(trashFile(ws, id), { id, kind: 'object', name: o.name, deletedAt: new Date().toISOString(), deletedBy: by, object: o });
    await saveLibrary(
      ws,
      lib.filter((x) => x.id !== id),
    );
    await logHistory(ws, { by, action: 'naar prullenbak', kind: 'object', id, name: o.name });
  });
}

/** Voegt `fromId` samen in `intoId`: verwijzingen gaan mee, de naam wordt een alias. */
export async function mergeObject(ws: string, fromId: string, intoId: string, by = 'systeem') {
  if (fromId === intoId) throw new BadRequest('Kies een ander object om mee samen te voegen.');
  const [into, fromName] = await locked(`lib:${ws}`, async () => {
    const lib = await listLibrary(ws);
    const from = lib.find((x) => x.id === fromId);
    const target = lib.find((x) => x.id === intoId);
    if (!from || !target) throw new NotFoundError();
    target.aliases = cleanAliases([...(target.aliases ?? []), from.name, ...(from.aliases ?? [])]);
    if (!target.description && from.description) target.description = from.description;
    target.updatedAt = new Date().toISOString();
    await saveLibrary(
      ws,
      lib.filter((x) => x.id !== fromId),
    );
    return [target, from.name] as const;
  });
  await rewriteRefs(ws, fromId, intoId);
  await logHistory(ws, { by, action: 'samengevoegd', kind: 'object', id: intoId, name: into.name, detail: `"${fromName}" is samengevoegd in "${into.name}"` });
  return into;
}

// ---------------- Relaties ----------------

export async function listRelations(ws: string): Promise<Relation[]> {
  return (await readJsonFile<Relation[]>(relFile(ws))) ?? [];
}
const saveRelations = async (ws: string, rels: Relation[]) => {
  await mkdir(wsDir(ws), { recursive: true });
  await writeJsonFile(relFile(ws), rels);
};

export interface RelationInput {
  category: unknown;
  objectId: unknown;
  processId?: unknown;
  stepId?: unknown;
  otherObjectId?: unknown;
  characteristic?: unknown;
  note?: unknown;
}

export async function addRelation(ws: string, input: RelationInput, by: string): Promise<Relation> {
  const lib = await listLibrary(ws);
  const obj = lib.find((o) => o.id === input.objectId);
  if (!obj) throw new BadRequest('Kies een object uit de bibliotheek.');
  const category = input.category as RelationCategory;
  let processName = '';
  if (category === 'beheerst') {
    const other = lib.find((o) => o.id === input.otherObjectId);
    if (obj.type !== 'risico' || other?.type !== 'maatregel') throw new BadRequest('"Beheerst door" koppelt een risico aan een beheersmaatregel.');
  } else {
    const def = RELATION_CATEGORIES[category as keyof typeof RELATION_CATEGORIES];
    if (!def) throw new BadRequest('Onbekende soort relatie.');
    if (!(def.types as readonly string[]).includes(obj.type)) throw new BadRequest(`Een ${obj.type} past niet bij de relatie "${def.label}".`);
    if (typeof input.processId !== 'string') throw new BadRequest('Kies een proces.');
    const p = await getProcess(ws, input.processId);
    processName = p.name;
    if (input.stepId !== undefined && input.stepId !== null && input.stepId !== '') {
      if (typeof input.stepId !== 'string' || !p.model?.flow.steps.some((s) => s.id === input.stepId)) throw new BadRequest('Deze stap bestaat niet in de procesplaat.');
    }
    if ('characteristics' in def && def.characteristics && !(def.characteristics as readonly string[]).includes(String(input.characteristic)))
      throw new BadRequest(`Kies een van: ${def.characteristics.join(', ')}.`);
  }
  const rel: Relation = {
    id: randomUUID(),
    category,
    objectId: obj.id,
    processId: category === 'beheerst' ? undefined : (input.processId as string),
    stepId: category === 'beheerst' ? undefined : (input.stepId as string) || undefined,
    otherObjectId: category === 'beheerst' ? (input.otherObjectId as string) : undefined,
    characteristic: typeof input.characteristic === 'string' ? input.characteristic.slice(0, 40) || undefined : undefined,
    note: typeof input.note === 'string' ? input.note.slice(0, 500) || undefined : undefined,
    createdAt: new Date().toISOString(),
    createdBy: by,
  };
  await locked(`rel:${ws}`, async () => {
    const rels = await listRelations(ws);
    // RACI: per rol per stap één letter (vervangen); verder geen dubbele relaties.
    const same = (r: Relation) =>
      r.category === rel.category && r.objectId === rel.objectId && r.processId === rel.processId && r.stepId === rel.stepId && r.otherObjectId === rel.otherObjectId;
    const next = rels.filter((r) => !(same(r) && (rel.category === 'raci' || r.characteristic === rel.characteristic)));
    next.push(rel);
    await saveRelations(ws, next);
  });
  if (rel.processId) await touchProcess(ws, rel.processId, by);
  await logHistory(ws, {
    by,
    action: 'relatie toegevoegd',
    kind: 'relatie',
    id: rel.id,
    name: obj.name,
    processId: rel.processId,
    detail: `${category}${rel.characteristic ? ` (${rel.characteristic})` : ''}${processName ? ` · ${processName}` : ''}`,
  });
  return rel;
}

export async function removeRelation(ws: string, id: string, by: string) {
  const removed = await locked(`rel:${ws}`, async () => {
    const rels = await listRelations(ws);
    const r = rels.find((x) => x.id === id);
    if (!r) throw new NotFoundError();
    await saveRelations(
      ws,
      rels.filter((x) => x.id !== id),
    );
    return r;
  });
  if (removed.processId) await touchProcess(ws, removed.processId, by);
  const obj = (await listLibrary(ws)).find((o) => o.id === removed.objectId);
  await logHistory(ws, { by, action: 'relatie verwijderd', kind: 'relatie', id, name: obj?.name ?? '?', processId: removed.processId, detail: removed.category });
}

/** Een relatie wijzigt de inhoud van het proces: status bijwerken. */
async function touchProcess(ws: string, processId: string, by: string) {
  await locked(`proc:${ws}`, async () => {
    const p = await readJsonFile<ManagedProcess>(procFile(ws, processId));
    if (!p) return;
    markChanged(p);
    p.updatedAt = new Date().toISOString();
    p.updatedBy = by;
    await save(ws, p);
  });
}

/** Relaties van één proces (voor lezers: zoals gepubliceerd). */
export async function relationsFor(ws: string, processId: string, opts: { reader?: boolean } = {}): Promise<Relation[]> {
  if (opts.reader) return (await getProcess(ws, processId)).published?.relations ?? [];
  return (await listRelations(ws)).filter((r) => r.processId === processId);
}

/** Waar wordt elk object gebruikt? (id → gebruik) — via lanes, stappen en relaties. */
export async function libraryUsage(ws: string, opts: { reader?: boolean } = {}): Promise<Record<string, ObjectUsage[]>> {
  const out: Record<string, ObjectUsage[]> = {};
  const all = await allProcesses(ws);
  const visible = opts.reader ? readerVisible(all) : undefined;
  const rels = opts.reader ? all.flatMap((p) => p.published?.relations ?? []) : await listRelations(ws);
  for (const raw of all) {
    if (visible && !visible.has(raw.id)) continue;
    const p = opts.reader ? asPublished(raw) : raw;
    const steps = p.model?.flow.steps ?? [];
    const label = (id: string) => steps.find((s) => s.id === id)?.label ?? id;
    const per = new Map<string, ObjectUsage>();
    const get = (objId: string, as: ObjectUsage['as']) => {
      const k = `${objId}|${as}`;
      if (!per.has(k)) per.set(k, { processId: p.id, processName: p.name, as, steps: [] });
      return per.get(k)!;
    };
    for (const [actorId, objId] of Object.entries(p.links.actors)) {
      const u = get(objId, 'lane');
      for (const s of steps) if (s.actorId === actorId && s.kind === 'task') u.steps.push({ id: s.id, label: s.label });
    }
    for (const [stepId, list] of Object.entries(p.links.stepObjects)) for (const objId of list) get(objId, 'stap').steps.push({ id: stepId, label: label(stepId) });
    for (const r of rels.filter((x) => x.processId === p.id)) {
      const u = get(r.objectId, 'stap');
      if (r.stepId) {
        if (!u.steps.some((s) => s.id === r.stepId)) u.steps.push({ id: r.stepId, label: label(r.stepId) });
      }
      (u.relations ??= []).push({ category: r.category, characteristic: r.characteristic, stepId: r.stepId });
    }
    for (const [k, u] of per) (out[k.split('|')[0]] ??= []).push(u);
  }
  return out;
}

/** Alle processen met hun relaties, voor analyses en het proceshandboek (lezers: de gepubliceerde stand). */
export async function fullProcesses(ws: string, opts: { reader?: boolean; withXml?: boolean } = {}): Promise<(ManagedProcess & { relations: Relation[] })[]> {
  const all = await allProcesses(ws);
  const rels = opts.reader ? [] : await listRelations(ws);
  const visible = opts.reader ? readerVisible(all) : undefined;
  return all
    .filter((p) => !visible || visible.has(p.id))
    .map((raw) => {
      const p = opts.reader ? asPublished(raw) : raw;
      const relations = opts.reader ? (raw.published?.relations ?? []) : rels.filter((r) => r.processId === p.id);
      const model = p.model && !opts.withXml ? { ...p.model, bpmnXml: '' } : p.model;
      const { published: _pub, ...rest } = p;
      return { ...rest, model, relations, published: raw.published && !opts.reader ? { ...raw.published, model: undefined, relations: [], links: emptyLinks() } : undefined };
    });
}

// ---------------- Prullenbak ----------------

export async function listTrash(ws: string): Promise<TrashItem[]> {
  let files: string[] = [];
  try {
    files = (await readdir(trashDir(ws))).filter((f) => f.endsWith('.json'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  const out: TrashItem[] = [];
  for (const f of files) {
    const t = await readJsonFile<TrashItem>(path.join(trashDir(ws), f)).catch(() => undefined);
    if (t?.id) out.push({ id: t.id, kind: t.kind, name: t.name, deletedAt: t.deletedAt, deletedBy: t.deletedBy });
  }
  return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export async function restoreTrash(ws: string, id: string, by: string) {
  const item = await readJsonFile<TrashItem & { process?: ManagedProcess; versions?: ProcessVersion[]; object?: LibraryObject }>(trashFile(ws, id));
  if (!item) throw new NotFoundError();
  if (item.kind === 'proces' && item.process) {
    await locked(`proc:${ws}`, async () => {
      const all = await allProcesses(ws);
      const p = item.process!;
      if (p.parentId && !all.some((x) => x.id === p.parentId)) {
        p.parentId = null;
        p.category ??= 'primair';
      }
      const siblings = all.filter((x) => x.parentId === p.parentId);
      p.order = siblings.length ? Math.max(...siblings.map((s) => s.order)) + 1 : 0;
      await save(ws, p);
      if (item.versions?.length) await writeJsonFile(versionsFile(ws, p.id), item.versions);
    });
  } else if (item.kind === 'object' && item.object) {
    await locked(`lib:${ws}`, async () => {
      const lib = await listLibrary(ws);
      if (!lib.some((o) => o.id === id)) lib.push(item.object!);
      await saveLibrary(ws, lib);
    });
  }
  await rm(trashFile(ws, id), { force: true });
  await logHistory(ws, { by, action: 'hersteld uit prullenbak', kind: item.kind, id, name: item.name, processId: item.kind === 'proces' ? id : undefined });
}

/** Definitief verwijderen: ook alle koppelingen en relaties ernaartoe. */
export async function purgeTrash(ws: string, id: string, by: string) {
  const item = await readJsonFile<TrashItem>(trashFile(ws, id));
  if (!item) throw new NotFoundError();
  if (item.kind === 'object') await rewriteRefs(ws, id, null);
  else {
    await locked(`proc:${ws}`, async () => {
      for (const other of await allProcesses(ws)) {
        const entries = Object.entries(other.links.subprocesses);
        if (entries.some(([, t]) => t === id)) {
          other.links.subprocesses = Object.fromEntries(entries.filter(([, t]) => t !== id));
          await save(ws, other);
        }
      }
    });
    await locked(`rel:${ws}`, async () => {
      const rels = await listRelations(ws);
      if (rels.some((r) => r.processId === id))
        await saveRelations(
          ws,
          rels.filter((r) => r.processId !== id),
        );
    });
  }
  await rm(trashFile(ws, id), { force: true });
  await logHistory(ws, { by, action: 'definitief verwijderd', kind: item.kind, id, name: item.name });
}
