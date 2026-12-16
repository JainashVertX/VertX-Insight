import { BadRequest, handle, json } from '@/server/http';
import { saveDiagram } from '@/server/registry';
import { requireWorkspaceEditor } from '@/server/registryAccess';

type Ctx = { params: Promise<{ id: string }> };

/** Bewerkte procesplaat opslaan (nieuwe versie). */
export async function PUT(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws, user } = await requireWorkspaceEditor();
    const body = await req.json();
    if (typeof body.bpmnXml !== 'string') throw new BadRequest('De plaat ontbreekt.');
    const laneRoles: Record<string, string | null> = {};
    if (body.laneRoles && typeof body.laneRoles === 'object')
      for (const [k, v] of Object.entries(body.laneRoles as Record<string, unknown>)) if (typeof v === 'string' || v === null) laneRoles[k] = v;
    const r = await saveDiagram(ws, id, { bpmnXml: body.bpmnXml, note: typeof body.note === 'string' ? body.note : undefined, laneRoles }, user.name);
    return json({ version: r.process.model?.version, warnings: r.warnings, removed: r.removed });
  });
}
