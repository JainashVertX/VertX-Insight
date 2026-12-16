import { stepElementId } from './bpmn';
import { prepareForDiagram } from './diagram';
import type { Actor, ProcessFlow, Step } from './types';

// Een (bewerkte) BPMN-plaat terug omzetten naar ons procesmodel (Flow).
// Stappen en rollen houden hun id als het BPMN-element hetzelfde is, zodat relaties, RACI, toelichtingen en
// doorklikken aan de juiste stap blijven hangen. Werkt zonder DOM (ook op de server en in tests).

interface XNode {
  tag: string; // zonder namespace-voorvoegsel
  attrs: Record<string, string>;
  children: XNode[];
  text: string;
}

const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** Kleine XML-parser: genoeg voor BPMN zoals bpmn-js, Camunda en Signavio het schrijven. */
export function parseXml(xml: string): XNode {
  const root: XNode = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack: XNode[] = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[7] !== undefined) top.text += decode(m[7]);
    else if (m[4]) {
      if (m[2] === '/') {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const attrs: Record<string, string> = {};
      const ar = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a: RegExpExecArray | null;
      while ((a = ar.exec(m[5] ?? ''))) attrs[a[1].replace(/^[\w.-]+:/, (p) => (p === 'xmlns:' ? p : ''))] = decode(a[2] ?? a[3] ?? '');
      const node: XNode = { tag: m[4], attrs, children: [], text: '' };
      top.children.push(node);
      if (m[6] !== '/') stack.push(node);
    }
  }
  return root;
}

const all = (n: XNode, tag: string | ((t: string) => boolean)): XNode[] => {
  const out: XNode[] = [];
  const walk = (x: XNode) => {
    for (const c of x.children) {
      if (typeof tag === 'string' ? c.tag === tag : tag(c.tag)) out.push(c);
      walk(c);
    }
  };
  walk(n);
  return out;
};

const TASKS = new Set(['task', 'userTask', 'serviceTask', 'manualTask', 'sendTask', 'receiveTask', 'scriptTask', 'businessRuleTask', 'callActivity', 'subProcess', 'transaction', 'intermediateCatchEvent', 'intermediateThrowEvent']);
const GATEWAYS: Record<string, 'exclusive' | 'parallel'> = { exclusiveGateway: 'exclusive', inclusiveGateway: 'exclusive', eventBasedGateway: 'exclusive', complexGateway: 'exclusive', parallelGateway: 'parallel' };

export interface ImportResult {
  flow: ProcessFlow;
  warnings: string[];
  /** BPMN-element-id → stap-id / rol-id (bijv. om een lane aan een rol te koppelen). */
  elementToStep: Record<string, string>;
  elementToActor: Record<string, string>;
}

/** Haalt de door ons gegenereerde toevoegingen uit de documentatie (bron en aanname staan apart in het model). */
function cleanDoc(doc: string) {
  return doc
    .split(/\n{2,}/)
    .filter((p) => !/^Bron: "/.test(p) && !/^Aanname: /.test(p))
    .join('\n\n')
    .trim();
}

export function bpmnXmlToFlow(xml: string, previous?: ProcessFlow): ImportResult {
  const warnings: string[] = [];
  const root = parseXml(xml);
  const process = all(root, 'process')[0];
  if (!process) throw new Error('Geen BPMN-proces gevonden in de plaat.');
  // De plaat is gemaakt van de 'voorbereide' flow (met o.a. samenvoeg-gateways): daarmee vergelijken.
  const prepared = previous ? prepareForDiagram(previous) : undefined;
  const prevSteps = new Map((prepared?.steps ?? []).map((s) => [stepElementId(s), s]));
  const prevActors = previous?.actors ?? [];
  const laneId = (a: Actor) => `Lane_${a.id.replace(/[^A-Za-z0-9_.-]/g, '_')}`;
  const poolId = (a: Actor) => `Participant_${a.id.replace(/[^A-Za-z0-9_.-]/g, '_')}`;
  const used = new Set<string>();
  const uniq = (id: string) => {
    let out = id;
    for (let n = 2; used.has(out); n++) out = `${id}_${n}`;
    used.add(out);
    return out;
  };

  // Rollen: lanes in het eigen proces, plus "zwarte dozen" (pools zonder proces) als externe partijen.
  const actors: Actor[] = [];
  const actorByElement = new Map<string, string>();
  const matchActor = (elementId: string, name: string, external: boolean, idOf: (a: Actor) => string) => {
    const prev = prevActors.find((a) => idOf(a) === elementId) ?? prevActors.find((a) => a.name.trim().toLowerCase() === name.trim().toLowerCase() && !!a.external === external);
    const id = uniq(prev?.id ?? elementId);
    actors.push({ ...(prev ?? {}), id, name: name || prev?.name || (external ? 'Externe partij' : 'Rol'), external: external || prev?.external || undefined });
    actorByElement.set(elementId, id);
    return id;
  };
  const lanes = all(process, 'lane').filter((l) => !all(l, 'lane').length); // alleen de diepste lanes
  const laneOfNode = new Map<string, string>();
  for (const l of lanes) {
    const id = matchActor(l.attrs.id, l.attrs.name ?? '', false, laneId);
    for (const ref of all(l, 'flowNodeRef')) laneOfNode.set(ref.text.trim(), id);
  }
  const participants = all(root, 'participant');
  for (const p of participants) if (!p.attrs.processRef) matchActor(p.attrs.id, p.attrs.name ?? '', true, poolId);
  if (!lanes.length) {
    const main = participants.find((p) => p.attrs.processRef === process.attrs.id);
    const prev = prevActors.find((a) => !a.external);
    const id = uniq(prev?.id ?? 'proces');
    actors.unshift({ ...(prev ?? {}), id, name: main?.attrs.name || prev?.name || 'Proces' });
    for (const n of process.children) laneOfNode.set(n.attrs.id, id);
  }

  // Stappen
  const steps: Step[] = [];
  const stepByElement = new Map<string, Step>();
  for (const n of process.children) {
    const t = n.tag;
    let kind: Step['kind'] | undefined;
    if (t === 'startEvent') kind = 'start';
    else if (t === 'endEvent') kind = 'end';
    else if (t in GATEWAYS) kind = 'gateway';
    else if (TASKS.has(t)) kind = 'task';
    if (!kind) continue;
    if (t === 'inclusiveGateway' || t === 'complexGateway') warnings.push(`"${n.attrs.name ?? n.attrs.id}" is een ${t}; wordt behandeld als exclusieve keuze.`);
    const prev = prevSteps.get(n.attrs.id);
    const name = (n.attrs.name ?? '').trim();
    const docNode = n.children.find((c) => c.tag === 'documentation');
    const doc = docNode ? cleanDoc(docNode.text) : '';
    const step: Step = {
      ...(prev && prev.kind === kind ? prev : {}),
      id: uniq(prev?.id ?? n.attrs.id),
      kind,
      label: name || (kind === 'start' ? 'Start' : kind === 'end' ? 'Einde' : prev?.label || ''),
      actorId: laneOfNode.get(n.attrs.id),
      next: undefined,
      branches: undefined,
      sendsTo: undefined,
    };
    if (kind === 'gateway') {
      step.gatewayType = GATEWAYS[t];
      // De naam in de plaat is de vraag; de korte naam blijft behouden als de vraag niet veranderd is.
      if (prev?.question && prev.question === name) step.label = prev.label;
      step.question = name || prev?.question;
    } else {
      delete step.gatewayType;
      delete step.question;
    }
    // Beschrijving: de documentatie (zonder de door ons toegevoegde bron/aanname-regels); 1e alinea kan de vraag zijn.
    if (doc) {
      const parts = doc.split(/\n{2,}/);
      if (kind === 'gateway' && prev?.question && parts[0] === prev.question) parts.shift();
      step.description = parts.join('\n\n') || undefined;
    } else delete step.description;
    if (!step.actorId) {
      step.actorId = actors.find((a) => !a.external)?.id;
      if (kind === 'task') warnings.push(`"${step.label || n.attrs.id}" staat niet in een lane.`);
    }
    if (kind === 'task' && !name) warnings.push('Er is een activiteit zonder naam.');
    steps.push(step);
    stepByElement.set(n.attrs.id, step);
  }

  // Verbindingen
  const flows = process.children.filter((c) => c.tag === 'sequenceFlow');
  for (const f of flows) {
    const from = stepByElement.get(f.attrs.sourceRef);
    const to = stepByElement.get(f.attrs.targetRef);
    if (!from || !to) continue;
    if (from.kind === 'gateway') (from.branches ??= []).push({ label: (f.attrs.name ?? '').trim(), target: to.id });
    else if (from.kind === 'end') warnings.push(`Een eindpunt ("${from.label}") heeft een uitgaande pijl; die wordt genegeerd.`);
    else if (!from.next) from.next = to.id;
    else warnings.push(`"${from.label}" heeft meerdere uitgaande pijlen zonder beslispunt; alleen de eerste wordt gebruikt. Gebruik een (parallelle) gateway.`);
  }
  for (const mf of all(root, 'messageFlow')) {
    const from = stepByElement.get(mf.attrs.sourceRef);
    const to = actorByElement.get(mf.attrs.targetRef);
    if (from && to && from.kind === 'task') from.sendsTo = to;
  }
  // Volgorde van takken zoals voorheen (de plaat zegt niets over volgorde); start/einde zonder rol laten zoals ze waren.
  for (const s of steps) {
    const prev = prepared?.steps.find((p) => p.id === s.id);
    if (prev?.branches && s.branches) {
      const pos = (t: string) => {
        const i = prev.branches!.findIndex((b) => b.target === t);
        return i < 0 ? 999 : i;
      };
      s.branches.sort((a, b) => pos(a.target) - pos(b.target));
    }
    if (prev && (s.kind === 'start' || s.kind === 'end') && !prev.actorId) delete s.actorId;
  }
  // Lege velden opruimen.
  for (const s of steps) for (const k of Object.keys(s) as (keyof Step)[]) if (s[k] === undefined) delete s[k];

  return {
    flow: { title: previous?.title ?? process.attrs.name ?? 'Proces', summary: previous?.summary ?? '', actors, steps, findings: previous?.findings ?? [] },
    warnings,
    elementToStep: Object.fromEntries([...stepByElement].map(([el, s]) => [el, s.id])),
    elementToActor: Object.fromEntries(actorByElement),
  };
}

/** Modelleerregels: wat er niet klopt aan de plaat (voor meldingen in de editor). */
export function lintFlow(flow: ProcessFlow): { stepId?: string; level: 'fout' | 'let op'; message: string }[] {
  const out: { stepId?: string; level: 'fout' | 'let op'; message: string }[] = [];
  const ids = new Set(flow.steps.map((s) => s.id));
  const incoming = new Map<string, number>();
  for (const s of flow.steps) {
    if (s.next) incoming.set(s.next, (incoming.get(s.next) ?? 0) + 1);
    for (const b of s.branches ?? []) incoming.set(b.target, (incoming.get(b.target) ?? 0) + 1);
  }
  const starts = flow.steps.filter((s) => s.kind === 'start');
  if (!starts.length) out.push({ level: 'fout', message: 'Er is geen startpunt.' });
  if (!flow.steps.some((s) => s.kind === 'end')) out.push({ level: 'fout', message: 'Er is geen eindpunt.' });
  for (const s of flow.steps) {
    const name = s.label || (s.kind === 'gateway' ? 'beslispunt' : 'stap');
    if (s.kind === 'task' && !s.label.trim()) out.push({ stepId: s.id, level: 'fout', message: 'Activiteit zonder naam.' });
    if (s.kind !== 'start' && !incoming.get(s.id)) out.push({ stepId: s.id, level: 'fout', message: `"${name}" is niet bereikbaar (geen inkomende pijl).` });
    if ((s.kind === 'start' || s.kind === 'task') && !s.next) out.push({ stepId: s.id, level: 'fout', message: `"${name}" loopt dood (geen uitgaande pijl).` });
    if (s.next && !ids.has(s.next)) out.push({ stepId: s.id, level: 'fout', message: `"${name}" verwijst naar een stap die niet bestaat.` });
    if (s.kind === 'gateway') {
      const br = s.branches ?? [];
      const isJoin = (incoming.get(s.id) ?? 0) > 1 && br.length <= 1;
      if (!br.length) out.push({ stepId: s.id, level: 'fout', message: `Beslispunt "${name}" heeft geen uitgaande pijlen.` });
      if (!isJoin && br.length > 1 && s.gatewayType !== 'parallel') {
        if (!(s.question || s.label).trim()) out.push({ stepId: s.id, level: 'let op', message: 'Beslispunt zonder vraag (bijv. "Akkoord?").' });
        const unlabeled = br.filter((b) => !b.label.trim()).length;
        if (unlabeled) out.push({ stepId: s.id, level: 'let op', message: `Beslispunt "${name}": ${unlabeled} uitgaande pijl${unlabeled === 1 ? '' : 'en'} zonder label (bijv. Ja/Nee).` });
      }
    }
    if (s.kind === 'task' && s.label.trim() && /^(en|of|ook|controle|check|actie|stap)\b/i.test(s.label.trim()))
      out.push({ stepId: s.id, level: 'let op', message: `"${s.label}": begin een activiteit met een werkwoord-vorm, bijv. "Aanvraag controleren".` });
  }
  const lanesUsed = new Set(flow.steps.map((s) => s.actorId));
  for (const a of flow.actors) if (!a.external && !lanesUsed.has(a.id)) out.push({ level: 'let op', message: `Lane "${a.name}" is leeg.` });
  return out;
}
