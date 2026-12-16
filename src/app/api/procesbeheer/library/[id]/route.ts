import { handle, json, requireString } from '@/server/http';
import { deleteObject, updateObject } from '@/server/registry';
import { requireWorkspaceEditor } from '@/server/registryAccess';

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws, user } = await requireWorkspaceEditor();
    const body = await req.json();
    return json(
      await updateObject(ws, id, {
        name: body.name !== undefined ? requireString(body.name, 'naam', 200) : undefined,
        description: body.description !== undefined ? String(body.description ?? '').slice(0, 3_000_000) : undefined,
        aliases: body.aliases,
        type: body.type,
      }, user.name),
    );
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws, user } = await requireWorkspaceEditor();
    await deleteObject(ws, id, user.name);
    return json({ ok: true });
  });
}
