import { BadRequest, handle, json, requireString } from '@/server/http';
import { deleteProcess, getProcess, relationsFor, updateProcess } from '@/server/registry';
import { requireWorkspace, requireWorkspaceEditor } from '@/server/registryAccess';
import { getAnalysis, getProject } from '@/server/store';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws, role } = await requireWorkspace();
    const reader = role === 'lezer';
    const p = await getProcess(ws, id, { reader });
    const relations = await relationsFor(ws, id, { reader });
    if (reader) return json({ ...p, relations, sourceChanged: false, sourceExists: false, review: undefined, published: undefined });
    // Is de analyse in Modelleren sinds het overzetten gewijzigd?
    let sourceChanged = false;
    let sourceExists = false;
    const src = p.model?.source;
    if (src) {
      try {
        const project = await getProject(src.projectId);
        if (project.workspaceId === ws) {
          const a = await getAnalysis(src.projectId, src.analysisId);
          sourceExists = true;
          sourceChanged = a.updatedAt > src.analysisUpdatedAt;
        }
      } catch {
        /* analyse bestaat niet meer */
      }
    }
    return json({ ...p, relations, sourceChanged, sourceExists });
  });
}

export async function PATCH(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws, user } = await requireWorkspaceEditor();
    const body = await req.json();
    const patch: Parameters<typeof updateProcess>[2] = {};
    if (body.name !== undefined) patch.name = requireString(body.name, 'naam', 200);
    if (body.description !== undefined) patch.description = String(body.description ?? '').slice(0, 3_000_000);
    if (body.stepNote !== undefined) {
      if (!body.stepNote || typeof body.stepNote.stepId !== 'string') throw new BadRequest('Ongeldige toelichting.');
      patch.stepNote = { stepId: body.stepNote.stepId, html: String(body.stepNote.html ?? '').slice(0, 3_000_000) };
    }
    if (body.category !== undefined) patch.category = body.category;
    if (body.parentId !== undefined) patch.parentId = typeof body.parentId === 'string' ? body.parentId : null;
    if (body.owner !== undefined)
      patch.owner =
        body.owner && typeof body.owner.id === 'string' && typeof body.owner.name === 'string' ? { id: body.owner.id.slice(0, 64), name: body.owner.name.slice(0, 120) } : null;
    if (body.reviewDate !== undefined) patch.reviewDate = typeof body.reviewDate === 'string' ? body.reviewDate : null;
    if (body.index !== undefined) {
      if (typeof body.index !== 'number') throw new BadRequest('Ongeldige positie.');
      patch.index = body.index;
    }
    if (body.links !== undefined) {
      const l = body.links;
      const rec = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
      const links: NonNullable<typeof patch.links> = {};
      if (rec(l.actors)) links.actors = Object.fromEntries(Object.entries(rec(l.actors)!).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
      if (rec(l.subprocesses)) links.subprocesses = Object.fromEntries(Object.entries(rec(l.subprocesses)!).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
      if (rec(l.stepObjects))
        links.stepObjects = Object.fromEntries(
          Object.entries(rec(l.stepObjects)!)
            .filter(([, v]) => Array.isArray(v))
            .map(([k, v]) => [k, (v as unknown[]).filter((x): x is string => typeof x === 'string')])
            .filter(([, v]) => (v as string[]).length),
        ) as Record<string, string[]>;
      patch.links = links;
    }
    return json(await updateProcess(ws, id, patch, user.name));
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws, user } = await requireWorkspaceEditor();
    await deleteProcess(ws, id, user.name);
    return json({ ok: true });
  });
}
