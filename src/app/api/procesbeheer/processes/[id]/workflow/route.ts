import { BadRequest, handle, json } from '@/server/http';
import { workflow, type WorkflowAction } from '@/server/registry';
import { requireWorkspaceEditor } from '@/server/registryAccess';
import { workspaceView } from '@/server/workspaces';

type Ctx = { params: Promise<{ id: string }> };
const ACTIONS: WorkflowAction[] = ['indienen', 'goedkeuren', 'afkeuren', 'intrekken', 'direct-vaststellen', 'depubliceren'];

/** Review en publicatie: indienen, goedkeuren, afkeuren, intrekken, direct vaststellen, depubliceren. */
export async function POST(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const c = await requireWorkspaceEditor();
    const { ws, user, role } = c;
    const body = await req.json();
    if (!ACTIONS.includes(body.action)) throw new BadRequest('Onbekende actie.');
    let reviewer: { id: string; name: string } | undefined;
    if (typeof body.reviewerId === 'string' && body.reviewerId) {
      const m = (await workspaceView(c)).current.members.find((x) => x.userId === body.reviewerId && x.role !== 'lezer');
      if (!m) throw new BadRequest('Deze reviewer is geen lid van deze omgeving (of heeft alleen leesrechten).');
      if (m.userId === user.id) throw new BadRequest('Kies iemand anders als reviewer.');
      reviewer = { id: m.userId, name: m.name };
    }
    return json(await workflow(ws, id, body.action, { id: user.id, name: user.name, role }, { reviewer, note: typeof body.note === 'string' ? body.note : undefined }));
  });
}
