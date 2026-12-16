import { handle, json } from '@/server/http';
import { getPortal, savePortal } from '@/server/portal';
import { listProcesses } from '@/server/registry';
import { requireWorkspace, requireWorkspaceEditor } from '@/server/registryAccess';

/** Voorpagina's en huisstijl van de huidige klantomgeving. */
export async function GET() {
  return handle(async () => {
    const { ws, workspace, role } = await requireWorkspace();
    return json({ portal: await getPortal(ws), orgName: workspace.name, canEdit: role !== 'lezer' });
  });
}

export async function PUT(req: Request) {
  return handle(async () => {
    const { ws, user } = await requireWorkspaceEditor();
    const ids = new Set((await listProcesses(ws)).map((p) => p.id));
    return json(await savePortal(ws, await req.json(), user.name, ids));
  });
}
