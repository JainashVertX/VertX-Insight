import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractJson, flowToBpmnXml, layoutFlow, mockFlow, normalizeFlow, prepareForDiagram } from '../src/core';

const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'klachtafhandeling.json'), 'utf8'));

test('een geldige flow komt ongewijzigd en zonder fouten door de normalisatie', () => {
  const { flow, issues } = normalizeFlow(fixture);
  assert.equal(issues.filter((i) => i.level === 'error').length, 0);
  assert.equal(flow.steps.length, fixture.steps.length);
  // idempotent
  const again = normalizeFlow(flow);
  assert.deepEqual(again.flow, flow);
  assert.equal(again.issues.length, 0);
});

test('rommelige AI-output wordt gerepareerd', () => {
  const { flow, issues } = normalizeFlow({
    title: 'Test',
    actors: [{ name: 'Aanvrager' }],
    steps: [
      { id: 'A', type: 'task', label: 'Aanvraag indienen', actor: 'Aanvrager' }, // geen next, actor op naam
      { id: 'B', kind: 'decision', label: 'Compleet?', actor: 'Beoordelaar', branches: [{ label: 'Ja', target: 'C' }, { label: 'Nee', target: 'X' }] },
      { id: 'C', kind: 'task', label: 'Beoordelen', next: 'bestaat-niet' },
    ],
  });
  const ids = new Set(flow.steps.map((s) => s.id));
  assert.ok(flow.steps.some((s) => s.kind === 'start'), 'start toegevoegd');
  assert.ok(flow.steps.some((s) => s.kind === 'end'), 'einde toegevoegd');
  assert.ok(flow.actors.some((a) => a.name === 'Beoordelaar'), 'onbekende actor toegevoegd');
  for (const s of flow.steps) {
    if (s.next) assert.ok(ids.has(s.next), `next van ${s.id} bestaat`);
    for (const b of s.branches ?? []) assert.ok(ids.has(b.target), `tak van ${s.id} bestaat`);
    if (s.kind === 'task' || s.kind === 'gateway') assert.ok(s.actorId, `${s.id} heeft actor`);
  }
  assert.ok(issues.length >= 3);
});

test('layout: elke stap ligt binnen zijn lane en elke verbinding heeft punten', () => {
  const { flow } = normalizeFlow(fixture);
  const layout = layoutFlow(flow);
  assert.equal(layout.lanes.length, flow.actors.length);
  for (const s of flow.steps) {
    const box = layout.shapes[s.id];
    assert.ok(box, `vorm voor ${s.id}`);
    if (s.actorId) {
      const lane = layout.lanes.find((l) => l.actorId === s.actorId)!;
      assert.ok(box.y >= lane.bounds.y && box.y + box.height <= lane.bounds.y + lane.bounds.height, `${s.id} in lane`);
    }
  }
  // geen overlappende vormen
  const boxes = Object.entries(layout.shapes);
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i][1], boxes[j][1]];
      const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      assert.ok(!overlap, `${boxes[i][0]} overlapt ${boxes[j][0]}`);
    }
  for (const e of layout.edges) assert.ok(e.waypoints.length >= 2);
});

test('BPMN-XML is welgevormd en verwijst naar bestaande elementen', () => {
  const { flow } = normalizeFlow(fixture);
  const xml = flowToBpmnXml(flow);
  assertWellFormed(xml);
  const ids = new Set([...xml.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
  for (const m of xml.matchAll(/(?:sourceRef|targetRef|bpmnElement|processRef)="([^"]+)"/g)) {
    assert.ok(ids.has(m[1]), `verwijzing ${m[1]} bestaat`);
  }
  for (const m of xml.matchAll(/<bpmn:(?:incoming|outgoing|flowNodeRef)>([^<]+)</g)) assert.ok(ids.has(m[1]));
  assert.equal((xml.match(/<bpmn:sequenceFlow /g) ?? []).length, layoutFlow(prepareForDiagram(flow)).edges.length);
  // 'antwoord' en 'onderzoeken' hebben twee inkomende pijlen → samenvoeg-gateways
  assert.match(xml, /id="Gateway_samenvoegen-antwoord"/);
  assert.match(xml, /id="Gateway_samenvoegen-onderzoeken"/);
  assert.match(xml, /<bpmn:exclusiveGateway/);
  assert.match(xml, /<bpmn:lane id="Lane_klant" name="Klant">/);
});

test('speciale tekens worden ge-escaped', () => {
  const { flow } = normalizeFlow({ title: 'R&D <test> "x"', actors: [{ name: 'A & B' }], steps: [{ kind: 'task', label: 'Kosten < € 500 & "akkoord"', actorId: 'A & B' }] });
  const xml = flowToBpmnXml(flow);
  assertWellFormed(xml);
  assert.match(xml, /R&amp;D &lt;test&gt; &quot;x&quot;/);
});

test('mock-generator levert een bruikbare flow', () => {
  const raw = mockFlow([
    { name: 'werkinstructie.txt', role: 'primair', text: '1. Medewerker: Formulier invullen\n2. Formulier compleet?\n3. Manager: Formulier goedkeuren\n4. Administratie: Verwerken in systeem' },
  ]);
  const { flow, issues } = normalizeFlow(raw);
  assert.equal(issues.filter((i) => i.level === 'error').length, 0);
  assert.deepEqual(flow.actors.map((a) => a.name), ['Medewerker', 'Manager', 'Administratie']);
  assert.ok(flow.steps.some((s) => s.kind === 'gateway'));
  assertWellFormed(flowToBpmnXml(flow));
});

test('JSON wordt uit een antwoord met codeblok gehaald', () => {
  assert.deepEqual(extractJson('Hier is het:\n```json\n{"a": 1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('{"a": {"b": 2}}'), { a: { b: 2 } });
  assert.throws(() => extractJson('geen json'));
});

/** Minimale controle: tags in balans en goed genest. */
function assertWellFormed(xml: string) {
  const stack: string[] = [];
  const body = xml.replace(/^<\?xml[^>]*\?>/, '');
  for (const m of body.matchAll(/<(\/?)([A-Za-z][\w:.-]*)([^>]*?)(\/?)>/g)) {
    const [, close, name, , self] = m;
    if (self) continue;
    if (close) assert.equal(stack.pop(), name, `sluittag ${name}`);
    else stack.push(name);
  }
  assert.equal(stack.length, 0, 'alle tags gesloten');
  assert.ok(!/&(?!amp;|lt;|gt;|quot;|#10;)/.test(xml), 'geen losse &');
}

test('grote willekeurige flows: geen crash, geen overlap, geldige XML', () => {
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let run = 0; run < 12; run++) {
    const n = 10 + Math.floor(rnd() * 50);
    const actors = Array.from({ length: 1 + Math.floor(rnd() * 8) }, (_, i) => ({ id: `a${i}`, name: `Actor ${i}` }));
    const steps: Record<string, unknown>[] = [{ id: 's0', kind: 'start', label: 'Start', next: 's1' }];
    for (let i = 1; i < n; i++) {
      const actorId = actors[Math.floor(rnd() * actors.length)].id;
      const pick = () => `s${Math.max(1, Math.min(n, Math.floor(rnd() * (n + 1))))}`;
      if (rnd() < 0.25) steps.push({ id: `s${i}`, kind: 'gateway', label: `B${i}?`, actorId, branches: [{ label: 'Ja', target: `s${i + 1}` }, { label: 'Nee', target: pick() }] });
      else steps.push({ id: `s${i}`, kind: 'task', label: `Taak ${i}`, actorId, next: rnd() < 0.85 ? `s${i + 1}` : pick() });
    }
    steps.push({ id: `s${n}`, kind: 'end', label: 'Einde' });
    const { flow } = normalizeFlow({ title: `Run ${run}`, actors, steps });
    const layout = layoutFlow(flow);
    const boxes = Object.values(layout.shapes);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        assert.ok(!(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height), `overlap in run ${run}`);
      }
    assertWellFormed(flowToBpmnXml(flow));
  }
});

test('externe partij zonder stappen wordt een ingeklapte pool met berichtstroom', () => {
  const { flow } = normalizeFlow({
    title: 'Bericht',
    actors: [{ id: 'hr', name: 'HR' }, { id: 'mw', name: 'Medewerker', external: true }, { id: 'leeg', name: 'Ongebruikt' }],
    steps: [
      { id: 'start', kind: 'start', label: 'Start', next: 'a' },
      { id: 'a', kind: 'task', label: 'Bevestiging sturen', actorId: 'hr', sendsTo: 'Medewerker', next: 'einde' },
      { id: 'einde', kind: 'end', label: 'Klaar' },
    ],
  });
  assert.equal(flow.steps[1].sendsTo, 'mw');
  const layout = layoutFlow(flow);
  assert.deepEqual(layout.lanes.map((l) => l.name), ['HR'], 'alleen lanes voor rollen met stappen');
  assert.deepEqual(layout.blackBoxes.map((b) => b.name), ['Medewerker']);
  const xml = flowToBpmnXml(flow);
  assertWellFormed(xml);
  assert.match(xml, /<bpmn:messageFlow id="MessageFlow_[^"]+" sourceRef="Activity_a" targetRef="Participant_mw" \/>/);
});

test('citaten worden gecontroleerd tegen de brontekst', async () => {
  const { checkQuotes, quoteInSource, normalizeForMatch, sourceCoverage } = await import('../src/core');
  const bron = 'BESLISMOMENT 2 – Zijn HR- en aanvraaggegevens volledig en consistent?\n•\taccount aanmaken;\n•\tmailbox activeren;';
  const hay = normalizeForMatch(bron);
  assert.ok(quoteInSource('Zijn HR- en aanvraaggegevens volledig en consistent?', hay));
  assert.ok(quoteInSource('account aanmaken; mailbox activeren', hay), 'opsommingstekens en regeleindes tellen niet');
  assert.ok(quoteInSource('BESLISMOMENT 2 ... volledig en consistent', hay), 'weglating met ...');
  assert.ok(!quoteInSource('De gegevens worden gecontroleerd', hay), 'parafrase telt niet');
  const { flow } = normalizeFlow({
    title: 't',
    actors: [{ id: 'a', name: 'A' }],
    steps: [
      { id: 's', kind: 'start', label: 'Start', next: 'x' },
      { id: 'x', kind: 'task', label: 'Account aanmaken', actorId: 'a', sourceQuote: 'account aanmaken', next: 'y' },
      { id: 'y', kind: 'task', label: 'Verzonnen', actorId: 'a', sourceQuote: 'dit staat er niet', assumption: 'Rol aangenomen', next: 'z' },
      { id: 'z', kind: 'task', label: 'Zonder bron', actorId: 'a', next: 'e' },
      { id: 'e', kind: 'end', label: 'Einde' },
    ],
  });
  const checked = checkQuotes(flow, [bron]);
  assert.equal(checked.flow.steps.find((s) => s.id === 'x')!.quoteFound, true);
  assert.equal(checked.flow.steps.find((s) => s.id === 'y')!.quoteFound, false);
  assert.equal(checked.issues.length, 2);
  assert.deepEqual(sourceCoverage(checked.flow), { total: 3, quoted: 1, assumed: 1 });
  // blijft behouden door normalisatie (opslaan)
  assert.equal(normalizeFlow(checked.flow).flow.steps[1].quoteFound, true);
  // en komt in de BPMN-documentatie
  assert.match(flowToBpmnXml(checked.flow), /Bron: &quot;account aanmaken&quot;/);
});

test('bevindingen uit de broncontrole worden herkend', async () => {
  const { describeFlowForReview } = await import('../src/core');
  const { flow } = normalizeFlow({
    ...fixture,
    findings: [
      { type: 'ontbreekt', title: 'Stap mist', description: 'x', origin: 'broncontrole' },
      { type: 'not_in_source', title: 'Verzonnen', description: 'y', stepId: 'afsluiten', origin: 'broncontrole' },
    ],
  });
  assert.deepEqual(flow.findings.map((f) => [f.type, f.origin]), [['ontbreekt', 'broncontrole'], ['niet_in_bron', 'broncontrole']]);
  assert.equal(flow.findings[1].stepId, 'afsluiten');
  const text = describeFlowForReview(flow);
  assert.match(text, /BESLISSING: Is de klacht complex\?/);
  assert.match(text, /\(afsluiten\) Klacht afsluiten \[rol: CRM-systeem\]/);
});

test('mock-generator levert citaten die in de bron staan', async () => {
  const { checkQuotes } = await import('../src/core');
  const text = '1. Medewerker: Formulier invullen\n2. Formulier compleet?\n3. Manager: Formulier goedkeuren';
  const { flow } = normalizeFlow(mockFlow([{ name: 'x.txt', role: 'primair', text }]));
  const checked = checkQuotes(flow, [text]);
  assert.equal(checked.issues.length, 0);
});

test('extractJson repareert niet-ge-escapete aanhalingstekens, regeleinden en komma vóór ]', () => {
  const bad = '```json\n{"steps":[{"label":"Toets","sourceQuote":"de klant vraagt "spoed" aan, daarna\nverder"},],"n":1}\n```';
  const v = extractJson(bad) as { steps: { sourceQuote: string }[]; n: number };
  assert.equal(v.steps[0].sourceQuote, 'de klant vraagt "spoed" aan, daarna\nverder');
  assert.equal(v.n, 1);
});

test('extractJson herstelt ontbrekende komma tussen elementen', () => {
  const v = extractJson('{"a":[{"x":1} {"x":2}],"b":["p" "q"]}') as { a: unknown[]; b: string[] };
  assert.equal(v.a.length, 2);
  assert.deepEqual(v.b, ['p', 'q']);
});

test('Office-export: geldige zip met de verwachte onderdelen', async () => {
  const { buildReport, reportToDocx, reportToPptx, reportToXlsx, readZip } = await import('../src/core');
  const { inflateRawSync } = await import('node:zlib');
  const flow = normalizeFlow(mockFlow([{ name: 'b', role: 'primair', text: 'Klant dient aanvraag in.\nMedewerker beoordeelt "aanvraag" & <reageert>.' }])).flow;
  const r = buildReport(flow, 'test');
  const img = { png: new Uint8Array([137, 80, 78, 71]), width: 800, height: 300 };
  const docx = readZip(reportToDocx(r, img), (d) => inflateRawSync(d));
  assert.ok(docx.has('word/document.xml') && docx.has('word/media/procesmodel.png'));
  assert.match(new TextDecoder().decode(docx.get('word/document.xml')), /&amp;|&lt;/);
  const pptx = readZip(reportToPptx(r, img));
  assert.ok(pptx.has('ppt/slides/slide1.xml') && pptx.has('ppt/slides/slide2.xml'));
  const xlsx = readZip(reportToXlsx(r));
  assert.ok(xlsx.has('xl/worksheets/sheet3.xml'));
});

test('Import: Visio-vormen en verbindingen, Excel en BPMN als tekst', async () => {
  const { createZip, readZip, vsdxToText, xlsxToText, bpmnToText } = await import('../src/core');
  const page = `<PageContents><Shapes>
    <Shape ID="1" Type="Shape"><Text>Aanvraag &amp; indienen</Text></Shape>
    <Shape ID="2" Type="Shape"><Text><cp IX="0"/>Toetsen</Text></Shape>
    <Shape ID="3" Type="Shape"><Text>ja</Text></Shape>
  </Shapes><Connects><Connect FromSheet="3" FromCell="BeginX" ToSheet="1"/><Connect FromSheet="3" FromCell="EndX" ToSheet="2"/></Connects></PageContents>`;
  const vsdx = readZip(createZip([{ name: 'visio/pages/page1.xml', data: page }]));
  const v = vsdxToText(vsdx);
  assert.match(v, /- Aanvraag & indienen/);
  assert.match(v, /Aanvraag & indienen → Toetsen \(ja\)/);
  assert.doesNotMatch(v, /^- ja$/m);

  const { reportToXlsx, buildReport } = await import('../src/core');
  const flow = normalizeFlow(mockFlow([{ name: 'b', role: 'primair', text: 'Klant dient aanvraag in.' }])).flow;
  const x = xlsxToText(readZip(reportToXlsx(buildReport(flow))));
  assert.match(x, /## Werkblad: Stappen/);
  assert.match(x, /Nr \| Soort \| Stap/);

  const b = bpmnToText(flowToBpmnXml(flow));
  assert.match(b, /## Pijlen/);
  assert.match(b, /Start/);
});

test('Visio-export: vormen, lanes en gekoppelde pijlen; leesbaar door eigen Visio-import', async () => {
  const { bpmnXmlToVsdx, readZip, vsdxToText } = await import('../src/core');
  const flow = normalizeFlow(mockFlow([{ name: 'b', role: 'primair', text: 'Klant dient aanvraag in.\nMedewerker beoordeelt de aanvraag.' }])).flow;
  const files = readZip(bpmnXmlToVsdx(flowToBpmnXml(flow), 'Test'));
  const page = new TextDecoder().decode(files.get('visio/pages/page1.xml'));
  assert.ok(files.has('visio/document.xml') && files.has('visio/pages/pages.xml'));
  assert.doesNotMatch(page, /V="none"/);
  assert.match(page, /<Connect FromSheet/);
  const back = vsdxToText(files);
  assert.match(back, /Verbindingen:/);
});

test('normalize: exclusieve takken naar dezelfde stap worden samengevoegd', () => {
  const { flow, issues } = normalizeFlow({
    title: 't', actors: [{ id: 'a', name: 'A' }],
    steps: [
      { id: 's', kind: 'start', label: 'S', actorId: 'a', next: 'g' },
      { id: 'g', kind: 'gateway', label: 'Type?', actorId: 'a', branches: [{ label: 'Niets doen', target: 'e' }, { label: 'Veilig', target: 't' }, { label: 'Niet veilig', target: 't' }] },
      { id: 't', kind: 'task', label: 'Doen', actorId: 'a', next: 'e' },
      { id: 'e', kind: 'end', label: 'Klaar', actorId: 'a' },
    ],
  });
  const g = flow.steps.find((s) => s.id === 'g')!;
  assert.deepEqual(g.branches!.map((b) => b.label), ['Niets doen', 'Veilig / Niet veilig']);
  assert.ok(issues.some((i) => /samengevoegd/.test(i.message)));
  assert.deepEqual(normalizeFlow(flow).flow.steps.find((s) => s.id === 'g')!.branches, g.branches); // idempotent
});

test('normalize: parallel beslispunt zonder rol komt in de lane van de vorige stap, niet bij een externe partij', () => {
  const { flow } = normalizeFlow({
    title: 't',
    actors: [{ id: 'klant', name: 'Klant', external: true }, { id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    steps: [
      { id: 's', kind: 'start', label: 'S', actorId: 'a', next: 't1' },
      { id: 't1', kind: 'task', label: 'Eerst', actorId: 'b', next: 'p' },
      { id: 'p', kind: 'gateway', gatewayType: 'parallel', label: '', branches: [{ target: 't2' }, { target: 't3' }] },
      { id: 't2', kind: 'task', label: 'X', actorId: 'a', next: 'e' },
      { id: 't3', kind: 'task', label: 'Y', actorId: 'a', next: 'e', sendsTo: 'klant' },
      { id: 'e', kind: 'end', label: 'E', actorId: 'a' },
    ],
  });
  assert.equal(flow.steps.find((s) => s.id === 'p')!.actorId, 'b');
});

import { rewriteSpeakers, parseTranscript } from '../src/components/TranscriptView';

test('sprekers samenvoegen en hernoemen in een transcript', () => {
  const t = [
    '## Sprekers (rollen afgeleid door AI — controleer)',
    '- Spreker A: interviewer — stelt vragen',
    '- Spreker B: procesbeheerder — legt uit',
    '- Spreker C: procesbeheerder — korte reactie',
    '',
    '## Transcript',
    '',
    '[0:00] Spreker A: Hoe begint het?',
    '',
    '[0:05] Spreker B: Er komt een aanvraag binnen',
    '',
    '[0:09] Spreker C: via het portaal.',
    '',
    '[0:12] Spreker A: En dan?',
  ].join('\n');
  const merged = rewriteSpeakers(t, 'Spreker C', 'Spreker B');
  const p = parseTranscript(merged)!;
  assert.deepEqual([...new Set(p.turns.map((x) => x.speaker))], ['Spreker A', 'Spreker B']);
  assert.equal(p.turns.length, 3);
  assert.equal(p.turns[1].text, 'Er komt een aanvraag binnen via het portaal.');
  assert.ok(!merged.includes('- Spreker C'));
  const renamed = rewriteSpeakers(merged, 'Spreker A', 'Interviewer');
  assert.ok(renamed.includes('- Interviewer: interviewer'));
  assert.ok(renamed.includes('[0:12] Interviewer: En dan?'));
});

import { alignTextToSpeakers } from '../src/server/transcriptAlign';

test('Nederlandse tekst op tijd aan sprekers koppelen', () => {
  const turns = [
    { speaker: 'A', start: 0, end: 4, text: 'When does the process begin?' },
    { speaker: 'B', start: 4.2, end: 10, text: 'It begins as soon as' },
  ];
  const text = [
    { start: 0, end: 3.9, text: 'Wanneer begint het proces?' },
    { start: 3, end: 10, text: 'Ja. Het begint zodra contractbeheer een aanstelling heeft.' },
  ];
  const words = [
    { word: 'Ja', start: 3.0, end: 3.5 },
    { word: 'het', start: 3.6, end: 3.9 },
    { word: 'begint', start: 4.3, end: 4.8 },
    { word: 'zodra', start: 5, end: 5.5 },
  ];
  const out = alignTextToSpeakers(turns, text, words);
  assert.equal(out[0].speaker, 'A');
  assert.equal(out[0].text, 'Wanneer begint het proces?');
  // tweede zin valt grotendeels bij B → in zijn geheel bij B (met leestekens)
  assert.equal(out[1].speaker, 'B');
  assert.ok(out[1].text.startsWith('Ja. Het begint'));
});

test('layout: pijlen komen een gateway binnen aan de kant waar de bron ligt', () => {
  const { flow } = normalizeFlow({
    title: 'Ingangen gateway',
    actors: [
      { id: 'a', name: 'Team A' },
      { id: 'b', name: 'Team B' },
      { id: 'c', name: 'Team C' },
    ],
    steps: [
      { id: 'start', kind: 'start', label: 'Start', actorId: 'b', next: 'soort' },
      {
        id: 'soort',
        kind: 'gateway',
        label: 'Soort aanvraag?',
        actorId: 'b',
        branches: [
          { label: 'Eén', target: 't1' },
          { label: 'Twee', target: 't2' },
          { label: 'Drie', target: 't3' },
        ],
      },
      { id: 't1', kind: 'task', label: 'Werk boven', actorId: 'a', next: 'samen' },
      { id: 't2', kind: 'task', label: 'Werk midden', actorId: 'b', next: 'samen' },
      { id: 't3', kind: 'task', label: 'Werk onder', actorId: 'c', next: 'samen' },
      { id: 'samen', kind: 'gateway', label: '', actorId: 'b', branches: [{ label: '', target: 'verder' }] },
      { id: 'verder', kind: 'task', label: 'Afronden', actorId: 'b', next: 'einde' },
      { id: 'einde', kind: 'end', label: 'Klaar', actorId: 'b' },
    ],
    findings: [],
  });
  const layout = layoutFlow(flow);
  const g = layout.shapes['samen'];
  const side = (from: string) => {
    const e = layout.edges.find((x) => x.sourceId === from && x.targetId === 'samen')!;
    const p = e.waypoints[e.waypoints.length - 1];
    return p.y <= g.y + 1 ? 'top' : p.y >= g.y + g.height - 1 ? 'bottom' : p.x <= g.x + 1 ? 'left' : 'right';
  };
  assert.equal(side('t1'), 'top');
  assert.equal(side('t2'), 'left');
  assert.equal(side('t3'), 'bottom');
});

import { parseRich, richToText, sanitizeHtml, toRichHtml } from '../src/lib/richtext';

test('opgemaakte tekst: alleen veilige HTML blijft over', () => {
  const evil = [
    '<p onclick="x()">Hoi <b>vet</b> <script>alert(1)</script><style>p{}</style></p>',
    '<img src="x" onerror="alert(1)"><img src="data:image/png;base64,AAAA" alt="a" width="200" onload="x">',
    '<a href="javascript:alert(1)">a</a><a href="java&#x73;cript:alert(1)">b</a><a href="https://vertx.nl">c</a>',
    '<iframe src="https://evil"></iframe><svg><script>x</script></svg><div>blok</div><h1>Kop</h1>',
    '<table><tr><th colspan="2" style="x">K</th></tr><tr><td>1</td><td>2</td></tr></table><!-- c --><p>open',
  ].join('');
  const out = sanitizeHtml(evil);
  assert.ok(!/script|onerror|onclick|onload|javascript|iframe|svg|style=/i.test(out), out);
  assert.ok(out.includes('<b>vet</b>'));
  assert.ok(out.includes('<img src="data:image/png;base64,AAAA" alt="a" width="200">'));
  assert.ok(out.includes('<a href="https://vertx.nl" target="_blank" rel="noopener noreferrer">c</a>'));
  assert.ok(out.includes('<p>blok</p>') && out.includes('<h2>Kop</h2>'));
  assert.ok(out.includes('<th colspan="2">K</th>'));
  assert.ok(out.endsWith('<p>open</p>'));
  assert.equal(sanitizeHtml('a < b en c > d'), 'a &lt; b en c &gt; d');
});

test('opgemaakte tekst: platte tekst, tekstversie en blokken voor Word', () => {
  assert.equal(toRichHtml('Regel 1\nRegel 2\n\nAlinea <2>'), '<p>Regel 1<br>Regel 2</p><p>Alinea &lt;2&gt;</p>');
  assert.equal(richToText('<h2>Doel</h2><p>Snel &amp; goed</p><ul><li>a</li><li>b</li></ul>'), 'Doel\nSnel & goed\na\nb');
  const blocks = parseRich('<h2>Doel</h2><p>Een <b>vet</b> woord</p><ol><li>een</li><li>twee</li></ol><table><tr><th>K</th></tr><tr><td>w</td></tr></table>');
  assert.deepEqual(
    blocks.map((b) => b.type),
    ['h2', 'p', 'li', 'li', 'table'],
  );
  const p = blocks[1] as { runs: { text: string; bold?: boolean }[] };
  assert.equal(p.runs.find((r) => r.bold)?.text, 'vet');
  assert.equal((blocks[3] as { index: number }).index, 2);
});

import { qualityIssues, roleMatrix, objectMatrix, riskOverview, objectImpact, processImpact } from '../src/lib/analysis';
import { buildHandbook } from '../src/lib/handbook';
import { handbookToDocx, readZip } from '../src/core';

function sampleHouse() {
  const now = '2026-11-01T10:00:00.000Z';
  const lib = [
    { id: 'r1', type: 'rol', name: 'Inkoper', createdAt: now, updatedAt: now },
    { id: 'r2', type: 'rol', name: 'Manager', createdAt: now, updatedAt: now },
    { id: 's1', type: 'systeem', name: 'ERP', createdAt: now, updatedAt: now },
    { id: 'k1', type: 'risico', name: 'Dubbele bestelling', createdAt: now, updatedAt: now },
    { id: 'm1', type: 'maatregel', name: 'Vier-ogen', createdAt: now, updatedAt: now },
    { id: 'x1', type: 'document', name: 'Ongebruikt', createdAt: now, updatedAt: now },
  ] as any[];
  const flow = {
    title: 'Bestellen', summary: '', findings: [], actors: [{ id: 'a1', name: 'Inkoop' }],
    steps: [
      { id: 's', kind: 'start', label: 'Start', actorId: 'a1', next: 't1' },
      { id: 't1', kind: 'task', label: 'Bestelling plaatsen', actorId: 'a1', next: 't2' },
      { id: 't2', kind: 'task', label: 'Goedkeuren', actorId: 'a1', next: 'e' },
      { id: 'e', kind: 'end', label: 'Klaar', actorId: 'a1' },
    ],
  } as any;
  const base = { order: 0, createdAt: now, updatedAt: now, updatedBy: 'Jan' };
  const processes = [
    { ...base, id: 'p1', parentId: null, name: 'Inkoop', category: 'primair', links: { actors: {}, stepObjects: {}, subprocesses: {} }, relations: [] },
    {
      ...base, id: 'p2', parentId: 'p1', name: 'Bestellen', status: 'concept', reviewDate: '2026-01-01',
      description: '<h2>Doel</h2><p>Snel <b>bestellen</b></p><ul><li>a</li></ul><table><tr><th>K</th></tr><tr><td>w</td></tr></table>',
      model: { flow, bpmnXml: '', version: 1, transferredAt: now, transferredBy: 'Jan' },
      links: { actors: { a1: 'r1' }, stepObjects: { t1: ['s1'] }, subprocesses: { t2: 'weg' } },
      stepNotes: { t1: '<p>Let op <b>budget</b></p>' },
      relations: [
        { id: 'q1', category: 'raci', objectId: 'r2', processId: 'p2', stepId: 't2', characteristic: 'A', createdAt: now, createdBy: 'Jan' },
        { id: 'q2', category: 'risico', objectId: 'k1', processId: 'p2', stepId: 't1', createdAt: now, createdBy: 'Jan' },
      ],
    },
  ] as any[];
  return { lib, processes };
}

test('analyses: kwaliteit, rollen, systemen, risico’s en impact', () => {
  const { lib, processes } = sampleHouse();
  const issues = qualityIssues(processes, lib, [], '2026-11-27');
  const kinds = issues.map((i) => i.kind);
  for (const k of ['Herziening verlopen', 'Niet gepubliceerd', 'Activiteit zonder A', 'Kapotte doorklik', 'Ongebruikt object', 'Risico zonder maatregel', 'Geen eigenaar'])
    assert.ok(kinds.includes(k), `mist: ${k} (${kinds.join(', ')})`);
  assert.equal(issues[0].severity, 'hoog');
  const rm = roleMatrix(processes, lib);
  assert.deepEqual(rm.roles.map((r) => r.name), ['Inkoper', 'Manager']);
  assert.deepEqual(rm.cell('r1', 'p2'), { R: 2, A: 0, C: 0, I: 0 }); // Inkoper is via de lane uitvoerder van beide activiteiten
  assert.equal(rm.cell('r2', 'p2')!.A, 1);
  const om = objectMatrix(processes, lib, ['systeem']);
  assert.equal(om.cell('s1', 'p2')!.steps.size, 1);
  const risks = riskOverview(processes, lib, [{ id: 'z', category: 'beheerst', objectId: 'k1', otherObjectId: 'm1', createdAt: '', createdBy: '' } as any]);
  assert.equal(risks[0].covered, true);
  assert.equal(objectImpact(processes, 'r1')[0].lines.length, 2);
  assert.deepEqual(processImpact(processes, 'p1').below.map((b) => b.name), ['1.1 Bestellen']);
});

test('proceshandboek: geldig Word-document met inhoud', () => {
  const { lib, processes } = sampleHouse();
  const doc = buildHandbook({ orgName: 'Voorbeeld BV', processes, library: lib } as any);
  assert.ok(doc.blocks.some((b) => b.type === 'heading' && b.text === '1.1 Bestellen'));
  const bytes = handbookToDocx(doc);
  const files = readZip(bytes);
  const xml = Buffer.from(files.get('word/document.xml')!).toString('utf8');
  assert.ok(xml.includes('Bestelling plaatsen') && xml.includes('Doel') && xml.includes('TOC'), 'inhoud ontbreekt');
  assert.ok(files.has('word/footer1.xml'));
  require('node:fs').writeFileSync('/tmp/handboek-test.docx', bytes);
});

import { bpmnXmlToFlow, diffFlows as diffFlows2, lintFlow } from '../src/core';

test('procesplaat terug naar model: zonder wijziging geen verschillen', () => {
  const { flow } = normalizeFlow(fixture);
  const back = bpmnXmlToFlow(flowToBpmnXml(flow), flow);
  assert.deepEqual(diffFlows2(prepareForDiagram(flow), back.flow), []);
  assert.deepEqual(back.warnings, []);
});

test('procesplaat bewerken: hernoemen, toevoegen en verwijderen houdt id’s stabiel', () => {
  const flow = {
    title: 'Mini', summary: '', findings: [],
    actors: [{ id: 'a', name: 'Medewerker' }],
    steps: [
      { id: 'start', kind: 'start', label: 'Start', actorId: 'a', next: 't1' },
      { id: 't1', kind: 'task', label: 'Aanvraag lezen', actorId: 'a', next: 't2' },
      { id: 't2', kind: 'task', label: 'Archiveren', actorId: 'a', next: 'einde' },
      { id: 'einde', kind: 'end', label: 'Klaar', actorId: 'a' },
    ],
  } as any;
  let xml = flowToBpmnXml(flow);
  // Hernoemen
  xml = xml.replace('name="Aanvraag lezen"', 'name="Aanvraag beoordelen"');
  // t2 verwijderen: element weg, pijl t1→t2 laten wijzen naar het einde, pijl t2→einde weg
  const t2 = 'Activity_t2';
  xml = xml.replace(new RegExp(`<bpmn:task id="${t2}"[\\s\\S]*?</bpmn:task>`), '');
  xml = xml.replace(new RegExp(`<bpmn:sequenceFlow id="[^"]+" sourceRef="${t2}" targetRef="[^"]+" />`), '');
  xml = xml.replace(`targetRef="${t2}"`, 'targetRef="EndEvent_einde"');
  // Nieuwe taak tussen start en t1 (zoals bpmn-js die maakt: willekeurig id)
  xml = xml.replace('targetRef="Activity_t1"', 'targetRef="Activity_0nieuw"');
  xml = xml.replace('</bpmn:process>', '<bpmn:task id="Activity_0nieuw" name="Binnenkomst registreren" /><bpmn:sequenceFlow id="Flow_x" sourceRef="Activity_0nieuw" targetRef="Activity_t1" /></bpmn:process>');
  xml = xml.replace(/(<bpmn:lane id="Lane_a"[^>]*>)/, '$1<bpmn:flowNodeRef>Activity_0nieuw</bpmn:flowNodeRef>');
  const { flow: after, elementToStep } = bpmnXmlToFlow(xml, flow);
  const t1 = after.steps.find((s) => s.id === 't1')!;
  assert.equal(t1.label, 'Aanvraag beoordelen');
  assert.equal(t1.next, 'einde');
  assert.ok(!after.steps.some((s) => s.id === 't2'));
  const nieuw = after.steps.find((s) => s.id === 'Activity_0nieuw')!;
  assert.equal(nieuw.actorId, 'a');
  assert.equal(after.steps.find((s) => s.id === 'start')!.next, 'Activity_0nieuw');
  assert.equal(elementToStep['Activity_t1'], 't1');
  assert.deepEqual(lintFlow(after), []);
  const kinds = diffFlows2(flow, after).map((c) => `${c.kind}:${c.id}`);
  assert.ok(kinds.includes('toegevoegd:Activity_0nieuw') && kinds.includes('verwijderd:t2') && kinds.includes('gewijzigd:t1'));
});

test('modelleerregels: doodlopende stappen, onbereikbaar en beslispunten zonder labels', () => {
  const issues = lintFlow({
    title: 'x', summary: '', findings: [],
    actors: [{ id: 'a', name: 'A' }, { id: 'b', name: 'Leeg' }],
    steps: [
      { id: 's', kind: 'start', label: 'S', actorId: 'a', next: 'g' },
      { id: 'g', kind: 'gateway', label: '', actorId: 'a', branches: [{ label: '', target: 't1' }, { label: 'Nee', target: 'e' }] },
      { id: 't1', kind: 'task', label: 'Doen', actorId: 'a' },
      { id: 'los', kind: 'task', label: 'Vergeten', actorId: 'a', next: 'e' },
      { id: 'e', kind: 'end', label: 'E', actorId: 'a' },
    ],
  } as any);
  const msgs = issues.map((i) => i.message).join(' | ');
  assert.ok(/Doen" loopt dood/.test(msgs), msgs);
  assert.ok(/Vergeten" is niet bereikbaar/.test(msgs), msgs);
  assert.ok(/zonder vraag/.test(msgs) && /zonder label/.test(msgs), msgs);
  assert.ok(/Lane "Leeg" is leeg/.test(msgs), msgs);
});
