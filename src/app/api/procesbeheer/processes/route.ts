import { handle, json, requireString } from '@/server/http';
import { createProcess, listProcesses } from '@/server/registry';
import { requireWorkspace, requireWorkspaceEditor } from '@/server/registryAccess';

export async function GET() {
  return handle(async () => {
    const { ws, role } = await requireWorkspace();
    return json(await listProcesses(ws, { reader: role === 'lezer' }));
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    const { ws, user } = await requireWorkspaceEditor();
    const body = await req.json();
    const p = await createProcess(
      ws,
      {
        name: requireString(body.name, 'naam', 200),
        parentId: typeof body.parentId === 'string' ? body.parentId : null,
        description: typeof body.description === 'string' ? body.description.slice(0, 5000) : undefined,
        category: body.category,
      },
      user.name,
    );
    return json(p, 201);
  });
}
