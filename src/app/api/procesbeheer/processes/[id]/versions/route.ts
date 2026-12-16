import { handle, json } from '@/server/http';
import { listVersions } from '@/server/registry';
import { requireWorkspace } from '@/server/registryAccess';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws, role } = await requireWorkspace();
    if (role === 'lezer') return json([]);
    return json((await listVersions(ws, id)).reverse());
  });
}
