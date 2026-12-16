import type { ProcessFlow, Step } from './types';

// Verschil tussen twee versies van een Flow, in begrijpelijke regels.

export interface FlowChange {
  kind: 'toegevoegd' | 'verwijderd' | 'gewijzigd';
  what: 'stap' | 'rol';
  id: string;
  label: string;
  details?: string[];
}

export function diffFlows(before: ProcessFlow, after: ProcessFlow): FlowChange[] {
  const changes: FlowChange[] = [];
  const actorName = (flow: ProcessFlow, id?: string) => flow.actors.find((a) => a.id === id)?.name ?? '—';
  const stepLabel = (flow: ProcessFlow, id?: string) => flow.steps.find((s) => s.id === id)?.label || id || '—';

  // Rollen
  const beforeActors = new Map(before.actors.map((a) => [a.id, a]));
  const afterActors = new Map(after.actors.map((a) => [a.id, a]));
  for (const a of after.actors) {
    const old = beforeActors.get(a.id);
    if (!old) changes.push({ kind: 'toegevoegd', what: 'rol', id: a.id, label: a.name });
    else {
      const details: string[] = [];
      if (old.name !== a.name) details.push(`naam: "${old.name}" → "${a.name}"`);
      if ((old.description ?? '') !== (a.description ?? '')) details.push('verantwoordelijkheden aangepast');
      if (!!old.external !== !!a.external) details.push(a.external ? 'nu extern' : 'niet meer extern');
      if (details.length) changes.push({ kind: 'gewijzigd', what: 'rol', id: a.id, label: a.name, details });
    }
  }
  for (const a of before.actors) if (!afterActors.has(a.id)) changes.push({ kind: 'verwijderd', what: 'rol', id: a.id, label: a.name });

  // Stappen
  const beforeSteps = new Map(before.steps.map((s) => [s.id, s]));
  const afterSteps = new Map(after.steps.map((s) => [s.id, s]));
  for (const s of after.steps) {
    const old = beforeSteps.get(s.id);
    if (!old) {
      changes.push({ kind: 'toegevoegd', what: 'stap', id: s.id, label: s.label || kindName(s) });
      continue;
    }
    const details: string[] = [];
    if (old.label !== s.label) details.push(`naam: "${old.label}" → "${s.label}"`);
    if (old.kind !== s.kind) details.push(`soort: ${kindName(old)} → ${kindName(s)}`);
    if (old.actorId !== s.actorId) details.push(`rol: ${actorName(before, old.actorId)} → ${actorName(after, s.actorId)}`);
    if (old.next !== s.next && (old.next || s.next)) details.push(`gaat verder op: ${stepLabel(before, old.next)} → ${stepLabel(after, s.next)}`);
    const oldBranches = (old.branches ?? []).map((b) => `${b.label}→${b.target}`).join('|');
    const newBranches = (s.branches ?? []).map((b) => `${b.label}→${b.target}`).join('|');
    if (oldBranches !== newBranches) details.push('takken aangepast');
    if ((old.description ?? '') !== (s.description ?? '')) details.push('beschrijving aangepast');
    if ((old.sendsTo ?? '') !== (s.sendsTo ?? '')) details.push(`bericht naar: ${actorName(before, old.sendsTo)} → ${actorName(after, s.sendsTo)}`);
    if ((old.sourceQuote ?? '') !== (s.sourceQuote ?? '') || (old.assumption ?? '') !== (s.assumption ?? '')) details.push('bronverwijzing aangepast');
    if (details.length) changes.push({ kind: 'gewijzigd', what: 'stap', id: s.id, label: s.label || kindName(s), details });
  }
  for (const s of before.steps) if (!afterSteps.has(s.id)) changes.push({ kind: 'verwijderd', what: 'stap', id: s.id, label: s.label || kindName(s) });

  return changes;
}

export function summarizeChanges(changes: FlowChange[]): string {
  if (changes.length === 0) return 'Geen wijzigingen';
  const count = (k: FlowChange['kind']) => changes.filter((c) => c.kind === k).length;
  return [
    count('toegevoegd') ? `${count('toegevoegd')} toegevoegd` : '',
    count('gewijzigd') ? `${count('gewijzigd')} gewijzigd` : '',
    count('verwijderd') ? `${count('verwijderd')} verwijderd` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

function kindName(s: Step) {
  return { start: 'start', task: 'activiteit', gateway: 'beslispunt', end: 'einde' }[s.kind];
}
