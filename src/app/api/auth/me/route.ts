import { requireUser } from '@/server/auth';
import { handle, json } from '@/server/http';

export async function GET() {
  return handle(async () => {
    const c = await requireUser();
    return json({ user: c.user, workspace: { id: c.workspace.id, name: c.workspace.name }, role: c.role });
  });
}
