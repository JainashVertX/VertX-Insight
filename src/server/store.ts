import 'server-only';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readJsonFile, writeJsonFile } from './fsutil';
import type { Analysis, AnalysisSummary, AnalysisVersion, ChatEntry, Project, Source } from '@/lib/types';

// Eenvoudige opslag in JSON-bestanden onder ./data. Genoeg voor een prototype;
// vervang later door PostgreSQL + objectopslag (zie README).
//
// data/projects/<projectId>/project.json
// data/projects/<projectId>/sources/<sourceId>.json   (metadata)
// data/projects/<projectId>/sources/<sourceId>.txt    (geëxtraheerde tekst)
// data/projects/<projectId>/sources/<sourceId>.bin    (origineel bestand)
// data/projects/<projectId>/analyses/<analysisId>.json

const ROOT = path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), 'data'), 'projects');
const ID = /^[a-f0-9-]{36}$/;

function dir(...parts: string[]) {
  for (const p of parts) if (!ID.test(p)) throw new NotFoundError();
  return path.join(ROOT, ...parts);
}

export class NotFoundError extends Error {
  constructor() {
    super('Niet gevonden');
  }
}

async function readJson<T>(file: string): Promise<T> {
  const data = await readJsonFile<T>(file);
  if (data === undefined) throw new NotFoundError();
  return data;
}

const writeJson = (file: string, data: unknown) => writeJsonFile(file, data); // atomisch, met herkansing op Windows

async function listJson<T>(folder: string): Promise<T[]> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch {
    return [];
  }
  const items = await Promise.all(// alleen <id>.json; niet <id>.versions.json / <id>.chat.json
    names.filter((n) => /^[^.]+\.json$/.test(n)).map((n) => readJson<T>(path.join(folder, n))));
  return items;
}

const now = () => new Date().toISOString();

// ---------- Projecten ----------

/**
 * Projecten van een workspace. Projecten uit de tijd vóór inloggen (zonder workspace)
 * worden toegewezen aan de workspace die ze als eerste opvraagt (claimLegacy).
 */
export async function listProjects(workspaceId: string, claimLegacy = false): Promise<Project[]> {
  let names: string[];
  try {
    names = await readdir(ROOT);
  } catch {
    return [];
  }
  const projects = await Promise.all(
    names.filter((n) => ID.test(n)).map((n) => readJson<Project>(path.join(ROOT, n, 'project.json')).catch(() => null)),
  );
  const out: Project[] = [];
  for (const p of projects) {
    if (!p) continue;
    if (!p.workspaceId && claimLegacy) {
      p.workspaceId = workspaceId;
      await writeJson(path.join(dir(p.id), 'project.json'), p);
    }
    if (p.workspaceId === workspaceId) out.push(p);
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// ---------- Testproject ----------

const SEED_NAME = 'Road to six figures';
const SEED_FILE = path.join(path.dirname(ROOT), 'seeded.json');

/**
 * Maakt het testproject "Road to six figures" eenmalig aan per workspace.
 * Wordt bijgehouden in data/seeded.json, zodat het niet terugkomt als je het verwijdert.
 */
export async function ensureTestProject(workspaceId: string) {
  const seeded = (await readJsonFile<string[]>(SEED_FILE)) ?? [];
  if (seeded.includes(workspaceId)) return;
  await createProject(SEED_NAME, workspaceId);
  await writeJson(SEED_FILE, [...seeded, workspaceId]);
}

export async function getProject(id: string) {
  return readJson<Project>(path.join(dir(id), 'project.json'));
}

export async function createProject(name: string, workspaceId: string, createdBy?: string): Promise<Project> {
  const project: Project = { id: randomUUID(), name, workspaceId, createdBy, createdAt: now(), updatedAt: now() };
  await writeJson(path.join(dir(project.id), 'project.json'), project);
  return project;
}

export async function updateProject(id: string, patch: Partial<Pick<Project, 'name'>>) {
  const project = await getProject(id);
  const updated = { ...project, ...patch, updatedAt: now() };
  await writeJson(path.join(dir(id), 'project.json'), updated);
  return updated;
}

export async function touchProject(id: string) {
  await updateProject(id, {});
}

export async function deleteProject(id: string) {
  await getProject(id);
  await rm(dir(id), { recursive: true, force: true });
}

// ---------- Bronnen ----------

export async function listSources(projectId: string): Promise<Source[]> {
  const items = await listJson<Source>(path.join(dir(projectId), 'sources'));
  return items.sort((a, b) => a.name.localeCompare(b.name, 'nl'));
}

export async function getSource(projectId: string, sourceId: string) {
  dir(projectId, sourceId);
  return readJson<Source>(path.join(dir(projectId), 'sources', `${sourceId}.json`));
}

export async function getSourceText(projectId: string, sourceId: string) {
  dir(projectId, sourceId);
  try {
    return await readFile(path.join(dir(projectId), 'sources', `${sourceId}.txt`), 'utf8');
  } catch {
    return '';
  }
}

export async function getSourceFile(projectId: string, sourceId: string) {
  dir(projectId, sourceId);
  return readFile(path.join(dir(projectId), 'sources', `${sourceId}.bin`));
}

export async function createSource(
  projectId: string,
  data: Omit<Source, 'id' | 'projectId' | 'createdAt' | 'textLength'>,
  text: string,
  original?: Buffer,
): Promise<Source> {
  await getProject(projectId);
  const source: Source = { ...data, id: randomUUID(), projectId, createdAt: now(), textLength: text.length };
  const base = path.join(dir(projectId), 'sources', source.id);
  await mkdir(path.dirname(base), { recursive: true });
  await writeFile(`${base}.txt`, text, 'utf8');
  if (original) await writeFile(`${base}.bin`, original);
  await writeJson(`${base}.json`, source);
  await touchProject(projectId);
  return source;
}

export async function updateSource(projectId: string, sourceId: string, patch: Partial<Pick<Source, 'name' | 'timeDimension' | 'purpose'>>) {
  const source = await getSource(projectId, sourceId);
  const updated = { ...source, ...patch };
  await writeJson(path.join(dir(projectId), 'sources', `${sourceId}.json`), updated);
  return updated;
}

/** Tekst (en uitleesmethode) van een bestaande bron vervangen, bijv. na opnieuw uitschrijven. */
export async function replaceSourceText(projectId: string, sourceId: string, text: string, patch: Partial<Pick<Source, 'method' | 'error' | 'status'>>) {
  const source = await getSource(projectId, sourceId);
  const updated: Source = { ...source, ...patch, textLength: text.length };
  await writeFile(path.join(dir(projectId), 'sources', `${sourceId}.txt`), text, 'utf8');
  await writeJson(path.join(dir(projectId), 'sources', `${sourceId}.json`), updated);
  await touchProject(projectId);
  return updated;
}

export async function deleteSource(projectId: string, sourceId: string) {
  dir(projectId, sourceId);
  const base = path.join(dir(projectId), 'sources', sourceId);
  await Promise.all(['.json', '.txt', '.bin'].map((ext) => rm(base + ext, { force: true })));
  await touchProject(projectId);
}

// ---------- Analyses ----------

export async function listAnalyses(projectId: string): Promise<AnalysisSummary[]> {
  const items = await listJson<Analysis>(path.join(dir(projectId), 'analyses'));
  return items
    .filter((a) => a && typeof a === 'object' && (a as Analysis).flow?.steps)
    .map(({ flow, issues: _issues, bpmnXml: _xml, usage, ...rest }) => ({
      ...rest,
      costUsd: usage?.some((u) => u.costUsd !== undefined) ? usage.reduce((t, u) => t + (u.costUsd ?? 0), 0) : undefined,
      stepCount: flow.steps.filter((s) => s.kind === 'task' || s.kind === 'gateway').length,
      actorCount: flow.actors.length,
      findingCount: flow.findings.length,
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getAnalysis(projectId: string, analysisId: string) {
  dir(projectId, analysisId);
  return readJson<Analysis>(path.join(dir(projectId), 'analyses', `${analysisId}.json`));
}

export async function saveAnalysis(analysis: Analysis) {
  dir(analysis.projectId, analysis.id);
  await writeJson(path.join(dir(analysis.projectId), 'analyses', `${analysis.id}.json`), analysis);
  await touchProject(analysis.projectId);
  return analysis;
}

export async function deleteAnalysis(projectId: string, analysisId: string) {
  dir(projectId, analysisId);
  const base = path.join(dir(projectId), 'analyses', analysisId);
  await Promise.all(['.json', '.versions.json', '.chat.json'].map((ext) => rm(base + ext, { force: true })));
}

// ---------- Versies en chat (los bestand per analyse) ----------

const MAX_VERSIONS = 100;

function extraFile(projectId: string, analysisId: string, kind: 'versions' | 'chat') {
  dir(projectId, analysisId);
  return path.join(dir(projectId), 'analyses', `${analysisId}.${kind}.json`);
}

export async function listVersions(projectId: string, analysisId: string): Promise<AnalysisVersion[]> {
  try {
    return await readJson<AnalysisVersion[]>(extraFile(projectId, analysisId, 'versions'));
  } catch (e) {
    if (e instanceof NotFoundError) return [];
    throw e;
  }
}

export async function saveVersions(projectId: string, analysisId: string, versions: AnalysisVersion[]) {
  await writeJson(extraFile(projectId, analysisId, 'versions'), versions.slice(-MAX_VERSIONS));
}

export async function listChat(projectId: string, analysisId: string): Promise<ChatEntry[]> {
  try {
    return await readJson<ChatEntry[]>(extraFile(projectId, analysisId, 'chat'));
  } catch (e) {
    if (e instanceof NotFoundError) return [];
    throw e;
  }
}

export async function saveChat(projectId: string, analysisId: string, chat: ChatEntry[]) {
  await writeJson(extraFile(projectId, analysisId, 'chat'), chat.slice(-200));
}

export function newId() {
  return randomUUID();
}

/** Id van de eerst aangemaakte workspace (voor het toewijzen van oude projecten). */
export async function loadOldestWorkspaceId(): Promise<string | undefined> {
  try {
    const ws = JSON.parse(await readFile(path.join(path.dirname(ROOT), 'workspaces.json'), 'utf8')) as { id: string; createdAt: string }[];
    return [...ws].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]?.id;
  } catch {
    return undefined;
  }
}
