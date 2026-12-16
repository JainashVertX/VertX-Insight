import type { PromptSource } from './prompt';
import type { ProcessFlow } from './types';

// Tweede AI-ronde: het gegenereerde model naast de bron leggen.
// Een frisse blik vindt andere fouten dan de ronde die het model maakte.

export function buildVerifySystemPrompt(language: string): string {
  return [
    'Je bent een kritische reviewer van procesmodellen. Je controleert of een procesmodel klopt met de bron.',
    'De bron is leidend. Een model is goed als het precies weergeeft wat de bron zegt: niet meer, niet minder.',
    '',
    'Zoek naar:',
    '- "ontbreekt": een stap, beslissing, tak, lus, rol of uitkomst die in de bron staat maar niet in het model.',
    '- "niet_in_bron": iets in het model dat niet in de bron staat (verzonnen stap, rol, beslissing, verbinding of uitkomst).',
    '- "afwijking": iets wat wel in beide staat maar anders: andere volgorde, andere rol, andere tak, andere voorwaarde.',
    '',
    'Werkwijze: loop de bron regel voor regel door en controleer:',
    '- elke genummerde stap en elke regel tussen pijlen: staat die als stap in het model, in de juiste volgorde?',
    '- elk beslismoment: staat het erin, en heeft elke uitkomst uit de bron een tak met het juiste vervolg?',
    '- elke lus ("opnieuw controleren", "opnieuw beoordelen"): gaat die terug naar de juiste stap?',
    '- elke rol die de bron bij een stap noemt: klopt de rol in het model? Rollen die de bron niet noemt en die in het model',
    '  als "aanname" staan, hoef je niet te melden; die zijn al zichtbaar.',
    '- elke uitwerking elders in de bron (bijv. "specifieke logica bij ..."): zijn de stappen daarvan in het model terug te vinden?',
    '- elk alternatief dat de bron noemt ("intern of extern", "zelf maken of inkopen"): heeft het een eigen tak?',
    '- werk dat volgens de bron tegelijk loopt: staat het parallel, en niet achter elkaar?',
    '- elke review of beoordeling: staat die als activiteit, met de juiste rol, vóór het beslispunt?',
    '- bij een gesprek als bron: is wat de geïnterviewde corrigeert of tegenspreekt ook zo in het model verwerkt?',
    '',
    'Regels:',
    '- Meld alleen echte verschillen. Andere woorden voor hetzelfde zijn geen afwijking.',
    '- Notatie van het model, geen fout: rollen gemarkeerd als "(ontvangt alleen berichten)" zijn partijen zonder eigen stappen;',
    '  berichten naar rollen met eigen stappen worden niet als pijl getekend en staan in de beschrijving.',
    '- Een opsomming in de bron die in het model als beschrijving van één stap staat, is geen ontbrekende stap.',
    '- Citeer bij "ontbreekt" en "afwijking" de bron letterlijk in sourceQuote.',
    '- Verwijs met stepId naar de stap in het model waar het om gaat (het id tussen haakjes), als die er is.',
    '- impact "hoog" als het verschil de betekenis van het proces verandert, anders "normaal".',
    `- Schrijf in het ${language}.`,
    '',
    'Antwoord uitsluitend met één JSON-object, zonder uitleg of markdown:',
    '{ "findings": [ { "type": "ontbreekt | niet_in_bron | afwijking", "title": "korte titel", "description": "wat er verschilt en wat de bron zegt",',
    '  "stepId": "id of leeg", "sourceQuote": "letterlijk citaat of leeg", "impact": "hoog | normaal" } ] }',
    'Is alles in orde, antwoord dan { "findings": [] }.',
  ].join('\n');
}

/** Compacte, leesbare weergave van het model voor de reviewer. */
export function describeFlowForReview(flow: ProcessFlow): string {
  const num = new Map(flow.steps.map((s, i) => [s.id, String(i + 1).padStart(2, '0')]));
  const actor = (id?: string) => flow.actors.find((a) => a.id === id)?.name ?? '?';
  const ref = (id?: string) => (id ? `${num.get(id) ?? '?'} (${id})` : '?');
  const lines: string[] = [`Proces: ${flow.title}`, '', 'Rollen:'];
  for (const a of flow.actors) lines.push(`- ${a.name}${a.external ? ' (ontvangt alleen berichten)' : ''}`);
  lines.push('', 'Stappen:');
  for (const s of flow.steps) {
    const n = num.get(s.id);
    if (s.kind === 'start') lines.push(`${n} (${s.id}) START: ${s.label} → ${ref(s.next)}`);
    else if (s.kind === 'end') lines.push(`${n} (${s.id}) EINDE: ${s.label}`);
    else if (s.kind === 'task') {
      lines.push(`${n} (${s.id}) ${s.label} [rol: ${actor(s.actorId)}] → ${ref(s.next)}${s.sendsTo ? ` ; stuurt bericht naar ${actor(s.sendsTo)}` : ''}`);
      if (s.description) lines.push(`    beschrijving: ${s.description}`);
      if (s.assumption) lines.push(`    aanname: ${s.assumption}`);
    } else {
      lines.push(`${n} (${s.id}) BESLISSING${s.gatewayType === 'parallel' ? ' (parallel)' : ''}: ${s.question || s.label} [rol: ${actor(s.actorId)}]`);
      for (const b of s.branches ?? []) lines.push(`    - ${b.label || '(geen label)'} → ${ref(b.target)}`);
      if (s.assumption) lines.push(`    aanname: ${s.assumption}`);
    }
  }
  return lines.join('\n');
}

/** Opdracht voor de broncontrole; de bronnen staan in de (gecachte) systeeminstructie. */
export function buildVerifyTaskPrompt(flow: ProcessFlow): string {
  return ['Leg het onderstaande model naast de PRIMAIRE bronnen (zie BRONNEN) en geef je bevindingen.', '', '## MODEL', describeFlowForReview(flow)].join('\n');
}

export function buildVerifyUserPrompt(sources: PromptSource[], flow: ProcessFlow, maxChars = 150_000): string {
  let budget = maxChars;
  const parts: string[] = [];
  for (const s of sources.filter((x) => x.role === 'primair')) {
    const text = s.text.slice(0, Math.max(0, budget));
    budget -= text.length;
    parts.push(`### Bron: ${s.name}\n${text}`);
  }
  return ['## BRON', parts.join('\n\n'), '', '## MODEL', describeFlowForReview(flow)].join('\n');
}
