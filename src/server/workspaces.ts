import 'server-only';
import { randomBytes, randomUUID } from 'node:crypto';
import { AuthError, loadUsers, loadWorkspaces, requireRole, ROLES, saveWorkspaces, type Current, type Role } from './auth';

// Beheer van workspaces, leden, rollen en uitnodigingen.
// eigenaar: alles; beheerder: leden en uitnodigingen beheren; lid: projecten bewerken.

export async function workspaceView(c: Current) {
  const users = await loadUsers();
  const all = await loadWorkspaces();
  return {
    current: {
      id: c.workspace.id,
      name: c.workspace.name,
      role: c.role,
      members: c.workspace.members.map((m) => {
        const u = users.find((x) => x.id === m.userId);
        return { userId: m.userId, name: u?.name ?? '(verwijderd)', email: u?.email ?? '', role: m.role, isYou: m.userId === c.user.id };
      }),
      invites: c.role === 'lid' || c.role === 'lezer' ? [] : c.workspace.invites.map(({ code, email, role, createdAt }) => ({ code, email, role, createdAt })),
    },
    mine: all.filter((w) => w.members.some((m) => m.userId === c.user.id)).map((w) => ({ id: w.id, name: w.name })),
  };
}

async function mutate(c: Current, fn: (ws: Awaited<ReturnType<typeof loadWorkspaces>>[number], all: Awaited<ReturnType<typeof loadWorkspaces>>) => void) {
  const all = await loadWorkspaces();
  const ws = all.find((w) => w.id === c.workspace.id);
  if (!ws) throw new AuthError('Workspace niet gevonden.', 404);
  fn(ws, all);
  await saveWorkspaces(all);
}

export async function renameWorkspace(c: Current, name: string) {
  requireRole(c, 'eigenaar', 'beheerder');
  if (!name.trim()) throw new AuthError('Geef een naam op.', 400);
  await mutate(c, (ws) => (ws.name = name.trim().slice(0, 100)));
}

export async function createWorkspace(c: Current, name: string) {
  const all = await loadWorkspaces();
  const ws = { id: randomUUID(), name: name.trim().slice(0, 100) || 'Nieuwe workspace', createdAt: new Date().toISOString(), members: [{ userId: c.user.id, role: 'eigenaar' as Role }], invites: [] };
  all.push(ws);
  await saveWorkspaces(all);
  return ws.id;
}

export async function setMemberRole(c: Current, userId: string, role: Role) {
  requireRole(c, 'eigenaar', 'beheerder');
  if (!ROLES.includes(role)) throw new AuthError('Onbekende rol.', 400);
  await mutate(c, (ws) => {
    const m = ws.members.find((x) => x.userId === userId);
    if (!m) throw new AuthError('Lid niet gevonden.', 404);
    if ((m.role === 'eigenaar' || role === 'eigenaar') && c.role !== 'eigenaar') throw new AuthError('Alleen een eigenaar kan eigenaren aanwijzen of wijzigen.', 403);
    if (m.role === 'eigenaar' && role !== 'eigenaar' && ws.members.filter((x) => x.role === 'eigenaar').length === 1)
      throw new AuthError('Er moet minstens één eigenaar blijven.', 400);
    m.role = role;
  });
}

export async function removeMember(c: Current, userId: string) {
  if (userId !== c.user.id) requireRole(c, 'eigenaar', 'beheerder');
  await mutate(c, (ws) => {
    const m = ws.members.find((x) => x.userId === userId);
    if (!m) throw new AuthError('Lid niet gevonden.', 404);
    if (m.role === 'eigenaar' && c.role !== 'eigenaar') throw new AuthError('Alleen een eigenaar kan een eigenaar verwijderen.', 403);
    if (m.role === 'eigenaar' && ws.members.filter((x) => x.role === 'eigenaar').length === 1) throw new AuthError('Er moet minstens één eigenaar blijven.', 400);
    ws.members = ws.members.filter((x) => x.userId !== userId);
  });
}

/** Maakt een uitnodigingscode. Bestaat de gebruiker al, dan wordt hij direct lid. */
export async function invite(c: Current, emailRaw: string, role: Role) {
  requireRole(c, 'eigenaar', 'beheerder');
  const email = emailRaw.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AuthError('Geef een geldig e-mailadres op.', 400);
  if (!ROLES.includes(role) || (role === 'eigenaar' && c.role !== 'eigenaar')) throw new AuthError('Deze rol kun je niet toekennen.', 403);
  const existing = (await loadUsers()).find((u) => u.email === email);
  let result: { added: boolean; code?: string } = { added: false };
  await mutate(c, (ws) => {
    if (existing) {
      if (ws.members.some((m) => m.userId === existing.id)) throw new AuthError('Deze persoon is al lid.', 409);
      ws.members.push({ userId: existing.id, role });
      result = { added: true };
    } else {
      const code = randomBytes(12).toString('base64url');
      ws.invites = ws.invites.filter((i) => i.email !== email);
      ws.invites.push({ code, email, role, createdAt: new Date().toISOString(), createdBy: c.user.id });
      result = { added: false, code };
    }
  });
  return result;
}

export async function revokeInvite(c: Current, code: string) {
  requireRole(c, 'eigenaar', 'beheerder');
  await mutate(c, (ws) => (ws.invites = ws.invites.filter((i) => i.code !== code)));
}
