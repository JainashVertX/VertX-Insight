import { handle, json, requireString } from '@/server/http';
import { mergeObject } from '@/server/registry';
import { requireWorkspaceEditor } from '@/server/registryAccess';

type Ctx = { params: Promise<{ id: string }> };

/** Dit object samenvoegen in een ander object (verwijzingen gaan mee, de naam wordt een alias). */
export async function POST(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { id } = await params;
    const { ws, user } = await requireWorkspaceEditor();
    const body = await req.json();
    return json(await mergeObject(ws, id, requireString(body.intoId, 'intoId', 64), user.name));
  });
}
