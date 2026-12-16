// Prompt voor het omzetten van bronteksten naar het Flow-tussenmodel.

export interface PromptSource {
  name: string;
  role: 'primair' | 'context';
  timeDimension?: string; // Huidig / Gewenst / Andere
  purpose?: string;
  text: string;
}

export const FLOW_JSON_SHAPE = `{
  "title": "korte procesnaam",
  "summary": "samenvatting van het proces in 3-6 zinnen",
  "actors": [
    { "id": "klantenservice", "name": "Klantenservice", "description": "verantwoordelijkheden in 1 zin", "sourceQuote": "De klantenservice registreert de klacht" },
    { "id": "klant", "name": "Klant", "description": "ontvangt alleen een bevestiging", "external": true, "sourceQuote": "De klant ontvangt een ontvangstbevestiging" }
  ],
  "steps": [
    { "id": "start-klacht", "kind": "start", "label": "Klacht ontvangen", "sourceQuote": "1. Klacht komt binnen", "next": "klacht-registreren" },
    { "id": "klacht-registreren", "kind": "task", "label": "Klacht registreren", "actorId": "klantenservice",
      "description": "Vastleggen van klantnummer, onderwerp en datum.", "sourceQuote": "2. De klantenservice registreert de klacht", "next": "complex" },
    { "id": "complex", "kind": "gateway", "gatewayType": "exclusive", "label": "Complexe klacht?", "question": "Is de klacht complex?",
      "actorId": "klantenservice", "assumption": "De bron noemt niet wie dit beoordeelt; Klantenservice aangenomen omdat de vorige stap daar ligt.",
      "sourceQuote": "BESLISMOMENT – Is de klacht complex?",
      "branches": [ { "label": "Ja", "target": "doorzetten" }, { "label": "Nee", "target": "bevestiging-sturen" } ] },
    { "id": "doorzetten", "kind": "task", "label": "Klacht doorzetten naar vakafdeling", "actorId": "klantenservice",
      "sourceQuote": "Complexe klachten worden doorgezet naar de vakafdeling", "next": "bevestiging-sturen" },
    { "id": "bevestiging-sturen", "kind": "task", "label": "Bevestiging sturen", "actorId": "klantenservice", "sendsTo": "klant",
      "sourceQuote": "De klant ontvangt een ontvangstbevestiging", "next": "einde-afgehandeld" },
    { "id": "einde-afgehandeld", "kind": "end", "label": "Klacht afgehandeld", "sourceQuote": "EINDE – klacht afgehandeld" }
  ],
  "findings": [
    { "type": "knelpunt | uitzondering | open_vraag", "title": "korte titel", "description": "uitleg", "stepId": "id van de stap of leeg",
      "sourceQuote": "letterlijk citaat uit de bron, of leeg als je het zelf afleidt", "impact": "hoog | normaal" }
  ]
}`;

export function buildSystemPrompt(language: string): string {
  return [
    'Je bent een ervaren procesanalist en BPMN 2.0-expert.',
    'Je zet bronnen (werkinstructies, procesbeschrijvingen, interviewtranscripten) om in een gestructureerd procesmodel.',
    'De bron is leidend. Het model moet precies weergeven wat de bron zegt: niet meer en niet minder.',
    '',
    'Trouw aan de bron:',
    '- Neem geen stappen, rollen, beslissingen, termijnen of verbindingen op die niet in de bron staan.',
    '- Volg de structuur van de bron. Genummerde stappen en beslismomenten worden activiteiten en beslispunten,',
    '  in dezelfde volgorde. Voeg geen stappen samen en splits ze niet op.',
    '- Een opsomming binnen één stap (bijv. "controle op: medewerker, functie, ...") is de beschrijving van die stap,',
    '  geen reeks losse activiteiten. Alleen handelingen die de bron als opeenvolging toont (met pijlen of nummers) worden aparte stappen.',
    '- Noemt de bron per situatie andere handelingen binnen een stap (bijv. per type mutatie), maak dan een beslispunt',
    '  met één tak per situatie en per tak één activiteit; zet de opsomming van die situatie in de beschrijving.',
    '- Elke regel die de bron met een pijl (↓, →) of een eigen nummer als volgende handeling toont, is een aparte stap.',
    '  Ook korte regels als "Autorisatie corrigeren." of "Correctie uitvoeren." tussen pijlen zijn eigen stappen.',
    '- Een uitwerking elders in de bron van iets dat al in het hoofdproces zit (bijv. "specifieke logica bij X")',
    '  verwerk je in die bestaande tak; maak er geen apart proces met eigen start van, tenzij de bron een eigen aanleiding noemt.',
    '  Neem de stappen van die uitwerking (de regels tussen pijlen) wel als aparte activiteiten op in die tak.',
    '  Stappen die al in het hoofdproces zitten (bijv. registreren, controleren, loggen) koppel je aan die bestaande stap',
    '  en noem je in de beschrijving, in plaats van ze dubbel op te nemen.',
    '- Noemt de bron bij een beslissing meerdere uitkomsten, dan krijgt elke uitkomst een eigen tak. Zegt de bron niet waar',
    '  een uitkomst heen gaat, laat die tak dan naar het meest logische vervolg lopen, vul "assumption" in en maak een open vraag.',
    '- Een herhaling ("opnieuw controleren", "opnieuw beoordelen") is een lus terug naar de bestaande stap.',
    '- Een aparte aanleiding (bijv. "periodieke controle naast individuele mutaties") krijgt een eigen start.',
    '- Noemt de bron alternatieve manieren om iets te doen ("dat kan bij productie, maar ook bij de leverancier",',
    '  "intern of extern"), maak dan een beslispunt met een tak per alternatief, elk met de eigen stappen en rol.',
    '- Een beoordeling of review is een eigen activiteit ("Validatie reviewen") met de rol die beoordeelt, gevolgd door',
    '  een beslispunt over de uitkomst. Zet de review niet alleen in de vraag van het beslispunt.',
    '- Zegt de bron dat werk tegelijk loopt ("tegelijkertijd", "ondertussen", "parallel aan", "loopt mee met"),',
    '  modelleer dat met een parallel beslispunt (splitsen) en een parallel beslispunt waar de takken weer samenkomen.',
    '- Afhandeling die het hoofdproces niet tegenhoudt (bijv. een factuur verwerken terwijl het werk doorgaat) zet je',
    '  niet als voorwaarde in de hoofdlijn; laat die tak parallel lopen en apart eindigen.',
    '- Twee takken van één beslispunt die naar dezelfde stap gaan zonder eigen stappen, voeg je samen tot één tak.',
    '  Is het onderscheid later nodig (bijv. veiligheidsonderdeel of niet), leg het dan op dat latere punt als beslissing vast.',
    '- Organisaties buiten de eigen organisatie (instituten, leveranciers, klanten) zijn actoren met "external": true.',
    '  Hun besluit modelleer je bij de eigen rol: een activiteit die het antwoord ontvangt/verwerkt en daarna het beslispunt.',
    '',
    'Gesprekken en interviews als bron:',
    '- Een transcript bevat vragen, samenvattingen en correcties. Alleen wat de geïnterviewde zegt of bevestigt telt.',
    '  Een samenvatting van de interviewer die wordt tegengesproken ("nee", "dat klopt niet", "eigenlijk...") neem je niet over;',
    '  de correctie wel.',
    '- Zijdelingse gesprekken, privé-opmerkingen en afspraken over het vervolg van het onderzoek horen niet in het model.',
    '- Twijfel of tegenstrijdigheid van de geïnterviewde ("ik weet niet waar dat nu gebeurt") wordt een open vraag;',
    '  kies in het model de plek die de geïnterviewde het meest waarschijnlijk noemt en vul "assumption" in.',
    '- Wensen en toekomstplannen ("straks", "het liefst zouden we") horen niet in het huidige proces, maar wel als bevinding.',
    '',
    'Bronverwijzing en aannames:',
    '- Geef bij elke stap en elke rol in "sourceQuote" een letterlijk, kort citaat (maximaal 25 woorden) uit de bron waarop het',
    '  gebaseerd is. Kopieer exact; laat weg met "..." als je iets overslaat. Geen parafrase.',
    '- Moest je iets aannemen dat niet letterlijk in de bron staat (meestal de rol), leg dat dan in één zin uit in "assumption".',
    '  Laat "assumption" weg als alles uit de bron komt.',
    '',
    'Rollen (actoren = swimlanes):',
    '- Gebruik de rollen zoals de bron ze noemt. Bedenk geen nieuwe rollen.',
    '- Noemt de bron bij een stap geen rol, kies dan de meest logische bestaande rol uit de context en vul "assumption" in.',
    '  Noemt de bron zelf een algemene term (bijv. "verantwoordelijke actor"), neem die term dan over en meld het als open vraag.',
    '- Partijen die zelf geen stappen uitvoeren maar wel iets ontvangen (bijv. de medewerker die een bevestiging krijgt)',
    '  zijn actoren met "external": true zonder eigen stappen. De activiteit die hen iets stuurt krijgt "sendsTo": <id van die actor>.',
    '',
    'Vorm:',
    '- Activiteiten: werkwoord + object, maximaal 6 woorden: "Ziekmelding registreren", niet "De ziekmelding wordt geregistreerd".',
    '- Beslispunten: "label" is een korte vraag van maximaal 5 woorden; de volledige vraag uit de bron in "question".',
    '- Taklabels zijn kort, 1 tot 4 woorden, en volgen de bron ("Ja", "Nee", "Indiensttreding").',
    '- Elke start en task heeft precies één "next". Gateways hebben "branches" met minstens 2 takken.',
    '- Gebruik "parallel" alleen als de bron zegt dat stappen tegelijk lopen; anders "exclusive".',
    '- Elk pad eindigt in een "end"-stap met de uitkomst uit de bron als label.',
    '- Id\'s zijn korte, unieke slugs (kleine letters en streepjes). Verwijs alleen naar id\'s die bestaan.',
    '- Zet de stappen in de volgorde van de bron; elk deelproces na het vorige.',
    '',
    'Bevindingen:',
    '- Noteer knelpunten (wachttijd, handwerk, één persoon als spil, dubbel werk), uitzonderingen (afwijkende routes)',
    '  en open vragen (wat de bron niet duidelijk maakt, tegenstrijdigheden, ontbrekende rollen of termijnen).',
    '- Maak voor elke aanname over een rol of verbinding ook een open vraag.',
    '- Citeer de bron letterlijk in sourceQuote als de bevinding daarop steunt; laat sourceQuote leeg als je het zelf afleidt.',
    '',
    'Als bronnen een "Huidig" (IST) en "Gewenst" (SOLL) proces beschrijven en de opdracht één ervan vraagt, modelleer alleen dat proces.',
    `Schrijf alle teksten in het ${language}; citaten blijven in de taal van de bron.`,
    '',
    'Antwoord uitsluitend met één JSON-object in exact deze vorm, zonder uitleg of markdown:',
    FLOW_JSON_SHAPE,
  ].join('\n');
}

/**
 * De brontekst(en) als vast blok. Staat vooraan in de systeeminstructie, zodat de AI-aanbieder
 * dit deel kan cachen en hergebruiken bij de broncontrole, een herhaalpoging en de chat.
 */
export function buildSourcesContext(sources: PromptSource[], maxChars = 150_000): string {
  const parts: string[] = [];
  let budget = maxChars;
  for (const s of sources) {
    const header = `### Bron (${s.role}): ${s.name}${s.timeDimension ? ` · ${s.timeDimension}` : ''}${s.purpose ? ` · ${s.purpose}` : ''}`;
    const text = s.text.slice(0, Math.max(0, budget));
    budget -= text.length;
    parts.push(`${header}\n${text}${text.length < s.text.length ? '\n[... afgekapt]' : ''}`);
    if (budget <= 0) break;
  }
  return ['## BRONNEN', 'Primaire bronnen beschrijven het proces; contextbronnen zijn alleen achtergrond.', '', parts.join('\n\n')].join('\n');
}

/** De opdracht bij de generatie; de bronnen staan in de (gecachte) systeeminstructie. */
export function buildTaskPrompt(instruction?: string): string {
  return [
    'Modelleer het proces uit de primaire bronnen (zie BRONNEN). Gebruik de contextbronnen alleen als achtergrond.',
    instruction ? `Extra instructie van de gebruiker: ${instruction}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Bronnen + opdracht in één bericht (voor aanbieders/tests zonder losse systeemblokken). */
export function buildUserPrompt(sources: PromptSource[], instruction?: string, maxChars = 150_000): string {
  return `${buildTaskPrompt(instruction)}\n\n${buildSourcesContext(sources, maxChars)}`;
}

/** Haalt het JSON-object uit een modelantwoord, ook als er tekst of ``` omheen staat. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('Het AI-antwoord bevatte geen JSON.');
  const raw = candidate.slice(start, end + 1);
  try {
    return JSON.parse(raw);
  } catch (first) {
    try {
      return JSON.parse(repairJson(raw));
    } catch {
      throw new Error(`Het AI-antwoord was geen geldige JSON (${(first as Error).message}).`);
    }
  }
}

/**
 * Repareert veelvoorkomende fouten in JSON van taalmodellen:
 * - aanhalingstekens binnen een tekst die niet ge-escaped zijn (bijv. citaten uit de bron)
 * - echte regeleinden/tabs binnen een tekst
 * - komma vóór } of ]
 * Een " binnen een tekst geldt als einde van de tekst als daarna (na spaties) , : } of ] volgt.
 */
export function repairJson(src: string): string {
  let out = '';
  let inStr = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (!inStr) {
      if (ch === '"') inStr = true;
      if (ch === ',' && /^\s*[}\]]/.test(src.slice(i + 1, i + 40))) continue; // komma vóór } of ]
      out += ch;
      // ontbrekende komma tussen elementen: } {  ] [  } "
      if ((ch === '}' || ch === ']') && /^\s*["{[]/.test(src.slice(i + 1, i + 40))) out += ',';
      continue;
    }
    if (ch === '\\') {
      out += ch + (src[i + 1] ?? '');
      i++;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < src.length && /\s/.test(src[j])) j++;
      const after = src[j];
      if (after === undefined || after === ',' || after === ':' || after === '}' || after === ']') {
        inStr = false;
        out += ch;
      } else if (after === '"' && /^"(?:[^"\\\n]|\\.)*"\s*[:,}\]]/.test(src.slice(j, j + 2000))) {
        // "a" "b"  → ontbrekende komma tussen twee teksten (niet: lege tekst "" binnen een citaat)
        inStr = false;
        out += ch + ',';
      } else out += '\\"';
      continue;
    }
    if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else out += ch;
  }
  return out;
}
