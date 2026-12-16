// Analyses over het hele proceshuis. Puur rekenwerk (geen netwerk), zodat het in de browser draait en te testen is.
import { buildTree, flatten } from './processTree';
import { relLabel } from './relations';
import type { LibraryObject, LibraryType, ManagedProcess, ProcessSummary, Relation } from './types';

export type FullProcess = ManagedProcess & { relations: Relation[] };

export interface Issue {
  severity: 'hoog' | 'middel' | 'laag';
  processId?: string;
  objectId?: string;
  subject: string;
  kind: string;
  message: string;
}

/** Nummering (2.1.3) en volgorde zoals in het proceshuis. */
export function ordered(processes: FullProcess[]) {
  const summaries = processes.map((p) => ({ ...p, hasModel: !!p.model }) as unknown as ProcessSummary);
  const flat = flatten(buildTree(summaries));
  const code = new Map(flat.map((n) => [n.id, n.code]));
  const depth = new Map(flat.map((n) => [n.id, n.depth]));
  const byId = new Map(processes.map((p) => [p.id, p]));
  return { list: flat.map((n) => byId.get(n.id)!), code: (id: string) => code.get(id) ?? '', depth: (id: string) => depth.get(id) ?? 0, children: (id: string) => processes.filter((p) => p.parentId === id) };
}

const tasksOf = (p: FullProcess) => p.model?.flow.steps.filter((s) => s.kind === 'task') ?? [];

/** RACI-letters per stap per rol, inclusief de afgeleide R van de lane. */
export function raciOf(p: FullProcess, lib: LibraryObject[]) {
  const out = new Map<string, Map<string, string>>(); // stepId → roleId → letter
  const known = new Set(lib.map((o) => o.id));
  for (const s of tasksOf(p)) {
    const m = new Map<string, string>();
    const lane = s.actorId ? p.links.actors[s.actorId] : undefined;
    if (lane && known.has(lane)) m.set(lane, 'R');
    for (const r of p.relations) if (r.category === 'raci' && r.stepId === s.id && r.characteristic && known.has(r.objectId)) m.set(r.objectId, r.characteristic);
    out.set(s.id, m);
  }
  return out;
}

/** Kwaliteitscontrole: wat ontbreekt of klopt niet in het proceshuis. */
export function qualityIssues(processes: FullProcess[], lib: LibraryObject[], objectRelations: Relation[], today = new Date().toISOString().slice(0, 10)): Issue[] {
  const { list, code, children } = ordered(processes);
  const ids = new Set(processes.map((p) => p.id));
  const libIds = new Set(lib.map((o) => o.id));
  const issues: Issue[] = [];
  const add = (p: FullProcess, severity: Issue['severity'], kind: string, message: string) =>
    issues.push({ severity, processId: p.id, subject: `${code(p.id)} ${p.name}`, kind, message });

  for (const p of list) {
    const leaf = !children(p.id).length;
    if (leaf && !p.model) add(p, 'middel', 'Geen procesplaat', 'Dit proces heeft geen procesplaat en geen subprocessen.');
    if (!p.owner) add(p, 'laag', 'Geen eigenaar', 'Wijs een proceseigenaar aan (Gegevens).');
    if (p.model && !p.published) add(p, 'middel', 'Niet gepubliceerd', 'Lezers zien dit proces nog niet. Bied het ter review aan.');
    if (p.published && p.changedSincePublish && p.status !== 'review') add(p, 'laag', 'Wijzigingen niet gepubliceerd', 'Er zijn wijzigingen sinds de laatste publicatie.');
    if (p.reviewDate && p.reviewDate < today) add(p, 'hoog', 'Herziening verlopen', `Gepland op ${p.reviewDate}.`);
    if (p.status === 'review' && p.review) {
      const days = Math.floor((Date.parse(today) - Date.parse(p.review.requestedAt.slice(0, 10))) / 86_400_000);
      if (days > 14) add(p, 'middel', 'Review duurt lang', `Al ${days} dagen ter review${p.review.reviewer ? ` bij ${p.review.reviewer.name}` : ''}.`);
    }
    if (p.model) {
      const lanes = p.model.flow.actors.filter((a) => !p.links.actors[a.id] || !libIds.has(p.links.actors[a.id]));
      if (lanes.length) add(p, 'laag', 'Lane zonder rol', `${lanes.map((a) => a.name).join(', ')} ${lanes.length === 1 ? 'is' : 'zijn'} niet gekoppeld aan een rol in de bibliotheek.`);
      const raci = raciOf(p, lib);
      const hasRaci = p.relations.some((r) => r.category === 'raci');
      if (hasRaci) {
        const noA = tasksOf(p).filter((s) => ![...(raci.get(s.id)?.values() ?? [])].includes('A'));
        const multiA = tasksOf(p).filter((s) => [...(raci.get(s.id)?.values() ?? [])].filter((l) => l === 'A').length > 1);
        if (noA.length) add(p, 'middel', 'Activiteit zonder A', `${noA.length} activiteit${noA.length === 1 ? '' : 'en'} zonder eindverantwoordelijke: ${noA.slice(0, 3).map((s) => s.label).join(', ')}${noA.length > 3 ? ' …' : ''}`);
        if (multiA.length) add(p, 'middel', 'Meerdere A’s', `${multiA.map((s) => s.label).join(', ')}: meer dan één eindverantwoordelijke.`);
      } else if (tasksOf(p).length) add(p, 'laag', 'Geen RACI', 'Er is nog geen RACI vastgelegd (alleen de uitvoerders uit de lanes).');
      for (const [stepId, target] of Object.entries(p.links.subprocesses))
        if (!ids.has(target)) add(p, 'middel', 'Kapotte doorklik', `Stap "${p.model.flow.steps.find((s) => s.id === stepId)?.label ?? stepId}" verwijst naar een verwijderd proces.`);
    }
  }

  // Bibliotheek
  const used = new Set<string>();
  for (const p of processes) {
    Object.values(p.links.actors).forEach((id) => used.add(id));
    Object.values(p.links.stepObjects).flat().forEach((id) => used.add(id));
    p.relations.forEach((r) => used.add(r.objectId));
  }
  objectRelations.forEach((r) => (used.add(r.objectId), r.otherObjectId && used.add(r.otherObjectId)));
  for (const o of lib) {
    if (!used.has(o.id)) issues.push({ severity: 'laag', objectId: o.id, subject: o.name, kind: 'Ongebruikt object', message: `Dit object (${o.type}) wordt in geen enkel proces gebruikt.` });
    if (o.type === 'risico' && !objectRelations.some((r) => r.category === 'beheerst' && r.objectId === o.id))
      issues.push({ severity: 'hoog', objectId: o.id, subject: o.name, kind: 'Risico zonder maatregel', message: 'Koppel een beheersmaatregel (bibliotheek → risico → Beheerst door).' });
  }
  const order = { hoog: 0, middel: 1, laag: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity]);
}

/** Rollen × processen: hoeveel activiteiten met R, A, C en I. */
export function roleMatrix(processes: FullProcess[], lib: LibraryObject[]) {
  const { list, code } = ordered(processes);
  const withModel = list.filter((p) => p.model);
  const cells = new Map<string, Map<string, Record<string, number>>>(); // roleId → processId → telling
  for (const p of withModel)
    for (const [, m] of raciOf(p, lib))
      for (const [roleId, letter] of m) {
        const row = cells.get(roleId) ?? cells.set(roleId, new Map()).get(roleId)!;
        const c = row.get(p.id) ?? row.set(p.id, { R: 0, A: 0, C: 0, I: 0 }).get(p.id)!;
        c[letter] = (c[letter] ?? 0) + 1;
      }
  const roles = lib.filter((o) => cells.has(o.id)).sort((a, b) => a.name.localeCompare(b.name, 'nl'));
  const cols = withModel.filter((p) => roles.some((r) => cells.get(r.id)!.has(p.id)));
  return { roles, processes: cols.map((p) => ({ id: p.id, name: p.name, code: code(p.id) })), cell: (roleId: string, pid: string) => cells.get(roleId)?.get(pid) };
}

export const formatCount = (c?: Record<string, number>) =>
  c
    ? (['R', 'A', 'C', 'I'] as const)
        .filter((l) => c[l])
        .map((l) => `${l}${c[l] > 1 ? `×${c[l]}` : ''}`)
        .join(' ')
    : '';

/** Objecten (bijv. systemen of documenten) × processen: in hoeveel stappen gebruikt, en hoe. */
export function objectMatrix(processes: FullProcess[], lib: LibraryObject[], types: LibraryType[]) {
  const { list, code } = ordered(processes);
  const objects = lib.filter((o) => types.includes(o.type));
  const cells = new Map<string, Map<string, { steps: Set<string>; how: Set<string> }>>();
  const put = (oid: string, pid: string, step: string | undefined, how: string) => {
    if (!objects.some((o) => o.id === oid)) return;
    const row = cells.get(oid) ?? cells.set(oid, new Map()).get(oid)!;
    const c = row.get(pid) ?? row.set(pid, { steps: new Set(), how: new Set() }).get(pid)!;
    if (step) c.steps.add(step);
    c.how.add(how);
  };
  for (const p of list) {
    for (const [sid, ids] of Object.entries(p.links.stepObjects)) for (const oid of ids) put(oid, p.id, sid, 'gebruikt');
    for (const r of p.relations) put(r.objectId, p.id, r.stepId, relLabel(r.category).toLowerCase());
    for (const [aid, oid] of Object.entries(p.links.actors)) put(oid, p.id, undefined, `lane ${p.model?.flow.actors.find((a) => a.id === aid)?.name ?? ''}`.trim());
  }
  const rows = objects.filter((o) => cells.has(o.id)).sort((a, b) => a.name.localeCompare(b.name, 'nl'));
  const cols = list.filter((p) => rows.some((o) => cells.get(o.id)!.has(p.id)));
  return {
    objects: rows,
    unused: objects.filter((o) => !cells.has(o.id)),
    processes: cols.map((p) => ({ id: p.id, name: p.name, code: code(p.id) })),
    cell: (oid: string, pid: string) => cells.get(oid)?.get(pid),
  };
}

/** Risico's met waar ze spelen en welke maatregelen ze beheersen. */
export function riskOverview(processes: FullProcess[], lib: LibraryObject[], objectRelations: Relation[]) {
  const { code } = ordered(processes);
  return lib
    .filter((o) => o.type === 'risico')
    .map((risk) => {
      const where = processes.flatMap((p) =>
        p.relations
          .filter((r) => r.objectId === risk.id)
          .map((r) => ({ processId: p.id, process: `${code(p.id)} ${p.name}`, step: r.stepId ? (p.model?.flow.steps.find((s) => s.id === r.stepId)?.label ?? '?') : 'hele proces' })),
      );
      const controls = objectRelations
        .filter((r) => r.category === 'beheerst' && r.objectId === risk.id)
        .map((r) => lib.find((o) => o.id === r.otherObjectId))
        .filter((o): o is LibraryObject => !!o);
      // Maatregelen die direct bij dezelfde processen/stappen staan tellen ook mee.
      const local = processes.flatMap((p) => p.relations.filter((r) => r.category === 'maatregel' && where.some((w) => w.processId === p.id)).map((r) => lib.find((o) => o.id === r.objectId)));
      const all = [...new Map([...controls, ...local].filter((o): o is LibraryObject => !!o).map((o) => [o.id, o])).values()];
      return { risk, where, controls: all, covered: all.length > 0 };
    })
    .sort((a, b) => Number(a.covered) - Number(b.covered) || a.risk.name.localeCompare(b.risk.name, 'nl'));
}

/** Impact van een object: alle processen en stappen waar het een rol speelt. */
export function objectImpact(processes: FullProcess[], objectId: string) {
  const { list, code } = ordered(processes);
  return list.flatMap((p) => {
    const lines: { how: string; step: string }[] = [];
    const steps = p.model?.flow.steps ?? [];
    for (const [aid, oid] of Object.entries(p.links.actors))
      if (oid === objectId)
        for (const s of steps.filter((x) => x.actorId === aid && x.kind === 'task')) lines.push({ how: 'Uitvoerder (lane)', step: s.label });
    for (const [sid, ids] of Object.entries(p.links.stepObjects)) if (ids.includes(objectId)) lines.push({ how: 'Gebruikt', step: steps.find((s) => s.id === sid)?.label ?? sid });
    for (const r of p.relations)
      if (r.objectId === objectId)
        lines.push({ how: `${relLabel(r.category)}${r.characteristic ? ` (${r.characteristic})` : ''}`, step: r.stepId ? (steps.find((s) => s.id === r.stepId)?.label ?? '?') : 'hele proces' });
    return lines.length ? [{ processId: p.id, process: `${code(p.id)} ${p.name}`, status: p.status ?? 'concept', owner: p.owner?.name, lines }] : [];
  });
}

/** Impact van een proces: wie verwijst ernaar (als subproces) en wat zit eronder. */
export function processImpact(processes: FullProcess[], processId: string) {
  const { code, children } = ordered(processes);
  const referencedBy = processes.flatMap((p) =>
    Object.entries(p.links.subprocesses)
      .filter(([, t]) => t === processId)
      .map(([sid]) => ({ processId: p.id, process: `${code(p.id)} ${p.name}`, step: p.model?.flow.steps.find((s) => s.id === sid)?.label ?? sid })),
  );
  const below: FullProcess[] = [];
  const walk = (id: string) => children(id).forEach((c) => (below.push(c), walk(c.id)));
  walk(processId);
  return { referencedBy, below: below.map((p) => ({ id: p.id, name: `${code(p.id)} ${p.name}` })) };
}
