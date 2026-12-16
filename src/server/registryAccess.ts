import 'server-only';
import { requireEditor, requireUser } from './auth';
import { BadRequest } from './http';
import { requireProject } from './session';
import { getAnalysis } from './store';

/** Ingelogd; procesbeheer hoort bij de huidige workspace. */
export async function requireWorkspace() {
  const c = await requireUser();
  return { ...c, ws: c.workspace.id };
}

/** Ingelogd en mag bewerken in procesbeheer (geen lezer). */
export async function requireWorkspaceEditor() {
  const c = requireEditor(await requireUser());
  return { ...c, ws: c.workspace.id };
}

/** Een analyse uit Modelleren die bij de huidige workspace hoort. */
export async function requireAnalysis(projectId: unknown, analysisId: unknown) {
  if (typeof projectId !== 'string' || typeof analysisId !== 'string') throw new BadRequest('projectId en analysisId zijn verplicht.');
  const c = await requireProject(projectId);
  const analysis = await getAnalysis(projectId, analysisId);
  return { ...c, ws: c.workspace.id, analysis };
}
