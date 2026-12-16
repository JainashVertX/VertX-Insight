import { AuthError } from '@/server/auth';
import { handle, json } from '@/server/http';
import { purgeTrash, restoreTrash } from '@/server/registry';
import { requireWorkspaceEditor } from '@/server/registryAccess';

type Ctx = { params: Promise<{ id: string }> };

/** Herstellen uit de prullenbak. */
export async function POST(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws, user } = await requireWorkspaceEditor();
    await restoreTrash(ws, id, user.name);
    return json({ ok: true });
  });
}

/** Definitief verwijderen (alleen eigenaar of beheerder). */
export async function DELETE(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws, user, role } = await requireWorkspaceEditor();
    if (role !== 'eigenaar' && role !== 'beheerder') throw new AuthError('Alleen een eigenaar of beheerder kan definitief verwijderen.', 403);
    await purgeTrash(ws, id, user.name);
    return json({ ok: true });
  });
}
