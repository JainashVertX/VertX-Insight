import { FLOW_JSON_SHAPE } from './prompt';
import type { ProcessFlow } from './types';
import { describeFlowForReview } from './verify';

export type ChatMode = 'vraag' | 'challenger' | 'agent';

export const CHAT_MODES: { id: ChatMode; label: string; hint: string }[] = [
  { id: 'vraag', label: 'Vraag', hint: 'Begrijpen: vragen over het proces, de bron en het model' },
  { id: 'challenger', label: 'Challenger', hint: 'Stress-test: kritische vragen, risico’s en gaten' },
  { id: 'agent', label: 'Agent', hint: 'Wijzigingen voorstellen en na jouw akkoord doorvoeren' },
];

/** sourceText = null: de bronnen worden apart (gecachet) meegestuurd. */
export function buildChatSystemPrompt(mode: ChatMode, language: string, flow: ProcessFlow, sourceText: string | null): string {
  const base = [
    'Je bent een ervaren procesanalist die meedenkt over één procesmodel.',
    'Je krijgt de bron (de oorspronkelijke procesbeschrijving) en het huidige model.',
    'De bron is leidend: zeg het eerlijk als iets niet in de bron staat of als je iets aanneemt.',
    'Verwijs naar stappen met hun nummer en naam, bijv. "stap 07 (Afwijkende toegang beoordelen)".',
    `Antwoord in het ${language}, kort en concreet.`,
  ];
  const modeRules: Record<ChatMode, string[]> = {
    vraag: ['Modus: Vraag. Beantwoord de vraag over het proces, de bron of het model. Wijzig niets.'],
    challenger: [
      'Modus: Challenger. Stel je op als kritische reviewer die het model op de proef stelt.',
      'Zoek gaten, onduidelijke verantwoordelijkheden, ontbrekende uitzonderingen, risico’s en tegenstrijdigheden.',
      'Formuleer scherpe vragen die de gebruiker aan de proceseigenaar kan stellen. Wijzig niets.',
    ],
    agent: [
      'Modus: Agent. Je mag het model aanpassen op verzoek van de gebruiker.',
      'Pas alleen aan wat gevraagd is; laat de rest exact zoals het is (zelfde id\'s, labels, citaten en volgorde).',
      'Nieuwe stappen krijgen een nieuw, uniek id. Blijf trouw aan de bron; vul bij een aanname "assumption" in.',
      'Antwoord uitsluitend met één JSON-object, zonder markdown:',
      '{ "reply": "korte uitleg in gewone taal van wat je hebt aangepast en waarom", "flow": <het VOLLEDIGE aangepaste model> }',
      'Als je niets hoeft aan te passen (bijv. bij een vraag), geef dan "flow": null.',
      'Het model heeft deze vorm:',
      FLOW_JSON_SHAPE,
    ],
  };
  return [
    ...base,
    '',
    ...modeRules[mode],
    '',
    ...(sourceText === null ? ['(De bronnen staan bovenaan onder BRONNEN.)'] : ['## BRON', sourceText || '(geen brontekst beschikbaar)']),
    '',
    '## HUIDIG MODEL (leesbaar)',
    describeFlowForReview(flow),
    ...(mode === 'agent' ? ['', '## HUIDIG MODEL (JSON)', JSON.stringify(flow)] : []),
    '',
    '## BEVINDINGEN',
    flow.findings.length
      ? flow.findings.map((f) => `- [${f.type}${f.status && f.status !== 'open' ? `, ${f.status}` : ''}] ${f.title}: ${f.description}`).join('\n')
      : '(geen)',
  ].join('\n');
}

/** Instructie om één bevinding op te lossen met de agent. */
export function buildFixInstruction(findings: { title: string; description: string; solution?: string; stepId?: string }[]): string {
  return [
    'Voer de volgende verbetering(en) door in het model:',
    ...findings.map(
      (f, i) =>
        `${i + 1}. ${f.title}${f.stepId ? ` (stap-id ${f.stepId})` : ''}\n   Probleem: ${f.description}${f.solution ? `\n   Gewenste oplossing: ${f.solution}` : ''}`,
    ),
    'Pas alleen aan wat hiervoor nodig is.',
  ].join('\n');
}
