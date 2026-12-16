import { handle, json } from '@/server/http';
import { listTrash } from '@/server/registry';
import { requireWorkspaceEditor } from '@/server/registryAccess';

export async function GET() {
  return handle(async () => {
    const { ws } = await requireWorkspaceEditor();
    return json(await listTrash(ws));
  });
}
