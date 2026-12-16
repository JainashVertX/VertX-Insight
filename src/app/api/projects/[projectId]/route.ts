import { handle, json, requireString } from '@/server/http';
import { requireProject } from '@/server/session';
import { deleteProject, updateProject } from '@/server/store';

type Ctx = { params: Promise<{ projectId: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => json((await requireProject((await params).projectId)).project));
}

export async function PATCH(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId } = await params;
    await requireProject(projectId);
    const body = await req.json();
    return json(await updateProject(projectId, { name: requireString(body.name, 'name', 200) }));
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId } = await params;
    await requireProject(projectId);
    await deleteProject(projectId);
    return json({ ok: true });
  });
}
