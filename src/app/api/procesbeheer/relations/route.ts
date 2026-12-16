import { handle, json } from '@/server/http';
import { addRelation, listRelations } from '@/server/registry';
import { requireWorkspace, requireWorkspaceEditor } from '@/server/registryAccess';

/** Alle relaties van de omgeving (bijv. voor risico → maatregel in de bibliotheek). */
export async function GET() {
  return handle(async () => {
    const { ws, role } = await requireWorkspace();
    if (role === 'lezer') return json([]);
    return json(await listRelations(ws));
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    const { ws, user } = await requireWorkspaceEditor();
    return json(await addRelation(ws, await req.json(), user.name), 201);
  });
}
