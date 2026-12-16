import 'server-only';
import { randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { cookies, headers } from 'next/headers';
import { readJsonFile, writeJsonFile } from './fsutil';

// Eenvoudige, zelfstandige authenticatie voor het prototype:
// gebruikers, sessies en workspaces in JSON-bestanden onder ./data.
// Wachtwoorden met scrypt; sessie als willekeurig token in een httpOnly-cookie.
// Voor productie: vervangen door SSO (OIDC/SAML) en een database.

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, keylen: number) => Promise<Buffer>;
const DATA = path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), 'data'));
const USERS = path.join(DATA, 'users.json');
const SESSIONS = path.join(DATA, 'sessions.json');
const WORKSPACES = path.join(DATA, 'workspaces.json');
export const SESSION_COOKIE = 'vxi_session';
const SESSION_DAYS = 30;

/** lezer = alleen de voorpagina's, processen en bibliotheek bekijken (bijv. medewerkers van de klant). */
export type Role = 'eigenaar' | 'beheerder' | 'lid' | 'lezer';
export const ROLES: Role[] = ['eigenaar', 'beheerder', 'lid', 'lezer'];

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  salt: string;
  createdAt: string;
}
export type PublicUser = Omit<User, 'passwordHash' | 'salt'>;

export interface Session {
  token: string;
  userId: string;
  workspaceId: string;
  createdAt: string;
  lastSeen: string;
  userAgent: string;
}

export interface Workspace {
  id: string;
  name: string;
  createdAt: string;
  members: { userId: string; role: Role }[];
  invites: { code: string; email: string; role: Role; createdAt: string; createdBy: string }[];
}

export class AuthError extends Error {
  constructor(
    message: string,
    public status = 401,
  ) {
    super(message);
  }
}

// ---------- opslag ----------

async function load<T>(file: string, fallback: T): Promise<T> {
  return (await readJsonFile<T>(file)) ?? fallback;
}
const save = (file: string, data: unknown) => writeJsonFile(file, data);
export const loadUsers = () => load<User[]>(USERS, []);
const saveUsers = (u: User[]) => save(USERS, u);
const loadSessions = () => load<Session[]>(SESSIONS, []);
const saveSessions = (s: Session[]) => save(SESSIONS, s);
export const loadWorkspaces = () => load<Workspace[]>(WORKSPACES, []);
export const saveWorkspaces = (w: Workspace[]) => save(WORKSPACES, w);

export function publicUser(u: User): PublicUser {
  const { passwordHash: _h, salt: _s, ...rest } = u;
  return rest;
}

// ---------- wachtwoorden ----------

async function hashPassword(password: string, salt = randomBytes(16)) {
  const hash = await scrypt(password, salt, 64);
  return { passwordHash: hash.toString('hex'), salt: salt.toString('hex') };
}

async function verifyPassword(user: User, password: string) {
  const hash = await scrypt(password, Buffer.from(user.salt, 'hex'), 64);
  return timingSafeEqual(hash, Buffer.from(user.passwordHash, 'hex'));
}

export function checkPasswordStrength(pw: string) {
  if (typeof pw !== 'string' || pw.length < 10) throw new AuthError('Kies een wachtwoord van minstens 10 tekens.', 400);
}

// Eenvoudige rem op wachtwoord raden (per e-mailadres, in geheugen).
const attempts = new Map<string, { count: number; since: number }>();
function throttle(email: string) {
  const now = Date.now();
  const a = attempts.get(email);
  if (a && now - a.since < 10 * 60_000 && a.count >= 5) throw new AuthError('Te veel pogingen. Probeer het over 10 minuten opnieuw.', 429);
  if (!a || now - a.since >= 10 * 60_000) attempts.set(email, { count: 1, since: now });
  else a.count++;
}

// ---------- registreren en inloggen ----------

export async function register(input: { name: string; email: string; password: string; inviteCode?: string }) {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AuthError('Vul een naam en een geldig e-mailadres in.', 400);
  checkPasswordStrength(input.password);
  const users = await loadUsers();
  if (users.some((u) => u.email === email)) throw new AuthError('Er bestaat al een account met dit e-mailadres.', 409);
  if (input.inviteCode) {
    const inv = (await loadWorkspaces()).flatMap((w) => w.invites).find((i) => i.code === input.inviteCode);
    if (!inv) throw new AuthError('Deze uitnodiging bestaat niet (meer). Vraag een nieuwe link aan.', 400);
    if (inv.email !== email) throw new AuthError(`Deze uitnodiging is voor ${inv.email}. Gebruik dat e-mailadres.`, 400);
  }
  const user: User = { id: randomUUID(), email, name, createdAt: new Date().toISOString(), ...(await hashPassword(input.password)) };
  users.push(user);
  await saveUsers(users);

  const workspaces = await loadWorkspaces();
  let workspaceId: string;
  const invited = input.inviteCode ? workspaces.find((w) => w.invites.some((i) => i.code === input.inviteCode)) : undefined;
  if (invited) {
    const invite = invited.invites.find((i) => i.code === input.inviteCode)!;
    invited.members.push({ userId: user.id, role: invite.role });
    invited.invites = invited.invites.filter((i) => i.code !== input.inviteCode);
    workspaceId = invited.id;
  } else {
    const ws: Workspace = { id: randomUUID(), name: `Workspace van ${name}`, createdAt: new Date().toISOString(), members: [{ userId: user.id, role: 'eigenaar' }], invites: [] };
    workspaces.push(ws);
    workspaceId = ws.id;
  }
  await saveWorkspaces(workspaces);
  await createSession(user.id, workspaceId);
  return publicUser(user);
}

export async function login(emailRaw: string, password: string) {
  const email = String(emailRaw ?? '').trim().toLowerCase();
  throttle(email);
  const users = await loadUsers();
  const user = users.find((u) => u.email === email);
  if (!user || !(await verifyPassword(user, String(password ?? '')))) throw new AuthError('E-mailadres of wachtwoord klopt niet.');
  attempts.delete(email);
  const ws = (await loadWorkspaces()).find((w) => w.members.some((m) => m.userId === user.id));
  if (!ws) throw new AuthError('Je bent geen lid (meer) van een workspace.', 403);
  await createSession(user.id, ws.id);
  return publicUser(user);
}

async function createSession(userId: string, workspaceId: string) {
  const token = randomBytes(32).toString('hex');
  const now = new Date().toISOString();
  const ua = (await headers()).get('user-agent') ?? '';
  const sessions = (await loadSessions()).filter((s) => Date.now() - Date.parse(s.lastSeen) < SESSION_DAYS * 864e5);
  sessions.push({ token, userId, workspaceId, createdAt: now, lastSeen: now, userAgent: ua.slice(0, 200) });
  await saveSessions(sessions);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_DAYS * 86400,
  });
}

export async function logout() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await saveSessions((await loadSessions()).filter((s) => s.token !== token));
  jar.delete(SESSION_COOKIE);
}

// ---------- huidige gebruiker ----------

export interface Current {
  user: PublicUser;
  session: Session;
  workspace: Workspace;
  role: Role;
}

/** Huidige sessie, of null als niet ingelogd. */
export async function current(): Promise<Current | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const sessions = await loadSessions();
  const session = sessions.find((s) => s.token === token);
  if (!session || Date.now() - Date.parse(session.lastSeen) > SESSION_DAYS * 864e5) return null;
  const user = (await loadUsers()).find((u) => u.id === session.userId);
  if (!user) return null;
  const workspaces = await loadWorkspaces();
  let workspace = workspaces.find((w) => w.id === session.workspaceId && w.members.some((m) => m.userId === user.id));
  if (!workspace) workspace = workspaces.find((w) => w.members.some((m) => m.userId === user.id));
  if (!workspace) return null;
  // lastSeen hooguit elke 5 minuten bijwerken
  if (Date.now() - Date.parse(session.lastSeen) > 5 * 60_000 || session.workspaceId !== workspace.id) {
    session.lastSeen = new Date().toISOString();
    session.workspaceId = workspace.id;
    // Alleen bijhouden wanneer je voor het laatst actief was: mag een verzoek nooit laten mislukken.
    await saveSessions(sessions).catch((e) => console.warn('[auth] lastSeen niet opgeslagen:', (e as Error).message));
  }
  const role = workspace.members.find((m) => m.userId === user.id)!.role;
  return { user: publicUser(user), session, workspace, role };
}

export async function requireUser(): Promise<Current> {
  const c = await current();
  if (!c) throw new AuthError('Je bent niet ingelogd.');
  return c;
}

/** Mag bewerken (iedereen behalve lezers). */
export function requireEditor(c: Current) {
  if (c.role === 'lezer') throw new AuthError('Je hebt alleen leesrechten in deze omgeving.', 403);
  return c;
}

export function requireRole(c: Current, ...roles: Role[]) {
  if (!roles.includes(c.role)) throw new AuthError('Je hebt hier geen rechten voor.', 403);
}

// ---------- account en sessies ----------

export async function updateAccount(userId: string, patch: { name?: string; currentPassword?: string; newPassword?: string }) {
  const users = await loadUsers();
  const user = users.find((u) => u.id === userId);
  if (!user) throw new AuthError('Gebruiker niet gevonden.', 404);
  if (patch.name?.trim()) user.name = patch.name.trim().slice(0, 100);
  if (patch.newPassword) {
    if (!(await verifyPassword(user, patch.currentPassword ?? ''))) throw new AuthError('Huidig wachtwoord klopt niet.', 400);
    checkPasswordStrength(patch.newPassword);
    Object.assign(user, await hashPassword(patch.newPassword));
  }
  await saveUsers(users);
  return publicUser(user);
}

export async function listSessions(userId: string) {
  return (await loadSessions()).filter((s) => s.userId === userId);
}

/** Sessies beëindigen: één (op korte id) of alle behalve de huidige. */
export async function endSessions(userId: string, opts: { allExcept?: string; id?: string }) {
  const sessions = await loadSessions();
  await saveSessions(
    sessions.filter((s) => {
      if (s.userId !== userId) return true;
      if (opts.allExcept) return s.token === opts.allExcept;
      if (opts.id) return s.token.slice(0, 12) !== opts.id;
      return true;
    }),
  );
}

export async function switchWorkspace(c: Current, workspaceId: string) {
  const ws = (await loadWorkspaces()).find((w) => w.id === workspaceId && w.members.some((m) => m.userId === c.user.id));
  if (!ws) throw new AuthError('Geen toegang tot deze workspace.', 403);
  const sessions = await loadSessions();
  const s = sessions.find((x) => x.token === c.session.token);
  if (s) s.workspaceId = ws.id;
  await saveSessions(sessions);
}

/** Korte, veilige weergave van een sessie (token nooit volledig naar de browser). */
export function sessionView(s: Session, currentToken: string) {
  return {
    id: s.token.slice(0, 12),
    current: s.token === currentToken,
    createdAt: s.createdAt,
    lastSeen: s.lastSeen,
    device: describeUserAgent(s.userAgent),
  };
}

function describeUserAgent(ua: string) {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${browser}${os ? ` op ${os}` : ''}`;
}
