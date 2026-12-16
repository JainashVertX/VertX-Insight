import { handle, json, requireString } from '@/server/http';
import { createObject, libraryUsage, listLibrary } from '@/server/registry';
import { requireWorkspace, requireWorkspaceEditor } from '@/server/registryAccess';

/** Alle objecten, met per object waar het gebruikt wordt. */
export async function GET() {
  return handle(async () => {
    const { ws, role } = await requireWorkspace();
    const [objects, usage] = await Promise.all([listLibrary(ws), libraryUsage(ws, { reader: role === 'lezer' })]);
    return json({ objects, usage });
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    const { ws, user } = await requireWorkspaceEditor();
    const body = await req.json();
    const o = await createObject(ws, {
      type: body.type,
      name: requireString(body.name, 'naam', 200),
      description: typeof body.description === 'string' ? body.description.slice(0, 3_000_000) : undefined,
      aliases: body.aliases,
    }, user.name);
    return json(o, 201);
  });
}
