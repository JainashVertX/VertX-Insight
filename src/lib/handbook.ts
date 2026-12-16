// Proceshandboek: zet (een tak van) het proceshuis om naar een Word-document.
// Het opbouwen is puur (testbaar); het tekenen van de procesplaten gebeurt in de browser (zie exportHandbook).
import { imageSize, type DocBlock, type DocRun, type Handbook } from '@/core';
import { ordered, raciOf, type FullProcess } from './analysis';
import { relLabel } from './relations';
import { parseRich, richToText, type RichRun } from './richtext';
import type { LibraryObject } from './types';
import { LIBRARY_LABELS } from './types';

export interface HandbookData {
  orgName: string;
  processes: FullProcess[];
  library: LibraryObject[];
}

export interface DiagramImage {
  png: Uint8Array;
  width: number;
  height: number;
}

function b64ToBytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

const toRuns = (runs: RichRun[]): DocRun[] =>
  runs.map((r) => ({ text: r.link && r.link !== r.text ? `${r.text} (${r.link})` : r.text, bold: r.bold, italic: r.italic, underline: r.underline || !!r.link, color: r.link ? '3A3FA0' : undefined }));

/** Opgemaakte tekst → Word-blokken (koppen in de tekst worden vette regels, zodat de inhoudsopgave schoon blijft). */
export function richToDoc(html: string | undefined): DocBlock[] {
  if (!html) return [];
  const out: DocBlock[] = [];
  for (const b of parseRich(html)) {
    switch (b.type) {
      case 'h2':
      case 'h3':
      case 'h4':
        out.push({ type: 'para', runs: toRuns(b.runs).map((r) => ({ ...r, bold: true, size: b.type === 'h2' ? 26 : 23, color: '293373' })) });
        break;
      case 'p':
        out.push({ type: 'para', runs: toRuns(b.runs) });
        break;
      case 'quote':
        out.push({ type: 'para', runs: toRuns(b.runs), style: 'Quote' });
        break;
      case 'li':
        out.push({ type: 'para', runs: [{ text: b.ordered ? `${b.index}.\t` : '•\t' }, ...toRuns(b.runs)], indentCm: 0.8 + b.level * 0.6 });
        break;
      case 'table': {
        const cols = Math.max(...b.rows.map((r) => r.cells.length));
        const header = b.rows[0]?.header ? b.rows[0].cells.map((c) => c.map((r) => r.text).join('')) : Array.from({ length: cols }, () => '');
        const rows = (b.rows[0]?.header ? b.rows.slice(1) : b.rows).map((r) => Array.from({ length: cols }, (_, i) => toRuns(r.cells[i] ?? [])));
        out.push({ type: 'table', header, rows, widthsCm: Array.from({ length: cols }, () => 17 / cols) });
        break;
      }
      case 'img': {
        const m = /^data:image\/(png|jpeg|gif);base64,(.+)$/.exec(b.src);
        if (!m) {
          out.push({ type: 'para', runs: [{ text: '[afbeelding]', italic: true, color: '888888' }] });
          break;
        }
        const data = b64ToBytes(m[2]);
        const size = imageSize(data);
        if (size) out.push({ type: 'image', data, ext: size.ext, width: b.width ?? size.width, height: b.width ? Math.round((size.height * b.width) / size.width) : size.height });
        break;
      }
      case 'hr':
        out.push({ type: 'para', runs: [{ text: '' }] });
        break;
    }
  }
  return out;
}

const STATUS = { concept: 'Concept', review: 'Ter review', vastgesteld: 'Vastgesteld' } as const;

/** Bouwt het handboek voor het hele proceshuis of één proces met alles eronder. */
export function buildHandbook(data: HandbookData, opts: { rootId?: string; diagrams?: Map<string, DiagramImage>; reader?: boolean } = {}): Handbook {
  const { list, code, depth } = ordered(data.processes);
  const lib = data.library;
  const obj = (id: string) => lib.find((o) => o.id === id);
  const inScope = (id: string): boolean => {
    if (!opts.rootId) return true;
    for (let cur: string | null | undefined = id; cur; cur = data.processes.find((p) => p.id === cur)?.parentId) if (cur === opts.rootId) return true;
    return false;
  };
  const scope = list.filter((p) => inScope(p.id));
  const baseDepth = opts.rootId ? depth(opts.rootId) : 0;
  const root = opts.rootId ? data.processes.find((p) => p.id === opts.rootId) : undefined;
  const blocks: DocBlock[] = [{ type: 'toc' }];

  for (const p of scope) {
    const level = Math.min(3, depth(p.id) - baseDepth + 1) as 1 | 2 | 3;
    if (level === 1 && blocks.length > 1) blocks.push({ type: 'pagebreak' });
    blocks.push({ type: 'heading', level, text: `${code(p.id)} ${p.name}` });
    const meta = [
      !opts.reader && `Status: ${STATUS[p.status ?? 'concept']}`,
      p.published && `Publicatie ${p.published.number} (${p.published.at.slice(0, 10)})`,
      p.owner && `Eigenaar: ${p.owner.name}`,
      p.reviewDate && `Herzien vóór: ${p.reviewDate}`,
    ].filter(Boolean);
    if (meta.length) blocks.push({ type: 'para', runs: [{ text: meta.join('  ·  ') }], style: 'Meta' });
    blocks.push(...richToDoc(p.description));

    const flow = p.model?.flow;
    if (flow) {
      const img = opts.diagrams?.get(p.id);
      if (img) blocks.push({ type: 'image', data: img.png, ext: 'png', width: img.width, height: img.height, landscape: true, caption: `Procesplaat ${code(p.id)} ${p.name}` });

      const tasks = flow.steps.filter((s) => s.kind === 'task' || s.kind === 'gateway');
      if (tasks.length) {
        blocks.push({ type: 'para', runs: [{ text: 'Activiteiten', bold: true, color: '293373', size: 24 }] });
        blocks.push({
          type: 'table',
          header: ['Nr', 'Activiteit', 'Uitvoerder', 'Toelichting'],
          rows: tasks.map((s, i) => {
            const lane = flow.actors.find((a) => a.id === s.actorId);
            const role = lane && p.links.actors[lane.id] ? obj(p.links.actors[lane.id])?.name : undefined;
            const note = richToText(p.stepNotes?.[s.id]) || s.description || '';
            const sub = p.links.subprocesses[s.id];
            const subP = sub ? data.processes.find((x) => x.id === sub) : undefined;
            return [
              String(i + 1),
              [{ text: s.kind === 'gateway' ? `Beslispunt: ${s.label}` : s.label, bold: s.kind === 'gateway' }, ...(subP ? [{ text: `\n→ zie ${code(subP.id)} ${subP.name}`, italic: true, color: '3A3FA0' }] : [])],
              role ?? lane?.name ?? '—',
              note,
            ];
          }),
          widthsCm: [1, 6, 3.8, 6.2],
        });
      }

      // RACI
      if (p.relations.some((r) => r.category === 'raci')) {
        const raci = raciOf(p, lib);
        const roleIds = [...new Set([...raci.values()].flatMap((m) => [...m.keys()]))].filter((id) => obj(id));
        if (roleIds.length) {
          const w = Math.max(1.3, Math.min(2.6, 11 / roleIds.length));
          blocks.push({ type: 'para', runs: [{ text: 'RACI', bold: true, color: '293373', size: 24 }] });
          blocks.push({
            type: 'table',
            header: ['Activiteit', ...roleIds.map((id) => obj(id)!.name)],
            rows: flow.steps.filter((s) => s.kind === 'task').map((s) => [s.label, ...roleIds.map((id) => raci.get(s.id)?.get(id) ?? '')]),
            widthsCm: [17 - w * roleIds.length, ...roleIds.map(() => w)],
          });
        }
      }

      // Overige relaties
      const rels = p.relations.filter((r) => r.category !== 'raci' && obj(r.objectId));
      const used = Object.entries(p.links.stepObjects).flatMap(([sid, ids]) => ids.filter(obj).map((id) => ({ sid, id })));
      if (rels.length || used.length) {
        blocks.push({ type: 'para', runs: [{ text: 'Systemen, documenten, risico’s en overige relaties', bold: true, color: '293373', size: 24 }] });
        const stepLabel = (sid?: string) => (sid ? (flow.steps.find((s) => s.id === sid)?.label ?? '?') : 'Hele proces');
        blocks.push({
          type: 'table',
          header: ['Relatie', 'Naam', 'Soort', 'Bij'],
          rows: [
            ...rels.map((r) => [`${relLabel(r.category)}${r.characteristic ? ` (${r.characteristic})` : ''}`, obj(r.objectId)!.name, LIBRARY_LABELS[obj(r.objectId)!.type].one, stepLabel(r.stepId)]),
            ...used.map((u) => ['Gebruikt', obj(u.id)!.name, LIBRARY_LABELS[obj(u.id)!.type].one, stepLabel(u.sid)]),
          ],
          widthsCm: [3.6, 5.4, 3, 5],
        });
      }

      // Toelichtingen per stap (alleen met opmaak, die passen niet in de tabel)
      for (const s of flow.steps) {
        const html = p.stepNotes?.[s.id];
        if (html && /<(img|table|ul|ol|h[2-4])/i.test(html)) {
          blocks.push({ type: 'para', runs: [{ text: `Toelichting: ${s.label}`, bold: true }] });
          blocks.push(...richToDoc(html));
        }
      }
    }
  }

  // Bijlage: gebruikte bibliotheekobjecten met omschrijving
  const usedIds = new Set<string>();
  for (const p of scope) {
    Object.values(p.links.actors).forEach((id) => usedIds.add(id));
    Object.values(p.links.stepObjects).flat().forEach((id) => usedIds.add(id));
    p.relations.forEach((r) => usedIds.add(r.objectId));
  }
  const appendix = lib.filter((o) => usedIds.has(o.id));
  if (appendix.length) {
    blocks.push({ type: 'pagebreak' });
    blocks.push({ type: 'heading', level: 1, text: 'Bijlage: begrippen uit de bibliotheek' });
    blocks.push({
      type: 'table',
      header: ['Naam', 'Soort', 'Omschrijving'],
      rows: appendix.map((o) => [o.name, LIBRARY_LABELS[o.type].one, richToText(o.description) || '—']),
      widthsCm: [4.5, 3, 9.5],
    });
  }

  return {
    title: root ? `Proceshandboek ${code(root.id)} ${root.name}` : `Proceshandboek ${data.orgName}`,
    subtitle: data.orgName,
    meta: `Gemaakt met VertX Insight op ${new Date().toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })}${opts.reader ? ' · gepubliceerde versies' : ''}`,
    blocks,
  };
}
