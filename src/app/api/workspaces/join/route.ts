import { AuthError, loadWorkspaces, requireUser, saveWorkspaces, switchWorkspace } from '@/server/auth';
import { handle, json } from '@/server/http';

/** Ingelogde gebruiker accepteert een uitnodiging. Body: { code } */
export async function POST(req: Request) {
  return handle(async () => {
    const c = await requireUser();
    const code = String((await req.json()).code ?? '');
    const all = await loadWorkspaces();
    const ws = all.find((w) => w.invites.some((i) => i.code === code));
    if (!ws) throw new AuthError('Deze uitnodiging bestaat niet (meer).', 404);
    const inv = ws.invites.find((i) => i.code === code)!;
    if (!ws.members.some((m) => m.userId === c.user.id)) ws.members.push({ userId: c.user.id, role: inv.role });
    ws.invites = ws.invites.filter((i) => i.code !== code);
    await saveWorkspaces(all);
    await switchWorkspace(c, ws.id);
    return json({ ok: true });
  });
}
