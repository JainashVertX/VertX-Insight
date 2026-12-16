import { requireUser, switchWorkspace } from '@/server/auth';
import { handle, json } from '@/server/http';
import { createWorkspace, renameWorkspace, workspaceView } from '@/server/workspaces';

export async function GET() {
  return handle(async () => json(await workspaceView(await requireUser())));
}

/** Nieuwe workspace aanmaken en ernaartoe wisselen. Body: { name } */
export async function POST(req: Request) {
  return handle(async () => {
    const c = await requireUser();
    const id = await createWorkspace(c, String((await req.json()).name ?? ''));
    await switchWorkspace(c, id);
    return json({ id }, 201);
  });
}

/** Huidige workspace hernoemen. Body: { name } */
export async function PATCH(req: Request) {
  return handle(async () => {
    const c = await requireUser();
    await renameWorkspace(c, String((await req.json()).name ?? ''));
    return json(await workspaceView(await requireUser()));
  });
}
