import { requireEditor, requireUser } from '@/server/auth';
import { handle, json, requireString } from '@/server/http';
import { createProject, ensureTestProject, listProjects, loadOldestWorkspaceId } from '@/server/store';

export async function GET() {
  return handle(async () => {
    const c = requireEditor(await requireUser());
    // Projecten van vóór het inloggen horen bij de oudste workspace.
    const claim = (await loadOldestWorkspaceId()) === c.workspace.id;
    await ensureTestProject(c.workspace.id);
    return json(await listProjects(c.workspace.id, claim));
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    const c = requireEditor(await requireUser());
    const body = await req.json();
    return json(await createProject(requireString(body.name, 'name', 200), c.workspace.id, c.user.id), 201);
  });
}
