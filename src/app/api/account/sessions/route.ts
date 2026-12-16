import { endSessions, listSessions, requireUser, sessionView } from '@/server/auth';
import { handle, json } from '@/server/http';

export async function GET() {
  return handle(async () => {
    const c = await requireUser();
    const list = (await listSessions(c.user.id)).map((s) => sessionView(s, c.session.token));
    return json(list.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen)));
  });
}

/** ?id=<korte id> beëindigt één sessie; zonder id alle andere sessies. */
export async function DELETE(req: Request) {
  return handle(async () => {
    const c = await requireUser();
    const id = new URL(req.url).searchParams.get('id');
    await endSessions(c.user.id, id ? { id } : { allExcept: c.session.token });
    return json({ ok: true });
  });
}
