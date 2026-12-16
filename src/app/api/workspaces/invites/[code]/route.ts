import { requireUser } from '@/server/auth';
import { handle, json } from '@/server/http';
import { revokeInvite } from '@/server/workspaces';

type Ctx = { params: Promise<{ code: string }> };

export async function DELETE(_req: Request, { params }: Ctx) {
  return handle(async () => {
    await revokeInvite(await requireUser(), (await params).code);
    return json({ ok: true });
  });
}
