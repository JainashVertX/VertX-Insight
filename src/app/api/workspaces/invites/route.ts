import { requireUser, type Role } from '@/server/auth';
import { handle, json } from '@/server/http';
import { invite } from '@/server/workspaces';

/** Body: { email, role }. Bestaande gebruiker → direct lid; anders een uitnodigingscode. */
export async function POST(req: Request) {
  return handle(async () => {
    const c = await requireUser();
    const b = await req.json();
    return json(await invite(c, String(b.email ?? ''), (b.role ?? 'lid') as Role), 201);
  });
}
