import { prepareForDiagram } from './diagram';
import { layoutFlow, type Box } from './layout';
import type { ProcessFlow, Step } from './types';

/**
 * Zet een (genormaliseerde) Flow om naar BPMN 2.0-XML, inclusief
 * diagraminformatie (posities), zodat bpmn-js, Camunda, Signavio enz.
 * het direct kunnen openen.
 */
export function flowToBpmnXml(input: ProcessFlow): string {
  const flow = prepareForDiagram(input);
  const layout = layoutFlow(flow);
  const ids = new IdMap();
  const processId = 'Process_1';
  const participantId = 'Participant_1';

  const elementTag = (s: Step) => {
    if (s.kind === 'start') return 'bpmn:startEvent';
    if (s.kind === 'end') return 'bpmn:endEvent';
    if (s.kind === 'gateway') return s.gatewayType === 'parallel' ? 'bpmn:parallelGateway' : 'bpmn:exclusiveGateway';
    return 'bpmn:task';
  };
  const prefix = (s: Step) =>
    s.kind === 'start' ? 'StartEvent' : s.kind === 'end' ? 'EndEvent' : s.kind === 'gateway' ? 'Gateway' : 'Activity';

  for (const s of flow.steps) ids.get('step:' + s.id, prefix(s));
  for (const e of layout.edges) ids.get('edge:' + e.id, 'Flow');
  for (const a of flow.actors) ids.get(`lane:${a.id}`, 'Lane');

  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const e of layout.edges) {
    (outgoing.get(e.sourceId) ?? outgoing.set(e.sourceId, []).get(e.sourceId)!).push(ids.get('edge:' + e.id));
    (incoming.get(e.targetId) ?? incoming.set(e.targetId, []).get(e.targetId)!).push(ids.get('edge:' + e.id));
  }

  const laneMembers = new Map<string, string[]>();
  for (const lane of layout.lanes) laneMembers.set(lane.actorId, []);
  for (const s of flow.steps) {
    const box = layout.shapes[s.id];
    const cy = box.y + box.height / 2;
    const lane = layout.lanes.find((l) => cy >= l.bounds.y && cy < l.bounds.y + l.bounds.height) ?? layout.lanes[0];
    laneMembers.get(lane.actorId)?.push(ids.get('step:' + s.id));
  }

  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push(
    '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
      'xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" ' +
      'xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" ' +
      'xmlns:di="http://www.omg.org/spec/DD/20100524/DI" ' +
      'id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn" ' +
      'exporter="VertX Insight" exporterVersion="0.1.0">',
  );
  out.push(`  <bpmn:collaboration id="Collaboration_1">`);
  out.push(`    <bpmn:participant id="${participantId}" name="${esc(flow.title)}" processRef="${processId}" />`);
  for (const bb of layout.blackBoxes) out.push(`    <bpmn:participant id="${ids.get(`pool:${bb.actorId}`, 'Participant')}" name="${esc(bb.name)}" />`);
  for (const m of layout.messages)
    out.push(
      `    <bpmn:messageFlow id="${ids.get(`msg:${m.id}`, 'MessageFlow')}" sourceRef="${ids.get('step:' + m.sourceId)}" targetRef="${ids.get(`pool:${m.actorId}`, 'Participant')}" />`,
    );
  out.push(`  </bpmn:collaboration>`);
  out.push(`  <bpmn:process id="${processId}" isExecutable="false">`);

  // Lanes
  out.push(`    <bpmn:laneSet id="LaneSet_1">`);
  for (const lane of layout.lanes) {
    out.push(`      <bpmn:lane id="${ids.get(`lane:${lane.actorId}`)}" name="${esc(lane.name)}">`);
    for (const ref of laneMembers.get(lane.actorId) ?? []) out.push(`        <bpmn:flowNodeRef>${ref}</bpmn:flowNodeRef>`);
    out.push(`      </bpmn:lane>`);
  }
  out.push(`    </bpmn:laneSet>`);

  // Stappen
  for (const s of flow.steps) {
    const tag = elementTag(s);
    const name = s.label || (s.kind === 'gateway' ? s.question ?? '' : '');
    const doc = [
      s.kind === 'gateway' && s.question && s.question !== s.label ? s.question : '',
      s.description ?? '',
      s.sourceQuote ? `Bron: "${s.sourceQuote}"` : '',
      s.assumption ? `Aanname: ${s.assumption}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    out.push(`    <${tag} id="${ids.get('step:' + s.id)}"${name ? ` name="${esc(name)}"` : ''}>`);
    if (doc) out.push(`      <bpmn:documentation>${esc(doc)}</bpmn:documentation>`);
    for (const f of incoming.get(s.id) ?? []) out.push(`      <bpmn:incoming>${f}</bpmn:incoming>`);
    for (const f of outgoing.get(s.id) ?? []) out.push(`      <bpmn:outgoing>${f}</bpmn:outgoing>`);
    out.push(`    </${tag}>`);
  }

  // Verbindingen
  for (const e of layout.edges) {
    const name = e.label ? ` name="${esc(e.label)}"` : '';
    out.push(
      `    <bpmn:sequenceFlow id="${ids.get('edge:' + e.id)}"${name} sourceRef="${ids.get('step:' + e.sourceId)}" targetRef="${ids.get('step:' + e.targetId)}" />`,
    );
  }
  out.push(`  </bpmn:process>`);

  // Diagram
  out.push(`  <bpmndi:BPMNDiagram id="BPMNDiagram_1">`);
  out.push(`    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Collaboration_1">`);
  out.push(`      <bpmndi:BPMNShape id="${participantId}_di" bpmnElement="${participantId}" isHorizontal="true">`);
  out.push(`        ${bounds(layout.pool)}`);
  out.push(`      </bpmndi:BPMNShape>`);
  for (const lane of layout.lanes) {
    const id = ids.get(`lane:${lane.actorId}`);
    out.push(`      <bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}" isHorizontal="true">`);
    out.push(`        ${bounds(lane.bounds)}`);
    out.push(`      </bpmndi:BPMNShape>`);
  }
  for (const s of flow.steps) {
    const id = ids.get('step:' + s.id);
    const marker = s.kind === 'gateway' && s.gatewayType !== 'parallel' ? ' isMarkerVisible="true"' : '';
    out.push(`      <bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"${marker}>`);
    out.push(`        ${bounds(layout.shapes[s.id])}`);
    if (layout.labels[s.id]) {
      out.push(`        <bpmndi:BPMNLabel>${bounds(layout.labels[s.id])}</bpmndi:BPMNLabel>`);
    }
    out.push(`      </bpmndi:BPMNShape>`);
  }
  for (const e of layout.edges) {
    const id = ids.get('edge:' + e.id);
    out.push(`      <bpmndi:BPMNEdge id="${id}_di" bpmnElement="${id}">`);
    for (const p of e.waypoints) out.push(`        <di:waypoint x="${r(p.x)}" y="${r(p.y)}" />`);
    if (e.labelBounds) out.push(`        <bpmndi:BPMNLabel>${bounds(e.labelBounds)}</bpmndi:BPMNLabel>`);
    out.push(`      </bpmndi:BPMNEdge>`);
  }
  for (const bb of layout.blackBoxes) {
    const id = ids.get(`pool:${bb.actorId}`, 'Participant');
    out.push(`      <bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}" isHorizontal="true">`);
    out.push(`        ${bounds(bb.bounds)}`);
    out.push(`      </bpmndi:BPMNShape>`);
  }
  for (const m of layout.messages) {
    const id = ids.get(`msg:${m.id}`, 'MessageFlow');
    out.push(`      <bpmndi:BPMNEdge id="${id}_di" bpmnElement="${id}">`);
    for (const p of m.waypoints) out.push(`        <di:waypoint x="${r(p.x)}" y="${r(p.y)}" />`);
    out.push(`      </bpmndi:BPMNEdge>`);
  }
  out.push(`    </bpmndi:BPMNPlane>`);
  out.push(`  </bpmndi:BPMNDiagram>`);
  out.push(`</bpmn:definitions>`);
  return out.join('\n');
}

/** Het BPMN-element-id dat bij een stap hoort (zelfde regel als IdMap, zonder botsingscorrectie). */
export function stepElementId(step: Pick<Step, 'id' | 'kind'>): string {
  const prefix = step.kind === 'start' ? 'StartEvent' : step.kind === 'end' ? 'EndEvent' : step.kind === 'gateway' ? 'Gateway' : 'Activity';
  return `${prefix}_${step.id.replace(/[^A-Za-z0-9_.-]/g, '_')}`;
}

/** Maakt geldige, stabiele XML-id's (NCName) van onze eigen id's. */
class IdMap {
  private map = new Map<string, string>();
  private used = new Set<string>();
  get(key: string, prefix = 'Element'): string {
    const existing = this.map.get(key);
    if (existing) return existing;
    const base = `${prefix}_${key.replace(/^[a-z]+:/, '').replace(/[^A-Za-z0-9_.-]/g, '_')}`;
    let id = base;
    let n = 2;
    while (this.used.has(id)) id = `${base}_${n++}`;
    this.used.add(id);
    this.map.set(key, id);
    return id;
  }
}

function bounds(b: Box) {
  return `<dc:Bounds x="${r(b.x)}" y="${r(b.y)}" width="${r(b.width)}" height="${r(b.height)}" />`;
}
function r(n: number) {
  return Math.round(n);
}
function esc(s: string) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}
