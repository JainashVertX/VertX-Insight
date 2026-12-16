import { handle, json } from '@/server/http';
import { readHistory } from '@/server/registry';
import { requireWorkspaceEditor } from '@/server/registryAccess';

type Ctx = { params: Promise<{ id: string }> };

/** Wijzigingsgeschiedenis van één proces (incl. relaties). */
export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws } = await requireWorkspaceEditor();
    return json(await readHistory(ws, { processId: id, limit: 300 }));
  });
}
