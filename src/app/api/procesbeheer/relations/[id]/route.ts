import { handle, json } from '@/server/http';
import { removeRelation } from '@/server/registry';
import { requireWorkspaceEditor } from '@/server/registryAccess';

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws, user } = await requireWorkspaceEditor();
    await removeRelation(ws, id, user.name);
    return json({ ok: true });
  });
}
