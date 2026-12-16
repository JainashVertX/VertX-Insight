// Gedeelde hulpfuncties voor voorpagina's: vertrekpunt uit het proceshuis, nieuwe blokken, kleuren.
import type { TreeNode } from './processTree';
import { richToText } from './richtext';
import type { PortalBlock, PortalBlockType, PortalPage, PortalTheme, PortalTile } from './types';

export const uid = (prefix = 'b') => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;

/** Een voorspelbaar pictogram op basis van de naam (de AI of de gebruiker kan het aanpassen). */
export function guessIcon(name: string): string {
  const n = name.toLowerCase();
  const rules: [RegExp, string][] = [
    [/strateg|beleid|business dev/, 'doel'],
    [/governance|compliance|risico|audit|kwaliteit/, 'schild'],
    [/financ|factur|boekhoud|record to report|betal|cash/, 'munten'],
    [/duurzaam|esg|milieu/, 'blad'],
    [/innovat|product dev|concept|ontwikkel/, 'lamp'],
    [/lead|klant|customer|verkoop|sales|market/, 'mensen'],
    [/order|offerte|contract/, 'document'],
    [/plan|fulfil|produc|fabric/, 'fabriek'],
    [/inkoop|source|purchas|procure|bestel/, 'winkelwagen'],
    [/install|service|onderhoud|maintenance|repar/, 'sleutel'],
    [/logist|lever|transport|ship/, 'vrachtwagen'],
    [/hr|personeel|human|medewerk/, 'persoon'],
    [/ict|it\b|digital|applicat|systeem/, 'monitor'],
    [/facilit|gebouw|huisvest/, 'gebouw'],
    [/juridi|legal|privacy/, 'weegschaal'],
    [/master|stamgegevens|data/, 'database'],
    [/communic/, 'ballon'],
    [/operation|excellence|lean|verbeter/, 'tandwiel'],
  ];
  return rules.find(([re]) => re.test(n))?.[1] ?? 'pijlen';
}

const tileFor = (n: TreeNode, bullets: PortalTile['bullets']): PortalTile => ({
  id: uid('t'),
  title: n.name,
  subtitle: richToText(n.description).split(/[.\n]/)[0]?.slice(0, 90) || undefined,
  icon: guessIcon(n.name),
  bullets,
  link: { kind: 'proces', id: n.id },
});

/** Vertrekpunt: een complete voorpagina opgebouwd uit het proceshuis. */
export function pageFromTree(tree: TreeNode[], orgName: string, by: string): PortalPage {
  const cat = (c: string) => tree.filter((n) => (n.category ?? 'primair') === c);
  const blocks: PortalBlock[] = [
    { id: uid(), type: 'kop', title: orgName ? `Processen van ${orgName}` : 'Ons proceshuis', subtitle: 'Kies een proces om te zien hoe we werken, wie wat doet en welke systemen en documenten erbij horen.', showLogo: true, align: 'links' },
    {
      id: uid(),
      type: 'menu',
      title: 'Snel naar',
      items: [
        { id: uid('m'), label: 'Organisatie & rollen', icon: 'persoon', link: { kind: 'bibliotheek', type: 'rol' } },
        { id: uid('m'), label: 'Systemen & applicaties', icon: 'monitor', link: { kind: 'bibliotheek', type: 'systeem' } },
        { id: uid('m'), label: 'Documenten', icon: 'document', link: { kind: 'bibliotheek', type: 'document' } },
        { id: uid('m'), label: 'Externe partijen', icon: 'handdruk', link: { kind: 'bibliotheek', type: 'extern' } },
      ],
    },
  ];
  if (cat('besturend').length)
    blocks.push({ id: uid(), type: 'tegels', title: 'Besturende processen', variant: 'pictogram', tone: 'licht', tiles: cat('besturend').map((n) => tileFor(n, undefined)) });
  if (cat('primair').length)
    blocks.push({
      id: uid(),
      type: 'keten',
      title: 'Primaire processen',
      subtitle: 'Van eerste contact tot blijvende ondersteuning',
      tiles: cat('primair').map((n) => tileFor(n, 'auto')),
    });
  if (cat('ondersteunend').length)
    blocks.push({ id: uid(), type: 'tegels', title: 'Ondersteunende processen', variant: 'compact', tone: 'licht', tiles: cat('ondersteunend').map((n) => tileFor(n, undefined)) });
  if (!tree.length) blocks.push({ id: uid(), type: 'tekst', title: 'Nog geen processen', text: 'Voeg processen toe in het proceshuis; daarna kun je ze hier als tegels tonen.' });
  return { id: uid('p'), title: 'Voorpagina', isHome: true, menuPosition: 'links', blocks, updatedAt: new Date().toISOString(), updatedBy: by };
}

export function newBlock(type: PortalBlockType): PortalBlock {
  switch (type) {
    case 'kop':
      return { id: uid(), type, title: 'Titel van de pagina', subtitle: 'Korte introductie', showLogo: true, align: 'links' };
    case 'tegels':
      return { id: uid(), type, title: 'Nieuwe tegelrij', variant: 'kaart', tone: 'licht', tiles: [{ id: uid('t'), title: 'Nieuwe tegel', icon: 'pijlen' }] };
    case 'keten':
      return { id: uid(), type, title: 'Waardeketen', tiles: [{ id: uid('t'), title: 'Stap 1', icon: 'pijlen' }, { id: uid('t'), title: 'Stap 2', icon: 'pijlen' }] };
    case 'menu':
      return { id: uid(), type, title: 'Snel naar', items: [{ id: uid('m'), label: 'Rollen', icon: 'persoon', link: { kind: 'bibliotheek', type: 'rol' } }] };
    case 'tekst':
      return { id: uid(), type, title: 'Tekst', text: 'Schrijf hier een toelichting.' };
  }
}

export const BLOCK_LABELS: Record<PortalBlockType, { label: string; hint: string }> = {
  kop: { label: 'Kop', hint: 'Titel, introductie en logo' },
  tegels: { label: 'Tegelrij', hint: 'Tegels met pictogram die naar processen leiden' },
  keten: { label: 'Waardeketen', hint: 'Processen als pijlen achter elkaar' },
  menu: { label: 'Menu', hint: 'Snelkoppelingen, links of als balk' },
  tekst: { label: 'Tekst', hint: 'Vrije toelichting' },
};

// ---------- Kleuren ----------

const hex = (c: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  return m ? m[1] : '293373';
};
const rgb = (c: string) => [0, 2, 4].map((i) => parseInt(hex(c).slice(i, i + 2), 16));
export const isHex = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);

/** Lichte tint van een kleur (voor achtergronden). */
export function tint(c: string, amount = 0.88) {
  const [r, g, b] = rgb(c).map((v) => Math.round(v + (255 - v) * amount));
  return `rgb(${r}, ${g}, ${b})`;
}

/** Leesbare tekstkleur op deze achtergrond (contrast). */
export function onColor(c: string) {
  const [r, g, b] = rgb(c).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.45 ? '#1c1f33' : '#ffffff';
}

export function themeVars(t: PortalTheme): Record<string, string> {
  const fonts = {
    modern: "Inter, 'Segoe UI', system-ui, sans-serif",
    klassiek: "Georgia, 'Times New Roman', serif",
    zakelijk: "'Segoe UI', Arial, Helvetica, sans-serif",
  };
  return {
    '--p-primary': t.primary,
    '--p-on-primary': onColor(t.primary),
    '--p-primary-soft': tint(t.primary, 0.9),
    '--p-primary-tint': tint(t.primary, 0.75),
    '--p-accent': t.accent,
    '--p-on-accent': onColor(t.accent),
    '--p-surface': t.surface === 'wit' ? '#ffffff' : t.surface === 'getint' ? tint(t.primary, 0.94) : '#f6f7fa',
    '--p-radius': t.corners === 'strak' ? '4px' : '16px',
    '--p-font': fonts[t.font] ?? fonts.modern,
  };
}
