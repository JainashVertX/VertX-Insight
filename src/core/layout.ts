import { successors } from './normalize';
import type { ProcessFlow, Step } from './types';

// Automatische layout voor BPMN:
// - één pool, een swimlane per actor
// - stappen in kolommen van links naar rechts (langste pad)
// - losse deelprocessen (eigen startgebeurtenis) in eigen rijen
// - verbindingen worden om vormen heen geleid via de "kanalen" tussen
//   kolommen en rijen, met een eigen uitgang per tak van een gateway

export interface Box { x: number; y: number; width: number; height: number }
export interface Point { x: number; y: number }

export interface LaidOutEdge {
  id: string;
  sourceId: string;
  targetId: string;
  label?: string;
  waypoints: Point[];
  labelBounds?: Box;
}

export interface LaidOutLane { actorId: string; name: string; bounds: Box }

export interface LaidOutMessage { id: string; sourceId: string; actorId: string; waypoints: Point[] }

export interface Layout {
  pool: Box;
  lanes: LaidOutLane[];
  /** Externe partijen zonder eigen stappen: ingeklapte pools onder het proces. */
  blackBoxes: LaidOutLane[];
  messages: LaidOutMessage[];
  shapes: Record<string, Box>;
  labels: Record<string, Box>; // labels bij events en gateways
  edges: LaidOutEdge[];
}

const SIZE = {
  task: { w: 120, h: 80 },
  gateway: { w: 50, h: 50 },
  start: { w: 36, h: 36 },
  end: { w: 36, h: 36 },
} as const;

const POOL_X = 40;
const POOL_Y = 40;
const POOL_HEADER = 30;
const LANE_HEADER = 30;
const MIN_GAP = 60; // minimale ruimte tussen kolommen
const ROW_H = 140; // minimale rijhoogte
const EXT_LABEL_W = 130; // breedte van labels naast events/gateways
const LABEL_LINE_H = 14;
const MAX_LABEL_LINES = 4;
const LANE_PAD = 20; // extra ruimte onder elke lane voor terugloops
const FIRST_COL_OFFSET = 100;

type Side = 'left' | 'right' | 'top' | 'bottom';

export function layoutFlow(flow: ProcessFlow): Layout {
  const steps = flow.steps;
  const byId = new Map(steps.map((s) => [s.id, s]));
  const succ = new Map(steps.map((s) => [s.id, successors(s).filter((t) => byId.has(t))]));
  const pred = new Map<string, string[]>(steps.map((s) => [s.id, []]));
  for (const s of steps) for (const t of succ.get(s.id)!) pred.get(t)!.push(s.id);

  // ---- 1. Terugloops ----
  // Lussen worden doorbroken op de meest "natuurlijke" plek: een verbinding
  // die terug wijst (dichter bij de start uitkomt), bij voorkeur vanuit een
  // beslispunt en naar een stap waar meerdere paden samenkomen.
  const dist = new Map<string, number>();
  const queue = steps.filter((s) => s.kind === 'start').map((s) => s.id);
  if (queue.length === 0 && steps[0]) queue.push(steps[0].id);
  for (const id of queue) dist.set(id, 0);
  for (let i = 0; i < queue.length; i++) {
    for (const t of succ.get(queue[i])!) {
      if (!dist.has(t)) {
        dist.set(t, dist.get(queue[i])! + 1);
        queue.push(t);
      }
    }
  }
  const d = (id: string) => dist.get(id) ?? Number.MAX_SAFE_INTEGER / 2;
  const back = new Set<string>();
  for (;;) {
    const sccs = stronglyConnected(steps.map((s) => s.id), (id) => succ.get(id)!.filter((t) => !back.has(key(id, t))));
    const cyclic = sccs.filter((c) => c.length > 1);
    if (cyclic.length === 0) break;
    for (const comp of cyclic) {
      const members = new Set(comp);
      let best: [string, string] | null = null;
      let bestScore = -Infinity;
      for (const sId of comp)
        for (const t of succ.get(sId)!) {
          if (!members.has(t) || back.has(key(sId, t))) continue;
          const diff = d(sId) - d(t);
          const score =
            (diff >= 0 ? 10 : 0) +
            (byId.get(sId)!.kind === 'gateway' ? 3 : 0) +
            (pred.get(t)!.length >= 2 ? 1 : 0) +
            Math.max(-5, Math.min(5, diff)) * 0.5;
          if (score > bestScore) {
            bestScore = score;
            best = [sId, t];
          }
        }
      if (best) back.add(key(best[0], best[1]));
    }
  }
  for (const s of steps) for (const t of succ.get(s.id)!) if (t === s.id) back.add(key(s.id, t));

  // ---- 2. Kolommen: langste pad over de acyclische graaf ----
  const indeg = new Map(steps.map((s) => [s.id, 0]));
  for (const s of steps) for (const t of succ.get(s.id)!) if (!back.has(key(s.id, t))) indeg.set(t, indeg.get(t)! + 1);
  const rank = new Map(steps.map((s) => [s.id, 0]));
  const order: string[] = [];
  const ready = steps.filter((s) => indeg.get(s.id) === 0).map((s) => s.id);
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const t of succ.get(id)!) {
      if (back.has(key(id, t))) continue;
      rank.set(t, Math.max(rank.get(t)!, rank.get(id)! + 1));
      indeg.set(t, indeg.get(t)! - 1);
      if (indeg.get(t) === 0) ready.push(t);
    }
  }
  // Eindgebeurtenissen direct achter hun voorganger, niet helemaal rechts.
  for (const s of steps) {
    if (s.kind !== 'end') continue;
    const ps = pred.get(s.id)!.filter((p) => !back.has(key(p, s.id)));
    if (ps.length) rank.set(s.id, Math.max(...ps.map((p) => rank.get(p)! + 1)));
  }

  // ---- 3. Lanes ----
  const actorIds = new Set(flow.actors.map((a) => a.id));
  const defaultActor = flow.actors[0]?.id ?? 'actor';
  const laneOf = new Map<string, string>();
  const findLane = (id: string, seen = new Set<string>()): string => {
    if (laneOf.has(id)) return laneOf.get(id)!;
    const step = byId.get(id)!;
    if (seen.has(id)) return defaultActor;
    seen.add(id);
    let lane = step.actorId && actorIds.has(step.actorId) ? step.actorId : undefined;
    if (!lane && step.kind !== 'end' && succ.get(id)![0]) lane = findLane(succ.get(id)![0], seen);
    if (!lane && pred.get(id)![0]) lane = findLane(pred.get(id)![0], seen);
    lane = lane ?? defaultActor;
    laneOf.set(id, lane);
    return lane;
  };
  for (const s of steps) findLane(s.id);

  // ---- 4. Deelprocessen en rijen ----
  // Elk los deelproces (samenhangend stuk graaf) krijgt eigen rijen per lane,
  // zodat paden van verschillende startgebeurtenissen elkaar niet kruisen.
  const component = new Map<string, number>();
  let componentCount = 0;
  const neighbours = (id: string) => [...succ.get(id)!, ...pred.get(id)!];
  for (const s of [...steps.filter((x) => x.kind === 'start'), ...steps]) {
    if (component.has(s.id)) continue;
    const c = componentCount++;
    const stack = [s.id];
    while (stack.length) {
      const id = stack.pop()!;
      if (component.has(id)) continue;
      component.set(id, c);
      stack.push(...neighbours(id));
    }
  }
  const rowOf = new Map<string, number>();
  const laneRows = new Map<string, number>(); // rijen in gebruik per lane
  for (let c = 0; c < componentCount; c++) {
    const nodes = order.filter((id) => component.get(id) === c);
    const base = new Map<string, number>();
    for (const lane of actorIds) base.set(lane, laneRows.get(lane) ?? 0);
    const occupied = new Set<string>();
    for (const id of nodes) {
      const lane = laneOf.get(id)!;
      const r = rank.get(id)!;
      const sameLanePred = pred.get(id)!.find((p) => laneOf.get(p) === lane && rowOf.has(p) && component.get(p) === c);
      let row = sameLanePred ? rowOf.get(sameLanePred)! : base.get(lane)!;
      if (occupied.has(`${lane}|${r}|${row}`)) {
        row = base.get(lane)!;
        while (occupied.has(`${lane}|${r}|${row}`)) row++;
      }
      occupied.add(`${lane}|${r}|${row}`);
      rowOf.set(id, row);
    }
    for (const id of nodes) {
      const lane = laneOf.get(id)!;
      laneRows.set(lane, Math.max(laneRows.get(lane) ?? 0, rowOf.get(id)! + 1));
    }
  }

  // ---- 5. Maten en coördinaten ----
  // Vakjes, kolommen en rijen groeien mee met de tekst, zodat lange namen
  // niet over elkaar heen vallen.
  const sizeOf = new Map(steps.map((s) => [s.id, shapeSize(s)]));
  const labelLinesOf = (s: Step) => (s.kind === 'task' || !s.label ? 0 : textLines(s.label, EXT_LABEL_W));
  const outgoingLabelW = (s: Step) =>
    s.kind === 'gateway' ? Math.max(0, ...(s.branches ?? []).map((b) => (b.label ? edgeLabelSize(b.label).width : 0))) : 0;

  const maxRank = Math.max(0, ...rank.values());
  const colWidth: number[] = Array.from({ length: maxRank + 1 }, () => SIZE.gateway.w);
  const gapAfter: number[] = Array.from({ length: maxRank + 1 }, () => MIN_GAP);
  for (const s of steps) {
    const r = rank.get(s.id)!;
    const size = sizeOf.get(s.id)!;
    colWidth[r] = Math.max(colWidth[r], size.w);
    // Ruimte voor taklabels die rechts uit een gateway komen.
    gapAfter[r] = Math.max(gapAfter[r], outgoingLabelW(s) + 24 - (colWidth[r] - size.w) / 2);
  }
  // Labels van events/gateways steken buiten hun kolom uit; de ruimte tussen
  // twee kolommen moet beide uitstekende stukken plus wat lucht bevatten.
  const overhang: number[] = colWidth.map(() => 0);
  for (const s of steps)
    if (s.kind !== 'task' && s.label) {
      const r = rank.get(s.id)!;
      overhang[r] = Math.max(overhang[r], (EXT_LABEL_W - colWidth[r]) / 2);
    }
  for (let r = 0; r <= maxRank; r++) gapAfter[r] = Math.max(gapAfter[r], overhang[r] + (overhang[r + 1] ?? 0) + 14);
  const laneX = POOL_X + POOL_HEADER;
  const contentX0 = laneX + LANE_HEADER + FIRST_COL_OFFSET;
  const colCenter: number[] = [];
  let cursor = contentX0;
  for (let r = 0; r <= maxRank; r++) {
    colCenter.push(cursor + colWidth[r] / 2);
    cursor += colWidth[r] + gapAfter[r];
  }

  // Rijhoogte: hoogste vakje plus ruimte voor labels boven/onder gateways en events.
  let rowH = ROW_H;
  for (const s of steps) {
    const h = sizeOf.get(s.id)!.h;
    rowH = Math.max(rowH, h + 56);
    const lines = Math.min(MAX_LABEL_LINES, labelLinesOf(s));
    if (lines) rowH = Math.max(rowH, 2 * (h / 2 + 10 + lines * LABEL_LINE_H + 8));
  }
  rowH = Math.ceil(rowH / 10) * 10;

  const poolWidth = cursor - POOL_X + 40;
  const lanes: LaidOutLane[] = [];
  const laneTop = new Map<string, number>();
  let y = POOL_Y;
  const usedActors = new Set(laneOf.values());
  const laneActors = flow.actors.filter((a) => usedActors.has(a.id));
  if (laneActors.length === 0 && flow.actors[0]) laneActors.push(flow.actors[0]);
  for (const actor of laneActors) {
    const rows = Math.max(1, laneRows.get(actor.id) ?? 0);
    const height = rows * rowH + LANE_PAD;
    laneTop.set(actor.id, y);
    lanes.push({ actorId: actor.id, name: actor.name, bounds: { x: laneX, y, width: poolWidth - POOL_HEADER, height } });
    y += height;
  }
  const pool: Box = { x: POOL_X, y: POOL_Y, width: poolWidth, height: y - POOL_Y };

  const shapes: Record<string, Box> = {};
  for (const s of steps) {
    const size = sizeOf.get(s.id)!;
    const cx = colCenter[rank.get(s.id)!];
    const cy = laneTop.get(laneOf.get(s.id)!)! + rowH / 2 + rowOf.get(s.id)! * rowH;
    shapes[s.id] = { x: cx - size.w / 2, y: cy - size.h / 2, width: size.w, height: size.h };
  }

  // Kanalen: lege banen tussen kolommen en rijen waar lijnen mogen lopen.
  const xChannels: number[] = [contentX0 - MIN_GAP / 2];
  for (let r = 0; r <= maxRank; r++) xChannels.push(colCenter[r] + colWidth[r] / 2 + gapAfter[r] / 2);
  const yChannels: number[] = [];
  for (const lane of lanes) {
    const rows = Math.round((lane.bounds.height - LANE_PAD) / rowH);
    yChannels.push(lane.bounds.y + 10);
    for (let r = 1; r < rows; r++) yChannels.push(lane.bounds.y + r * rowH);
    yChannels.push(lane.bounds.y + lane.bounds.height - 12);
  }

  // ---- 6. Verbindingen routeren ----
  const router = new Router(shapes);
  const edges: LaidOutEdge[] = [];
  const usedIds = new Set<string>();
  const todo: { s: Step; target: string; label?: string; isBack: boolean }[] = [];
  for (const s of steps) {
    const targets =
      s.kind === 'gateway'
        ? (s.branches ?? []).map((b) => ({ target: b.target, label: b.label || undefined }))
        : s.next
          ? [{ target: s.next, label: undefined as string | undefined }]
          : [];
    for (const { target, label } of targets) {
      if (!byId.has(target)) continue;
      const isBack = back.has(key(s.id, target)) || rank.get(target)! <= rank.get(s.id)!;
      todo.push({ s, target, label, isBack });
    }
  }
  // Eerst de voorwaartse verbindingen in procesvolgorde, dan terugloops.
  const pos = new Map(order.map((id, i) => [id, i]));
  // Per bron eerst de tak die recht vooruit kan (zelfde hoogte, dichtstbij),
  // zodat die de rechte uitgang krijgt en de andere takken via boven/onder gaan.
  const cy = (id: string) => shapes[id].y + shapes[id].height / 2;
  const directness = (t: { s: Step; target: string }) =>
    Math.abs(cy(t.target) - cy(t.s.id)) * 10 + Math.abs(rank.get(t.target)! - rank.get(t.s.id)!);
  todo.sort(
    (a, b) =>
      Number(a.isBack) - Number(b.isBack) || pos.get(a.s.id)! - pos.get(b.s.id)! || directness(a) - directness(b),
  );
  for (const { s, target, label, isBack } of todo) {
    let id = `flow-${s.id}-${target}`;
    let n = 2;
    while (usedIds.has(id)) id = `flow-${s.id}-${target}-${n++}`;
    usedIds.add(id);
    const waypoints = router.route(s, byId.get(target)!, isBack, xChannels, yChannels);
    edges.push({ id, sourceId: s.id, targetId: target, label, waypoints });
  }
  // ---- 7. Labels: op de eerste vrije plek (geen overlap met vormen, andere labels of lijnen) ----
  const placed: Box[] = [];
  const allSegs: [Point, Point][] = [];
  for (const e of edges) for (let i = 0; i < e.waypoints.length - 1; i++) allSegs.push([e.waypoints[i], e.waypoints[i + 1]]);
  // Lane-grenzen tellen ook mee: een label hoort niet half in de lane erboven te staan.
  for (const lane of lanes) allSegs.push([{ x: lane.bounds.x, y: lane.bounds.y }, { x: lane.bounds.x + lane.bounds.width, y: lane.bounds.y }]);
  const shapeList = Object.values(shapes);
  const cost = (box: Box, ownSegs: [Point, Point][] = []) => {
    let c = 0;
    for (const sh of shapeList) if (boxesOverlap(box, sh, 2)) c += 1000;
    for (const p of placed) if (boxesOverlap(box, p, 2)) c += 1000;
    for (const [a, b] of allSegs) {
      if (ownSegs.some(([oa, ob]) => oa === a && ob === b)) continue;
      if (segmentHitsBox(a, b, box, 1)) c += 40;
    }
    if (box.y < pool.y || box.x < pool.x + POOL_HEADER) c += 500;
    return c;
  };
  // Welke punten van een vorm worden door lijnen gebruikt (boven/onder/links/rechts)?
  const usedPorts = (id: string, b: Box) => {
    const ports = { top: false, bottom: false, left: false, right: false };
    for (const e of edges) {
      const pts = e.sourceId === id ? [e.waypoints[0]] : e.targetId === id ? [e.waypoints[e.waypoints.length - 1]] : [];
      for (const p of pts) {
        if (p.y <= b.y + 1) ports.top = true;
        else if (p.y >= b.y + b.height - 1) ports.bottom = true;
        else if (p.x <= b.x + 1) ports.left = true;
        else if (p.x >= b.x + b.width - 1) ports.right = true;
      }
    }
    return ports;
  };
  /** preference: extra kosten per plek verder in de lijst (hoger = vastere plek). */
  const pick = (candidates: Box[], ownSegs: [Point, Point][] = [], preference = 3) => {
    let best = candidates[0];
    let bestCost = Infinity;
    candidates.forEach((cand, i) => {
      const c = cost(cand, ownSegs) + i * preference; // voorkeur voor de volgorde
      if (c < bestCost) {
        bestCost = c;
        best = cand;
      }
    });
    placed.push(best);
    return best;
  };

  // Eerst de namen van events en gateways (belangrijkst), dan de taklabels.
  const labels: Record<string, Box> = {};
  for (const s of steps) {
    if (s.kind === 'task') continue;
    if (s.kind === 'gateway' && !s.label) continue; // samenvoeg-gateway zonder naam
    const b = shapes[s.id];
    const w = EXT_LABEL_W;
    const h = Math.min(MAX_LABEL_LINES, textLines(s.label, w)) * LABEL_LINE_H;
    const cx = b.x + b.width / 2;
    const above = { x: cx - w / 2, y: b.y - h - 6, width: w, height: h };
    const below = { x: cx - w / 2, y: b.y + b.height + 6, width: w, height: h };
    const leftAbove = { x: b.x - w + 6, y: b.y - h - 2, width: w, height: h };
    const rightAbove = { x: b.x + b.width - 6, y: b.y - h - 2, width: w, height: h };
    const leftBelow = { x: b.x - w + 6, y: b.y + b.height + 2, width: w, height: h };
    const rightBelow = { x: b.x + b.width - 6, y: b.y + b.height + 2, width: w, height: h };
    if (s.kind === 'gateway') {
      // Vaste plek voor de vraag van een gateway: gecentreerd erboven. Loopt er een lijn uit de bovenpunt,
      // dan linksboven (de lijn blijft vrij). Alleen bij echte botsingen een andere plek.
      const ports = usedPorts(s.id, b);
      const prefs = ports.top
        ? [leftAbove, rightAbove, ports.bottom ? leftBelow : below, leftBelow, rightBelow]
        : [above, leftAbove, rightAbove, ports.bottom ? leftBelow : below, leftBelow, rightBelow];
      labels[s.id] = pick(prefs, [], 120);
    } else {
      labels[s.id] = pick([below, above, rightBelow, leftBelow, rightAbove, leftAbove]);
    }
  }
  for (const e of edges) {
    if (!e.label) continue;
    const { width, height } = edgeLabelSize(e.label);
    const pts = e.waypoints;
    const own: [Point, Point][] = pts.slice(0, -1).map((p, i) => [p, pts[i + 1]]);
    const cands: Box[] = [];
    // Langs de eerste twee segmenten, aan beide kanten.
    for (const [a, b] of own.slice(0, 2)) {
      if (Math.abs(a.y - b.y) < 1) {
        const x = Math.min(a.x, b.x) + 6;
        cands.push({ x, y: a.y + 4, width, height }, { x, y: a.y - height - 4, width, height });
      } else {
        const down = b.y > a.y;
        const y = down ? a.y + 4 : a.y - height - 4;
        cands.push({ x: a.x + 5, y, width, height }, { x: a.x - width - 5, y, width, height });
      }
    }
    // Bij de bocht.
    if (pts.length >= 3) {
      const c = pts[1];
      cands.push({ x: c.x + 8, y: c.y - height - 2, width, height }, { x: c.x + 8, y: c.y + 2, width, height });
    }
    e.labelBounds = pick(cands, own);
  }

  // ---- 8. Externe partijen en berichten ----
  const blackBoxes: LaidOutLane[] = [];
  let by = pool.y + pool.height + 50;
  for (const actor of flow.actors) {
    if (usedActors.has(actor.id)) continue;
    const referenced = steps.some((s) => s.sendsTo === actor.id);
    if (!actor.external && !referenced) continue;
    blackBoxes.push({ actorId: actor.id, name: actor.name, bounds: { x: pool.x, y: by, width: pool.width, height: 60 } });
    by += 90;
  }
  const messages: LaidOutMessage[] = [];
  for (const s of steps) {
    const box = blackBoxes.find((b) => b.actorId === s.sendsTo);
    if (!box || s.kind !== 'task') continue;
    const b = shapes[s.id];
    const x0 = b.x + b.width / 2 + 20; // iets naast het midden, vrij van de onderste uitgang
    const yTarget = box.bounds.y;
    const blocked = (x: number, fromY: number) =>
      Object.entries(shapes).some(([id, o]) => id !== s.id && x > o.x - 6 && x < o.x + o.width + 6 && o.y + o.height > fromY && o.y < yTarget);
    let waypoints: Point[] = [{ x: x0, y: b.y + b.height }, { x: x0, y: yTarget }];
    if (blocked(x0, b.y + b.height)) {
      // Eerst naar het kanaal onder de taak, dan opzij naar een vrije kolomruimte, dan omlaag.
      const yGap = yChannels.filter((yc) => yc > b.y + b.height).sort((p, q) => p - q)[0] ?? b.y + b.height + 20;
      const free = xChannels
        .filter((xc) => !blocked(xc, yGap))
        .sort((p, q) => Math.abs(p - x0) - Math.abs(q - x0))[0];
      if (free !== undefined)
        waypoints = [{ x: x0, y: b.y + b.height }, { x: x0, y: yGap }, { x: free, y: yGap }, { x: free, y: yTarget }];
    }
    messages.push({ id: `bericht-${s.id}-${box.actorId}`, sourceId: s.id, actorId: box.actorId, waypoints });
  }

  return { pool, lanes, blackBoxes, messages, shapes, labels, edges };
}

function edgeLabelSize(label: string) {
  const width = Math.min(150, 12 + label.length * 6.2);
  return { width, height: textLines(label, width) * LABEL_LINE_H };
}

/** Schatting van het aantal regels als tekst binnen een breedte wordt afgebroken (12px-lettertype). */
export function textLines(text: string, width: number): number {
  const perLine = Math.max(4, Math.floor((width - 8) / 6.6));
  let lines = 1;
  let current = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const len = word.length;
    if (current === 0) current = len;
    else if (current + 1 + len <= perLine) current += 1 + len;
    else {
      lines++;
      current = len;
    }
    while (current > perLine) {
      lines++;
      current -= perLine;
    }
  }
  return lines;
}

/** Grootte van een vorm; taken groeien mee met de lengte van hun naam. */
function shapeSize(s: Step): { w: number; h: number } {
  if (s.kind !== 'task') return SIZE[s.kind];
  for (const w of [120, 150, 180]) {
    const lines = textLines(s.label, w - 10);
    if (lines <= 4) return { w, h: Math.max(80, lines * 15 + 22) };
  }
  const lines = textLines(s.label, 170);
  return { w: 180, h: Math.max(80, lines * 15 + 22) };
}

function key(a: string, b: string) {
  return `${a}->${b}`;
}

/** Tarjan: sterk samenhangende componenten (iteratief, geen recursiediepte-problemen). */
function stronglyConnected(nodes: string[], next: (id: string) => string[]): string[][] {
  let counter = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const result: string[][] = [];
  for (const root of nodes) {
    if (idx.has(root)) continue;
    const work: { id: string; i: number; out: string[] }[] = [{ id: root, i: 0, out: next(root) }];
    idx.set(root, counter);
    low.set(root, counter++);
    stack.push(root);
    onStack.add(root);
    while (work.length) {
      const top = work[work.length - 1];
      if (top.i < top.out.length) {
        const t = top.out[top.i++];
        if (!idx.has(t)) {
          idx.set(t, counter);
          low.set(t, counter++);
          stack.push(t);
          onStack.add(t);
          work.push({ id: t, i: 0, out: next(t) });
        } else if (onStack.has(t)) {
          low.set(top.id, Math.min(low.get(top.id)!, idx.get(t)!));
        }
      } else {
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1].id;
          low.set(parent, Math.min(low.get(parent)!, low.get(top.id)!));
        }
        if (low.get(top.id) === idx.get(top.id)) {
          const comp: string[] = [];
          let x: string;
          do {
            x = stack.pop()!;
            onStack.delete(x);
            comp.push(x);
          } while (x !== top.id);
          result.push(comp);
        }
      }
    }
  }
  return result;
}

// ---------------- Router ----------------

interface Seg { x1: number; y1: number; x2: number; y2: number }

class Router {
  private segs: Seg[] = [];
  private ports = new Map<string, Set<Side>>(); // bezette uitgangen/ingangen per vorm
  constructor(private shapes: Record<string, Box>) {}

  usedSides(id: string) {
    return this.ports.get(id) ?? new Set<Side>();
  }

  route(source: Step, target: Step, isBack: boolean, xs: number[], ys: number[]): Point[] {
    const s = this.shapes[source.id];
    const t = this.shapes[target.id];
    const sc = center(s);
    const tc = center(t);
    const port = (b: Box, side: Side): Point =>
      side === 'left' ? { x: b.x, y: b.y + b.height / 2 }
      : side === 'right' ? { x: b.x + b.width, y: b.y + b.height / 2 }
      : side === 'top' ? { x: b.x + b.width / 2, y: b.y }
      : { x: b.x + b.width / 2, y: b.y + b.height };

    // Alleen kanalen in de buurt bekijken (sneller, en verre omwegen zijn toch lelijk).
    const lo = Math.min(s.y, t.y);
    const hi = Math.max(s.y + s.height, t.y + t.height);
    const inside = ys.filter((y) => y >= lo && y <= hi);
    const above = ys.filter((y) => y < lo).sort((a, b) => b - a).slice(0, 2);
    const below = ys.filter((y) => y > hi).sort((a, b) => a - b).slice(0, 2);
    ys = [...inside, ...above, ...below];
    const candidates: { pts: Point[]; out: Side; in: Side }[] = [];
    const add = (pts: Point[], out: Side, inn: Side) => candidates.push({ pts: simplify(pts), out, in: inn });
    const offsets = [0, -10, 10, -20, 20];
    const after = xs.filter((x) => x > s.x + s.width && x < t.x).sort((a, b) => a - b); // kanalen tussen bron en doel
    const sR = port(s, 'right');
    const tL = port(t, 'left');

    if (!isBack && t.x > s.x + s.width) {
      // Recht of met één knik in een kanaal tussen bron en doel.
      if (Math.abs(sR.y - tL.y) < 1) add([sR, tL], 'right', 'left');
      for (const x0 of [...after].reverse()) for (const o of offsets) add([sR, { x: x0 + o, y: sR.y }, { x: x0 + o, y: tL.y }, tL], 'right', 'left');
      // Boven/onder uit de bron (vooral voor gateways), dan horizontaal.
      const vSide: Side = tc.y < sc.y ? 'top' : 'bottom';
      if (Math.abs(sc.y - tc.y) > 1) add([port(s, vSide), { x: sc.x, y: tc.y }, tL], vSide, 'left');
      // Naar een gateway in een andere rij: horizontaal tot onder/boven de gateway en dan recht erin (één knik).
      if (target.kind === 'gateway' && Math.abs(sc.y - tc.y) > 1) {
        const inSide: Side = sc.y > tc.y ? 'bottom' : 'top';
        add([sR, { x: tc.x, y: sR.y }, port(t, inSide)], 'right', inSide);
      }
      // Omweg via een horizontaal kanaal.
      const withOffsets = (list: number[]) => list.flatMap((x) => [x, x - 10, x + 10]);
      const x1s = withOffsets(after.slice(0, 1));
      const x2s = withOffsets(after.slice(-1));
      for (const yc of ys)
        for (const o of [0, -6, 6]) {
          const yy = yc + o;
          for (const x2 of x2s) {
            const side: Side = yy < sc.y ? 'top' : 'bottom';
            add([port(s, side), { x: sc.x, y: yy }, { x: x2, y: yy }, { x: x2, y: tL.y }, tL], side, 'left');
            for (const x1 of x1s) if (x1 <= x2) add([sR, { x: x1, y: sR.y }, { x: x1, y: yy }, { x: x2, y: yy }, { x: x2, y: tL.y }, tL], 'right', 'left');
          }
          // In de boven- of onderkant van het doel.
          const inSide: Side = yy < tc.y ? 'top' : 'bottom';
          for (const x1 of x1s) add([sR, { x: x1, y: sR.y }, { x: x1, y: yy }, { x: tc.x, y: yy }, port(t, inSide)], 'right', inSide);
        }
    } else {
      // Terugloop of doel in dezelfde/eerdere kolom: via een horizontaal kanaal.
      const right = xs.filter((x) => x > s.x + s.width).sort((a, b) => a - b)[0];
      for (const yc of ys)
        for (const o of [0, -6, 6]) {
          const yy = yc + o;
          const outSide: Side = yy < sc.y ? 'top' : 'bottom';
          const inSide: Side = yy < tc.y ? 'top' : 'bottom';
          add([port(s, outSide), { x: sc.x, y: yy }, { x: tc.x, y: yy }, port(t, inSide)], outSide, inSide);
          if (right !== undefined)
            for (const o of [0, -10, 10]) add([sR, { x: right + o, y: sR.y }, { x: right + o, y: yy }, { x: tc.x, y: yy }, port(t, inSide)], 'right', inSide);
          const leftOfT = Math.max(...xsBefore(xs, t.x));
          if (Number.isFinite(leftOfT))
            for (const o of [0, -10, 10]) {
              add([port(s, outSide), { x: sc.x, y: yy }, { x: leftOfT + o, y: yy }, { x: leftOfT + o, y: tc.y }, tL], outSide, 'left');
              if (right !== undefined) add([sR, { x: right, y: sR.y }, { x: right, y: yy }, { x: leftOfT + o, y: yy }, { x: leftOfT + o, y: tc.y }, tL], 'right', 'left');
            }
        }
    }

    let best = candidates[0];
    let bestScore = Infinity;
    for (const c of candidates) {
      const score = this.score(c.pts, source.id, target.id, c.out, c.in, source.kind === 'gateway', bestScore, target.kind === 'gateway' ? gatewayEntry(sc, tc, successors(target).map((id) => this.shapes[id]).filter(Boolean).map(center)) : undefined);
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (!best) {
      best = { pts: [port(s, 'right'), port(t, 'left')], out: 'right', in: 'left' };
    }
    this.claim(source.id, best.out);
    this.claim(target.id, best.in);
    for (let i = 0; i < best.pts.length - 1; i++) {
      const a = best.pts[i];
      const b = best.pts[i + 1];
      this.segs.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    }
    return best.pts;
  }

  private claim(id: string, side: Side) {
    if (!this.ports.has(id)) this.ports.set(id, new Set());
    this.ports.get(id)!.add(side);
  }

  private score(pts: Point[], from: string, to: string, out: Side, inn: Side, fromGateway: boolean, limit = Infinity, preferIn?: Side): number {
    let score = (pts.length - 2) * 30;
    // Naar een gateway: binnenkomen aan de kant waar de bron ligt (zelfde rij → links, eronder → onder, erboven → boven).
    if (preferIn && inn !== preferIn) score += inn === 'left' || preferIn === 'left' ? 90 : 250;
    if (fromGateway && this.usedSides(from).has(out)) score += 3000;
    if (score >= limit) return score;
    let length = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      length += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      // Door een vorm heen: zwaar bestraffen.
      for (const [id, box] of Object.entries(this.shapes)) {
        const isEnd = id === from || id === to;
        const pad = isEnd ? -1 : 8;
        if (segmentHitsBox(a, b, box, pad)) {
          // Eerste en laatste segment raken bron/doel altijd; alleen erdoorheen telt.
          if (isEnd && (i === 0 || i === pts.length - 2)) continue;
          score += isEnd ? 4000 : 10000;
        }
      }
      if (score >= limit) return score;
      // Over een bestaande lijn heen (overlap) en kruisingen.
      for (const seg of this.segs) {
        score += overlap(a, b, seg) * 6;
        if (crosses(a, b, seg)) score += 25;
      }
      if (score >= limit) return score;
    }
    if (!fromGateway && this.usedSides(from).has(out)) score += 200;
    // Inkomend van een andere kant dan uitgaand bij hetzelfde doel kan, maar liever links (behalve bij gateways, zie boven).
    if (!preferIn && inn !== 'left') score += 40;
    if (this.usedSides(to).has(inn) && inn !== 'left') score += 400;
    score += length * 0.15;
    return score;
  }
}

/**
 * Logische ingang van een gateway, gezien vanaf de bron: zelfde rij → links, eronder → onder, erboven → boven.
 * Maar niet aan een kant die een uitgaande tak nodig heeft (een tak naar beneden gaat onderuit): dan links.
 */
function gatewayEntry(source: Point, gateway: Point, targets: Point[]): Side {
  if (Math.abs(source.y - gateway.y) < 20) return 'left';
  const side: Side = source.y > gateway.y ? 'bottom' : 'top';
  const needed = targets.some((t) => (side === 'bottom' ? t.y > gateway.y + 20 : t.y < gateway.y - 20));
  return needed ? 'left' : side;
}

function xsBefore(xs: number[], x: number) {
  return xs.filter((v) => v < x);
}

function center(b: Box): Point {
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Verwijdert dubbele en rechtlijnige tussenpunten. */
function simplify(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const q = { x: Math.round(p.x), y: Math.round(p.y) };
    const last = out[out.length - 1];
    if (last && last.x === q.x && last.y === q.y) continue;
    if (out.length >= 2) {
      const prev = out[out.length - 2];
      if ((prev.x === last.x && last.x === q.x) || (prev.y === last.y && last.y === q.y)) {
        out[out.length - 1] = q;
        continue;
      }
    }
    out.push(q);
  }
  return out;
}

function boxesOverlap(a: Box, b: Box, pad: number) {
  return a.x < b.x + b.width + pad && b.x < a.x + a.width + pad && a.y < b.y + b.height + pad && b.y < a.y + a.height + pad;
}

function segmentHitsBox(a: Point, b: Point, box: Box, pad: number): boolean {
  const x1 = box.x - pad;
  const x2 = box.x + box.width + pad;
  const y1 = box.y - pad;
  const y2 = box.y + box.height + pad;
  if (a.x === b.x) {
    const lo = Math.min(a.y, b.y);
    const hi = Math.max(a.y, b.y);
    return a.x > x1 && a.x < x2 && hi > y1 && lo < y2;
  }
  const lo = Math.min(a.x, b.x);
  const hi = Math.max(a.x, b.x);
  return a.y > y1 && a.y < y2 && hi > x1 && lo < x2;
}

function overlap(a: Point, b: Point, s: Seg): number {
  if (a.x === b.x && s.x1 === s.x2 && Math.abs(a.x - s.x1) < 9) {
    return Math.max(0, Math.min(Math.max(a.y, b.y), Math.max(s.y1, s.y2)) - Math.max(Math.min(a.y, b.y), Math.min(s.y1, s.y2)));
  }
  if (a.y === b.y && s.y1 === s.y2 && Math.abs(a.y - s.y1) < 9) {
    return Math.max(0, Math.min(Math.max(a.x, b.x), Math.max(s.x1, s.x2)) - Math.max(Math.min(a.x, b.x), Math.min(s.x1, s.x2)));
  }
  return 0;
}

function crosses(a: Point, b: Point, s: Seg): boolean {
  const vert = a.x === b.x;
  const sVert = s.x1 === s.x2;
  if (vert === sVert) return false;
  const [v, h] = vert ? [{ x: a.x, y1: Math.min(a.y, b.y), y2: Math.max(a.y, b.y) }, { y: s.y1, x1: Math.min(s.x1, s.x2), x2: Math.max(s.x1, s.x2) }]
    : [{ x: s.x1, y1: Math.min(s.y1, s.y2), y2: Math.max(s.y1, s.y2) }, { y: a.y, x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x) }];
  return v.x > h.x1 && v.x < h.x2 && h.y > v.y1 && h.y < v.y2;
}
