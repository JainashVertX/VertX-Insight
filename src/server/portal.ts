import 'server-only';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { ICONS } from '@/lib/icons';
import { isHex, uid } from '@/lib/portalDefaults';
import { richToText } from '@/lib/richtext';
import type { Portal, PortalBlock, PortalLink, PortalPage, PortalTheme, PortalTile, ProcessSummary } from '@/lib/types';
import { DEFAULT_THEME, LIBRARY_TYPES } from '@/lib/types';
import { readJsonFile, writeJsonFile } from './fsutil';
import { BadRequest } from './http';

// Voorpagina's per klantomgeving: data/procesbeheer/<workspace>/portal.json (+ portal.history.json).

const ROOT = path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), 'data'), 'procesbeheer');
const dir = (ws: string) => {
  if (!/^[\w-]{1,64}$/.test(ws)) throw new BadRequest('Ongeldige omgeving.');
  return path.join(ROOT, ws);
};

export async function getPortal(ws: string): Promise<Portal> {
  return (await readJsonFile<Portal>(path.join(dir(ws), 'portal.json'))) ?? { theme: { ...DEFAULT_THEME }, pages: [] };
}

export async function savePortal(ws: string, input: unknown, by: string, processIds: Set<string>): Promise<Portal> {
  const portal = sanitizePortal(input, by, processIds);
  await mkdir(dir(ws), { recursive: true });
  const prev = await readJsonFile<Portal>(path.join(dir(ws), 'portal.json'));
  if (prev) {
    const hist = (await readJsonFile<{ at: string; portal: Portal }[]>(path.join(dir(ws), 'portal.history.json'))) ?? [];
    hist.push({ at: new Date().toISOString(), portal: prev });
    await writeJsonFile(path.join(dir(ws), 'portal.history.json'), hist.slice(-20));
  }
  await writeJsonFile(path.join(dir(ws), 'portal.json'), portal);
  return portal;
}

// ---------------- Controle van wat de browser (of de AI) aanlevert ----------------

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const opt = (v: unknown, max: number) => str(v, max) || undefined;
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const id = (v: unknown, prefix: string) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : uid(prefix));
const arr = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max) : []);

function link(v: unknown, processIds: Set<string>, pageIds: Set<string>): PortalLink | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const l = v as Record<string, unknown>;
  if (l.kind === 'proces' && typeof l.id === 'string' && processIds.has(l.id)) return { kind: 'proces', id: l.id };
  if (l.kind === 'pagina' && typeof l.id === 'string' && pageIds.has(l.id)) return { kind: 'pagina', id: l.id };
  if (l.kind === 'bibliotheek' && LIBRARY_TYPES.includes(l.type as never)) return { kind: 'bibliotheek', type: l.type as never };
  if (l.kind === 'url' && typeof l.url === 'string' && /^https?:\/\/[^\s]{3,500}$/i.test(l.url.trim())) return { kind: 'url', url: l.url.trim() };
  return undefined;
}

const icon = (v: unknown) => (typeof v === 'string' && ICONS[v] ? v : undefined);

function tile(v: unknown, processIds: Set<string>, pageIds: Set<string>): PortalTile | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const t = v as Record<string, unknown>;
  const title = str(t.title, 120);
  if (!title) return undefined;
  const bullets = t.bullets === 'auto' ? 'auto' : Array.isArray(t.bullets) ? arr(t.bullets, 12).map((b) => str(b, 120)).filter(Boolean) : undefined;
  return { id: id(t.id, 't'), title, subtitle: opt(t.subtitle, 200), icon: icon(t.icon), bullets: Array.isArray(bullets) && !bullets.length ? undefined : bullets, link: link(t.link, processIds, pageIds) };
}

function block(v: unknown, processIds: Set<string>, pageIds: Set<string>): PortalBlock | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const b = v as Record<string, unknown>;
  const bid = id(b.id, 'b');
  const tiles = () => arr(b.tiles, 24).map((t) => tile(t, processIds, pageIds)).filter((t): t is PortalTile => !!t);
  switch (b.type) {
    case 'kop':
      return { id: bid, type: 'kop', title: str(b.title, 160) || 'Titel', subtitle: opt(b.subtitle, 500), showLogo: b.showLogo !== false, align: pick(b.align, ['links', 'midden'] as const, 'links') };
    case 'tegels':
      return {
        id: bid,
        type: 'tegels',
        title: opt(b.title, 160),
        subtitle: opt(b.subtitle, 300),
        variant: pick(b.variant, ['kaart', 'pictogram', 'compact'] as const, 'kaart'),
        tone: pick(b.tone, ['licht', 'kleur'] as const, 'licht'),
        tiles: tiles(),
      };
    case 'keten':
      return { id: bid, type: 'keten', title: opt(b.title, 160), subtitle: opt(b.subtitle, 300), tiles: tiles() };
    case 'menu':
      return {
        id: bid,
        type: 'menu',
        title: opt(b.title, 120),
        items: arr(b.items, 20)
          .map((m) => {
            const x = (m ?? {}) as Record<string, unknown>;
            const label = str(x.label, 80);
            return label ? { id: id(x.id, 'm'), label, icon: icon(x.icon), link: link(x.link, processIds, pageIds) } : undefined;
          })
          .filter((m): m is NonNullable<typeof m> => !!m),
      };
    case 'tekst':
      return { id: bid, type: 'tekst', title: opt(b.title, 160), text: str(b.text, 4000) };
  }
  return undefined;
}

export function sanitizePage(v: unknown, by: string, processIds: Set<string>, pageIds: Set<string>): PortalPage {
  const p = (v ?? {}) as Record<string, unknown>;
  return {
    id: id(p.id, 'p'),
    title: str(p.title, 120) || 'Pagina',
    isHome: p.isHome === true,
    menuPosition: pick(p.menuPosition, ['links', 'boven'] as const, 'links'),
    blocks: arr(p.blocks, 40).map((b) => block(b, processIds, pageIds)).filter((b): b is PortalBlock => !!b),
    updatedAt: new Date().toISOString(),
    updatedBy: by,
  };
}

function sanitizeTheme(v: unknown): PortalTheme {
  const t = (v ?? {}) as Record<string, unknown>;
  let logo: string | undefined;
  if (typeof t.logo === 'string' && t.logo) {
    if (!/^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(t.logo)) throw new BadRequest('Het logo moet een afbeelding zijn (png, jpg, svg of webp).');
    if (t.logo.length > 420_000) throw new BadRequest('Het logo is te groot (max. ongeveer 300 kB).');
    // SVG met scripts weigeren.
    if (t.logo.startsWith('data:image/svg+xml')) {
      const svg = Buffer.from(t.logo.split(',')[1], 'base64').toString('utf8');
      if (/<script|on\w+\s*=|javascript:|<foreignObject/i.test(svg)) throw new BadRequest('Dit SVG-logo bevat scripts en wordt niet geaccepteerd.');
    }
    logo = t.logo;
  }
  return {
    logo,
    primary: isHex(t.primary) ? t.primary : DEFAULT_THEME.primary,
    accent: isHex(t.accent) ? t.accent : DEFAULT_THEME.accent,
    surface: pick(t.surface, ['wit', 'licht', 'getint'] as const, DEFAULT_THEME.surface),
    corners: pick(t.corners, ['rond', 'strak'] as const, DEFAULT_THEME.corners),
    font: pick(t.font, ['modern', 'klassiek', 'zakelijk'] as const, DEFAULT_THEME.font),
  };
}

export function sanitizePortal(v: unknown, by: string, processIds: Set<string>): Portal {
  const p = (v ?? {}) as Record<string, unknown>;
  const rawPages = arr(p.pages, 30);
  const pageIds = new Set(rawPages.map((x) => (x as { id?: unknown })?.id).filter((x): x is string => typeof x === 'string'));
  const pages = rawPages.map((x) => sanitizePage(x, by, processIds, pageIds));
  // Precies één startpagina.
  const home = pages.findIndex((x) => x.isHome);
  pages.forEach((x, i) => (x.isHome = i === (home >= 0 ? home : 0)));
  return { theme: sanitizeTheme(p.theme), pages };
}

// ---------------- AI ----------------

/** Wat de AI over het proceshuis te zien krijgt. */
export function describeTree(list: ProcessSummary[]) {
  const children = (pid: string | null) => list.filter((x) => (x.parentId ?? null) === pid).sort((a, b) => a.order - b.order);
  const walk = (pid: string | null, depth: number): string[] =>
    children(pid).flatMap((p) => [
      `${'  '.repeat(depth)}- id=${p.id} | ${p.name}${depth === 0 ? ` | categorie=${p.category ?? 'primair'}` : ''}${p.description ? ` | ${richToText(p.description).slice(0, 160).replace(/\s+/g, ' ')}` : ''}`,
      ...(depth < 2 ? walk(p.id, depth + 1) : []),
    ]);
  return walk(null, 0).join('\n');
}

export function portalSystemPrompt() {
  const icons = Object.entries(ICONS)
    .map(([k, v]) => `${k} (${v.label})`)
    .join(', ');
  return [
    'Je ontwerpt een moderne, overzichtelijke voorpagina (portaal) voor het proceshuis van een organisatie. Medewerkers gebruiken die pagina om snel bij het juiste proces te komen.',
    'Een pagina bestaat uit blokken. Beschikbare bloktypes (JSON):',
    '- {"type":"kop","title":"…","subtitle":"…","showLogo":true,"align":"links"|"midden"}',
    '- {"type":"tegels","title":"…","subtitle":"…","variant":"kaart"|"pictogram"|"compact","tone":"licht"|"kleur","tiles":[TEGEL…]}',
    '- {"type":"keten","title":"…","subtitle":"…","tiles":[TEGEL…]}  (waardeketen: tegels als pijlen achter elkaar; ideaal voor primaire processen)',
    '- {"type":"menu","title":"…","items":[{"label":"…","icon":"…","link":LINK}]}  (snelkoppelingen; staat naast of boven de inhoud)',
    '- {"type":"tekst","title":"…","text":"…"}',
    'TEGEL = {"title":"…","subtitle":"korte omschrijving, max. 8 woorden","icon":"…","bullets":"auto" | ["…"] (optioneel),"link":LINK}',
    'LINK = {"kind":"proces","id":"<id uit het proceshuis>"} | {"kind":"bibliotheek","type":"rol"|"extern"|"systeem"|"document"|"afdeling"} | {"kind":"url","url":"https://…"}',
    '"bullets":"auto" toont de subprocessen van het gekoppelde proces (blijft vanzelf actueel) — gebruik dat in plaats van ze over te typen.',
    `Pictogrammen (gebruik alleen deze namen): ${icons}`,
    'Regels:',
    '- Koppel tegels altijd aan een bestaand proces-id als er een passend proces is. Verzin geen proces-id’s.',
    '- Gebruik de echte procesnamen; omschrijvingen kort, concreet en in de taal van de gebruiker (standaard Nederlands).',
    '- Een goede standaardopbouw: kop → (menu) → besturende processen als pictogramtegels → primaire processen als waardeketen met bullets "auto" → ondersteunende processen als compacte tegels. Wijk af als de gebruiker iets anders vraagt.',
    '- Geen kleuren of lettertypes: die stelt de gebruiker zelf in.',
    'Antwoord alleen met JSON: {"title":"…","menuPosition":"links"|"boven","blocks":[…]}',
  ].join('\n');
}
