import { requireUser, switchWorkspace } from '@/server/auth';
import { handle, json } from '@/server/http';

export async function POST(req: Request) {
  return handle(async () => {
    await switchWorkspace(await requireUser(), String((await req.json()).workspaceId ?? ''));
    return json({ ok: true });
  });
}
