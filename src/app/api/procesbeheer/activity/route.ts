import { handle, json } from '@/server/http';
import { readHistory } from '@/server/registry';
import { requireWorkspaceEditor } from '@/server/registryAccess';

/** Recente activiteit in procesbeheer (of de geschiedenis van één object: ?id=). */
export async function GET(req: Request) {
  return handle(async () => {
    const { ws } = await requireWorkspaceEditor();
    const id = new URL(req.url).searchParams.get('id') ?? undefined;
    return json(await readHistory(ws, { id, limit: id ? 200 : 150 }));
  });
}
