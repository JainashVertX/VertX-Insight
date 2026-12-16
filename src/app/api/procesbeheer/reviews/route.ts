import { handle, json } from '@/server/http';
import { listProcesses, reviewsFor } from '@/server/registry';
import { requireWorkspace } from '@/server/registryAccess';

/** Processen die op mijn beoordeling wachten, en alles wat ter review staat. */
export async function GET() {
  return handle(async () => {
    const { ws, user, role } = await requireWorkspace();
    if (role === 'lezer') return json({ mine: [], all: [] });
    const [mine, all] = await Promise.all([reviewsFor(ws, { id: user.id, name: user.name, role }), listProcesses(ws)]);
    return json({ mine, all: all.filter((p) => p.status === 'review') });
  });
}
