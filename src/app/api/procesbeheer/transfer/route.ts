import type { LibraryType } from '@/lib/types';
import { LIBRARY_TYPES } from '@/lib/types';
import { BadRequest, handle, json, requireString } from '@/server/http';
import { findBySource, getProcess, listLibrary, listProcesses, matchObject, transferModel } from '@/server/registry';
import { requireAnalysis } from '@/server/registryAccess';

/** Alles wat het overzet-venster nodig heeft: bestaand proces, proceshuis, bibliotheek en automatische koppelingen. */
export async function GET(req: Request) {
  return handle(async () => {
    const url = new URL(req.url);
    const { ws, analysis } = await requireAnalysis(url.searchParams.get('projectId'), url.searchParams.get('analysisId'));
    const [existing, processes, library] = await Promise.all([findBySource(ws, analysis.id), listProcesses(ws), listLibrary(ws)]);
    // Lanes automatisch koppelen: eerst zoals bij de vorige overzetting, anders op naam.
    const previous = existing ? (await getProcess(ws, existing.id)).links.actors : {};
    const actorMatches: Record<string, string | undefined> = {};
    for (const a of analysis.flow.actors) {
      const prev = previous[a.id];
      actorMatches[a.id] = (prev && library.some((o) => o.id === prev) ? prev : undefined) ?? matchObject(library, a.name, a.external ? ['extern', 'afdeling'] : ['rol', 'afdeling'])?.id;
    }
    const previousSteps = existing ? (await getProcess(ws, existing.id)).links.stepObjects : {};
    return json({
      analysis: {
        id: analysis.id,
        title: analysis.flow.title || analysis.title,
        actors: analysis.flow.actors,
        steps: analysis.flow.steps.filter((s) => s.kind === 'task' || s.kind === 'gateway').map((s) => ({ id: s.id, label: s.label })),
      },
      existing,
      processes,
      library,
      actorMatches,
      previousSteps,
    });
  });
}

type Ref = string | { new: LibraryType; name: string };
const isType = (t: unknown): t is LibraryType => LIBRARY_TYPES.includes(t as LibraryType);
function ref(v: unknown): Ref | undefined {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && isType((v as { new?: unknown }).new) && typeof (v as { name?: unknown }).name === 'string')
    return { new: (v as { new: LibraryType }).new, name: String((v as { name: string }).name).trim().slice(0, 200) };
  return undefined;
}

export async function POST(req: Request) {
  return handle(async () => {
    const body = await req.json();
    const { ws, user, project, analysis } = await requireAnalysis(body.projectId, body.analysisId);
    if (!analysis.flow?.steps?.length) throw new BadRequest('Deze analyse heeft geen model om over te zetten.');
    const actors: Record<string, Ref> = {};
    for (const [k, v] of Object.entries((body.actors ?? {}) as Record<string, unknown>)) {
      const r = ref(v) ?? (v && typeof v === 'object' && isType((v as { new?: unknown }).new) ? { new: (v as { new: LibraryType }).new, name: '' } : undefined);
      if (r) actors[k] = typeof r === 'string' ? r : r.name ? r : { new: r.new, name: analysis.flow.actors.find((a) => a.id === k)?.name ?? k };
    }
    const stepObjects: Record<string, Ref[]> = {};
    for (const [k, v] of Object.entries((body.stepObjects ?? {}) as Record<string, unknown>))
      if (Array.isArray(v)) stepObjects[k] = v.map(ref).filter((x): x is Ref => !!x && (typeof x === 'string' || !!x.name));
    const p = await transferModel(
      ws,
      {
        processId: typeof body.processId === 'string' ? body.processId : undefined,
        parentId: typeof body.parentId === 'string' ? body.parentId : null,
        name: requireString(body.name, 'naam', 200),
        category: body.category,
        note: typeof body.note === 'string' ? body.note.slice(0, 1000) : undefined,
        flow: analysis.flow,
        bpmnXml: analysis.bpmnXml,
        source: { projectId: project.id, analysisId: analysis.id, projectName: project.name, analysisTitle: analysis.title, analysisUpdatedAt: analysis.updatedAt },
        actors,
        stepObjects,
      },
      user.name,
    );
    return json({ id: p.id, version: p.model?.version }, 201);
  });
}
