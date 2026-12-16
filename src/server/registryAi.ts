import 'server-only';
import type { ProcessFlow } from '@/core';
import type { LibraryObject, LibraryType } from '@/lib/types';
import { generateJson } from './generate';
import { matchObject } from './registry';

export interface ObjectSuggestion {
  type: LibraryType;
  name: string;
  /** Bestaand bibliotheekobject als de naam overeenkomt. */
  existingId?: string;
  stepIds: string[];
  basis?: string;
}

/**
 * Laat de AI per stap de systemen en documenten herkennen die in het model genoemd worden
 * (labels, omschrijvingen en bronnen). Bestaande namen uit de bibliotheek worden hergebruikt.
 */
export async function suggestObjects(flow: ProcessFlow, lib: LibraryObject[]): Promise<ObjectSuggestion[]> {
  const known = lib.filter((o) => o.type === 'systeem' || o.type === 'document');
  const steps = flow.steps
    .filter((s) => s.kind === 'task' || s.kind === 'gateway')
    .map((s) => ({
      id: s.id,
      label: s.label,
      ...(s.description ? { omschrijving: s.description } : {}),
      ...(s.sourceQuote ? { bron: s.sourceQuote.slice(0, 400) } : {}),
    }));
  const system = [
    'Je helpt een procesbibliotheek op te bouwen. Je krijgt de stappen van één procesmodel.',
    'Zoek per stap welke informatiesystemen/applicaties (bijv. ERP, CRM, Navision, Salesforce, Excel, SharePoint, e-mail als kanaal) en welke documenten/formulieren/rapporten (bijv. offerte, contract, factuur, aanvraagformulier, specificatie) erin gebruikt, gemaakt of gewijzigd worden.',
    'Alleen wat expliciet in het label, de omschrijving of het bronfragment genoemd wordt. Verzin niets en noem geen algemene begrippen als "informatie" of "gegevens".',
    'Gebruik exact de naam uit de bestaande bibliotheek als het om hetzelfde gaat (ook bij andere schrijfwijze).',
    'Antwoord als JSON: {"objects":[{"type":"systeem"|"document","name":"…","stepIds":["…"],"basis":"korte reden, max. 12 woorden"}]}',
  ].join('\n');
  const user = `Bestaande bibliotheek:\n${known.map((o) => `- ${o.type}: ${o.name}${o.aliases?.length ? ` (ook: ${o.aliases.join(', ')})` : ''}`).join('\n') || '(leeg)'}\n\nStappen:\n${JSON.stringify(steps, null, 1)}`;
  const answer = (await generateJson(system, user, 'bibliotheek herkennen')) as { objects?: { type?: string; name?: string; stepIds?: string[]; basis?: string }[] };

  const valid = new Set(steps.map((s) => s.id));
  const merged = new Map<string, ObjectSuggestion>();
  for (const o of answer.objects ?? []) {
    const type = o.type === 'document' ? 'document' : o.type === 'systeem' ? 'systeem' : undefined;
    const name = o.name?.trim();
    if (!type || !name) continue;
    const stepIds = (o.stepIds ?? []).filter((id) => valid.has(id));
    if (!stepIds.length) continue;
    const existing = matchObject(lib, name, [type]);
    const key = existing?.id ?? `${type}:${name.toLowerCase()}`;
    const cur = merged.get(key);
    if (cur) cur.stepIds = [...new Set([...cur.stepIds, ...stepIds])];
    else merged.set(key, { type, name: existing?.name ?? name, existingId: existing?.id, stepIds, basis: o.basis });
  }
  return [...merged.values()];
}
