import { requireUser, type Role } from '@/server/auth';
import { handle, json } from '@/server/http';
import { removeMember, setMemberRole, workspaceView } from '@/server/workspaces';

type Ctx = { params: Promise<{ userId: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  return handle(async () => {
    const c = await requireUser();
    await setMemberRole(c, (await params).userId, (await req.json()).role as Role);
    return json(await workspaceView(await requireUser()));
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const c = await requireUser();
    await removeMember(c, (await params).userId);
    return json({ ok: true });
  });
}
