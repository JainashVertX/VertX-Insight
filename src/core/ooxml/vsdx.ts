import { decodeXml } from '../importers';
import { xmlEscape as x } from '../report';
import { createZip } from '../zip';

// Visio-export (.vsdx) zonder dependencies, rechtstreeks uit BPMN 2.0-XML met diagraminformatie (DI).
// Zo komen handmatige aanpassingen in de editor mee. Vormen zijn gewone Visio-vormen in BPMN-stijl
// (geen BPMN-stencil); pijlen zijn aan de vormen gekoppeld (Connects).

const PX = 96; // bpmn-js-pixels per inch
const ACCENT = '#293373';

interface Sem {
  tag: string;
  name: string;
  attrs: string;
  doc?: string;
}
interface DiShape {
  el: string;
  b: { x: number; y: number; w: number; h: number };
  label?: { x: number; y: number; w: number; h: number };
}
interface DiEdge {
  el: string;
  points: { x: number; y: number }[];
  label?: { x: number; y: number; w: number; h: number };
}

const attr = (s: string, n: string) => {
  const m = s.match(new RegExp(`\\b${n}="([^"]*)"`));
  return m ? decodeXml(m[1]) : undefined;
};
const bounds = (s: string) => {
  const m = s.match(/<(?:[\w-]+:)?Bounds\b[^>]*>/);
  return m ? { x: +attr(m[0], 'x')!, y: +attr(m[0], 'y')!, w: +attr(m[0], 'width')!, h: +attr(m[0], 'height')! } : undefined;
};

function parse(xml: string) {
  const sem = new Map<string, Sem>();
  const opens = [...xml.matchAll(/<(?:(?!bpmndi|dc|di)[\w-]+:)?(\w+)\b([^>]*\bid="[^"]*"[^>]*)>/g)];
  opens.forEach((m, i) => {
    const id = attr(m[2], 'id')!;
    // documentatie: tussen deze tag en de volgende tag met een id
    const chunk = m[2].endsWith('/') ? '' : xml.slice(m.index! + m[0].length, i + 1 < opens.length ? opens[i + 1].index : xml.length);
    const doc = chunk.match(/<(?:[\w-]+:)?documentation[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?documentation>/)?.[1];
    sem.set(id, { tag: m[1], name: (attr(m[2], 'name') ?? '').replace(/\s+/g, ' ').trim(), attrs: m[2], doc: doc ? decodeXml(doc).trim() : undefined });
  });
  // rol (lane) per stap
  const laneOf = new Map<string, string>();
  for (const l of xml.matchAll(/<((?:[\w-]+:)?lane)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const laneName = (attr(l[2], 'name') ?? '').trim();
    for (const r of l[3].matchAll(/<(?:[\w-]+:)?flowNodeRef>([\s\S]*?)<\/(?:[\w-]+:)?flowNodeRef>/g)) laneOf.set(r[1].trim(), laneName);
  }
  const shapes: DiShape[] = [];
  for (const m of xml.matchAll(/<(?:[\w-]+:)?BPMNShape\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?BPMNShape>/g)) {
    const el = attr(m[1], 'bpmnElement');
    const b = bounds(m[2].replace(/<(?:[\w-]+:)?BPMNLabel[\s\S]*?<\/(?:[\w-]+:)?BPMNLabel>/, ''));
    const lab = m[2].match(/<(?:[\w-]+:)?BPMNLabel[\s\S]*?<\/(?:[\w-]+:)?BPMNLabel>/);
    if (el && b) shapes.push({ el, b, label: lab ? bounds(lab[0]) : undefined });
  }
  const edges: DiEdge[] = [];
  for (const m of xml.matchAll(/<(?:[\w-]+:)?BPMNEdge\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?BPMNEdge>/g)) {
    const el = attr(m[1], 'bpmnElement');
    const points = [...m[2].matchAll(/<(?:[\w-]+:)?waypoint\b[^>]*>/g)].map((w) => ({ x: +attr(w[0], 'x')!, y: +attr(w[0], 'y')! }));
    const lab = m[2].match(/<(?:[\w-]+:)?BPMNLabel[\s\S]*?<\/(?:[\w-]+:)?BPMNLabel>/);
    if (el && points.length >= 2) edges.push({ el, points, label: lab ? bounds(lab[0]) : undefined });
  }
  return { sem, shapes, edges, laneOf };
}

/** BPMN-elementtype in het Nederlands (voor de shapegegevens in Visio). */
const TYPE_NL: Record<string, string> = {
  participant: 'Pool (deelnemer)',
  lane: 'Lane (rol)',
  task: 'Taak',
  userTask: 'Gebruikerstaak',
  serviceTask: 'Systeemtaak',
  manualTask: 'Handmatige taak',
  sendTask: 'Verzendtaak',
  receiveTask: 'Ontvangsttaak',
  scriptTask: 'Scripttaak',
  businessRuleTask: 'Bedrijfsregeltaak',
  subProcess: 'Deelproces',
  callActivity: 'Aanroepactiviteit',
  exclusiveGateway: 'Exclusieve gateway (of)',
  parallelGateway: 'Parallelle gateway (en)',
  inclusiveGateway: 'Inclusieve gateway (en/of)',
  eventBasedGateway: 'Gebeurtenisgebaseerde gateway',
  complexGateway: 'Complexe gateway',
  startEvent: 'Startgebeurtenis',
  endEvent: 'Eindgebeurtenis',
  intermediateCatchEvent: 'Tussengebeurtenis (ontvangen)',
  intermediateThrowEvent: 'Tussengebeurtenis (versturen)',
  boundaryEvent: 'Randgebeurtenis',
  sequenceFlow: 'Volgordestroom',
  messageFlow: 'Berichtstroom',
  textAnnotation: 'Tekstannotatie',
};

/** Shapegegevens (Visio: rechtsklik → Gegevens → Shapegegevens). Lege velden worden overgeslagen. */
function shapeData(fields: [key: string, label: string, value: string | undefined][]): string {
  const rows = fields
    .filter(([, , v]) => v !== undefined && v !== '')
    .map(
      ([key, label, value], i) =>
        `<Row N="${key}">${cell('Value', value!, ' U="STR"')}${cell('Prompt', '')}${cell('Label', label)}${cell('Format', '')}${cell('SortKey', String(i).padStart(2, '0'))}${cell('Type', 0)}${cell('Invisible', 0)}${cell('Verify', 0)}${cell('DataLinked', 0)}${cell('LangID', 'nl-NL')}${cell('Calendar', 0)}</Row>`,
    );
  return rows.length ? `<Section N="Property">${rows.join('')}</Section>` : '';
}

/** Splitst onze documentatie ("…\n\nBron: "…"\n\nAanname: …") in losse velden. */
function splitDoc(doc?: string) {
  if (!doc) return { description: undefined, source: undefined, assumption: undefined };
  const parts = doc.split(/\n\s*\n/);
  const source = parts.find((p) => p.startsWith('Bron:'))?.replace(/^Bron:\s*/, '').replace(/^"|"$/g, '');
  const assumption = parts.find((p) => p.startsWith('Aanname:'))?.replace(/^Aanname:\s*/, '');
  const description = parts.filter((p) => !p.startsWith('Bron:') && !p.startsWith('Aanname:')).join('\n\n') || undefined;
  return { description, source, assumption };
}

const n = (v: number) => (Number.isFinite(v) ? Math.round(v * 10000) / 10000 + 0 : 0).toString();
const cell = (name: string, v: number | string, extra = '') => `<Cell N="${name}" V="${typeof v === 'number' ? n(v) : x(v)}"${extra}/>`;

export function bpmnXmlToVsdx(bpmnXml: string, title = 'Procesmodel'): Uint8Array {
  const { sem, shapes, edges, laneOf } = parse(bpmnXml);
  const all = [...shapes.map((s) => s.b), ...shapes.flatMap((s) => (s.label ? [s.label] : [])), ...edges.flatMap((e) => e.points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })))];
  const minX = Math.min(...all.map((b) => b.x)) - 30;
  const minY = Math.min(...all.map((b) => b.y)) - 30;
  const maxX = Math.max(...all.map((b) => b.x + b.w)) + 30;
  const maxY = Math.max(...all.map((b) => b.y + b.h)) + 30;
  const pageW = (maxX - minX) / PX;
  const pageH = (maxY - minY) / PX;
  // BPMN: oorsprong linksboven, y omlaag. Visio: inches, oorsprong linksonder, y omhoog.
  const X = (px: number) => (px - minX) / PX;
  const Y = (py: number) => (maxY - py) / PX;

  let nextId = 1;
  const visioId = new Map<string, number>();
  const out: string[] = [];
  const connects: string[] = [];

  const text = (t: string, sizePt = 9, opts: { bold?: boolean; color?: string } = {}) =>
    `<Section N="Character"><Row IX="0">${cell('Size', sizePt / 72)}${cell('Color', opts.color ?? '#222222')}${opts.bold ? cell('Style', 1) : ''}</Row></Section><Section N="Paragraph"><Row IX="0">${cell('HorzAlign', 1)}</Row></Section><Text>${x(t)}</Text>`;

  function box(
    id: string | null,
    b: { x: number; y: number; w: number; h: number },
    o: {
      geom: 'rect' | 'ellipse' | 'diamond' | 'none';
      label?: string;
      lineWeightPt?: number;
      lineColor?: string;
      fill?: string;
      rounding?: number;
      size?: number;
      bold?: boolean;
      textAngle?: number;
      textBox?: { x: number; y: number; w: number; h: number }; // in BPMN-px, absoluut
      vAlign?: number;
      data?: string;
    },
  ) {
    const sid = nextId++;
    if (id) visioId.set(id, sid);
    const w = b.w / PX;
    const h = b.h / PX;
    const cells = [
      cell('PinX', X(b.x) + w / 2),
      cell('PinY', Y(b.y) - h / 2),
      cell('Width', w),
      cell('Height', h),
      cell('LocPinX', w / 2),
      cell('LocPinY', h / 2),
      cell('LineWeight', (o.lineWeightPt ?? 1) / 72),
      cell('LineColor', o.lineColor ?? '#222222'),
      cell('FillForegnd', !o.fill || o.fill === 'none' ? '#FFFFFF' : o.fill),
      cell('FillPattern', o.fill === 'none' ? 0 : 1),
      cell('LinePattern', o.geom === 'none' ? 0 : 1),
      cell('Rounding', o.rounding ?? 0),
      cell('VerticalAlign', o.vAlign ?? 1),
      cell('LeftMargin', 2 / 72),
      cell('RightMargin', 2 / 72),
      cell('TopMargin', 2 / 72),
      cell('BottomMargin', 2 / 72),
    ];
    if (o.textBox) {
      const t = o.textBox;
      cells.push(cell('TxtPinX', X(t.x) + t.w / PX / 2 - X(b.x)), cell('TxtPinY', Y(t.y) - t.h / PX / 2 - (Y(b.y) - h)), cell('TxtWidth', t.w / PX + 0.1), cell('TxtHeight', t.h / PX), cell('TxtLocPinX', (t.w / PX + 0.1) / 2), cell('TxtLocPinY', t.h / PX / 2));
    }
    if (o.textAngle) cells.push(cell('TxtAngle', o.textAngle), cell('TxtPinX', w / 2), cell('TxtPinY', h / 2), cell('TxtWidth', h), cell('TxtHeight', w), cell('TxtLocPinX', h / 2), cell('TxtLocPinY', w / 2));
    let geom = '';
    if (o.geom === 'rect')
      geom = `<Section N="Geometry" IX="0"><Row T="MoveTo" IX="1">${cell('X', 0)}${cell('Y', 0)}</Row><Row T="LineTo" IX="2">${cell('X', w)}${cell('Y', 0)}</Row><Row T="LineTo" IX="3">${cell('X', w)}${cell('Y', h)}</Row><Row T="LineTo" IX="4">${cell('X', 0)}${cell('Y', h)}</Row><Row T="LineTo" IX="5">${cell('X', 0)}${cell('Y', 0)}</Row></Section>`;
    else if (o.geom === 'diamond')
      geom = `<Section N="Geometry" IX="0"><Row T="MoveTo" IX="1">${cell('X', w / 2)}${cell('Y', 0)}</Row><Row T="LineTo" IX="2">${cell('X', w)}${cell('Y', h / 2)}</Row><Row T="LineTo" IX="3">${cell('X', w / 2)}${cell('Y', h)}</Row><Row T="LineTo" IX="4">${cell('X', 0)}${cell('Y', h / 2)}</Row><Row T="LineTo" IX="5">${cell('X', w / 2)}${cell('Y', 0)}</Row></Section>`;
    else if (o.geom === 'ellipse')
      geom = `<Section N="Geometry" IX="0"><Row T="Ellipse" IX="1">${cell('X', w / 2)}${cell('Y', h / 2)}${cell('A', w)}${cell('B', h / 2)}${cell('C', w / 2)}${cell('D', h)}</Row></Section>`;
    out.push(`<Shape ID="${sid}" Type="Shape" LineStyle="0" FillStyle="0" TextStyle="0">${cells.join('')}${o.data ?? ''}${geom}${o.label ? text(o.label, o.size ?? 9, { bold: o.bold }) : ''}</Shape>`);
    return sid;
  }

  // Volgorde: pools en lanes eerst (achtergrond), dan knopen, dan pijlen.
  const order = (s: DiShape) => {
    const t = sem.get(s.el)?.tag ?? '';
    return t === 'participant' ? 0 : t === 'lane' ? 1 : 2;
  };
  for (const s of [...shapes].sort((a, b) => order(a) - order(b))) {
    const se = sem.get(s.el);
    if (!se) continue;
    const t = se.tag;
    const d = splitDoc(se.doc);
    const data = shapeData([
      ['BpmnType', 'BPMN-type', TYPE_NL[t] ?? t],
      ['Naam', 'Naam', se.name],
      ['Rol', 'Rol (lane)', laneOf.get(s.el)],
      ['Omschrijving', 'Omschrijving', d.description],
      ['Bron', 'Bron (citaat)', d.source],
      ['Aanname', 'Aanname', d.assumption],
      ['Id', 'BPMN-id', s.el],
    ]);
    if (t === 'participant') {
      const collapsed = !new RegExp(`processRef="`).test(se.attrs);
      box(s.el, s.b, { geom: 'rect', fill: collapsed ? '#F4F7F7' : '#FFFFFF', lineColor: '#555555', lineWeightPt: 1.25, data });
      // kopstrook met de naam (verticaal), of bij een ingeklapte pool de naam in het midden
      if (collapsed) box(null, s.b, { geom: 'none', fill: 'none', label: se.name, size: 10, bold: true });
      else box(null, { x: s.b.x, y: s.b.y, w: 30, h: s.b.h }, { geom: 'rect', fill: '#F2F2F2', lineColor: '#555555', label: se.name, size: 10, bold: true, textAngle: Math.PI / 2 });
    } else if (t === 'lane') {
      box(s.el, s.b, { geom: 'rect', fill: 'none', lineColor: '#999999', lineWeightPt: 0.75, data });
      box(null, { x: s.b.x, y: s.b.y, w: 30, h: s.b.h }, { geom: 'rect', fill: '#F4F7F7', lineColor: '#999999', lineWeightPt: 0.75, label: se.name, size: 9, textAngle: Math.PI / 2 });
    } else if (/Task$|^task$|^subProcess$|^callActivity$/.test(t)) {
      box(s.el, s.b, { geom: 'rect', rounding: 10 / PX, lineColor: '#222222', label: se.name, size: 9, fill: t === 'subProcess' ? '#F4F7F7' : '#FFFFFF', data });
    } else if (/Gateway$/.test(t)) {
      const sid = box(s.el, s.b, { geom: 'diamond', label: se.name || undefined, size: 8, textBox: s.label, vAlign: 0, data });
      // markering in het midden: X (exclusief), + (parallel), O (inclusief)
      const mark = t === 'parallelGateway' ? '+' : t === 'inclusiveGateway' ? '○' : t === 'eventBasedGateway' ? '⬠' : '×';
      box(null, s.b, { geom: 'none', fill: 'none', label: mark, size: 16, bold: true });
      void sid;
    } else if (/Event$/.test(t)) {
      const end = t === 'endEvent';
      box(s.el, s.b, { geom: 'ellipse', lineWeightPt: end ? 3 : 1, fill: '#FFFFFF', label: se.name || undefined, size: 8, textBox: s.label, vAlign: 0, data });
    } else if (t === 'textAnnotation') {
      box(s.el, s.b, { geom: 'none', fill: 'none', label: decodeXml(bpmnXml.match(new RegExp(`id="${s.el}"[\\s\\S]*?<(?:[\\w-]+:)?text>([\\s\\S]*?)<`))?.[1] ?? ''), size: 8 });
    } else {
      box(s.el, s.b, { geom: 'rect', label: se.name || undefined, size: 8, data });
    }
  }

  for (const e of edges) {
    const se = sem.get(e.el);
    if (!se) continue;
    const message = se.tag === 'messageFlow';
    const pts = e.points.map((p) => ({ x: X(p.x), y: Y(p.y) }));
    const x0 = Math.min(...pts.map((p) => p.x));
    const y0 = Math.min(...pts.map((p) => p.y));
    const w = Math.max(0.01, Math.max(...pts.map((p) => p.x)) - x0);
    const h = Math.max(0.01, Math.max(...pts.map((p) => p.y)) - y0);
    const sid = nextId++;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const rows = pts.map((p, i) => `<Row T="${i ? 'LineTo' : 'MoveTo'}" IX="${i + 1}">${cell('X', p.x - x0)}${cell('Y', p.y - y0)}</Row>`).join('');
    const cells = [
      cell('PinX', x0 + w / 2),
      cell('PinY', y0 + h / 2),
      cell('Width', w),
      cell('Height', h),
      cell('LocPinX', w / 2),
      cell('LocPinY', h / 2),
      cell('BeginX', first.x),
      cell('BeginY', first.y),
      cell('EndX', last.x),
      cell('EndY', last.y),
      cell('ObjType', 2),
      cell('LineWeight', 1 / 72),
      cell('LineColor', message ? '#555555' : '#222222'),
      cell('LinePattern', message ? 2 : 1),
      cell('EndArrow', message ? 4 : 4),
      cell('BeginArrow', message ? 10 : 0),
      cell('EndArrowSize', 1),
    ];
    if (e.label && se.name) {
      const t = e.label;
      cells.push(cell('TxtPinX', X(t.x) + t.w / PX / 2 - x0), cell('TxtPinY', Y(t.y) - t.h / PX / 2 - y0), cell('TxtWidth', t.w / PX + 0.15), cell('TxtHeight', t.h / PX), cell('TxtLocPinX', (t.w / PX + 0.15) / 2), cell('TxtLocPinY', t.h / PX / 2));
    }
    const srcName = sem.get(attr(se.attrs, 'sourceRef') ?? '')?.name;
    const tgtName = sem.get(attr(se.attrs, 'targetRef') ?? '')?.name;
    const cond = bpmnXml.match(new RegExp(`id="${e.el}"[^>]*>[\\s\\S]*?<(?:[\\w-]+:)?conditionExpression[^>]*>([\\s\\S]*?)<`))?.[1];
    const data = shapeData([
      ['BpmnType', 'BPMN-type', TYPE_NL[se.tag] ?? se.tag],
      ['Naam', 'Naam / voorwaarde', se.name || (cond ? decodeXml(cond).trim() : undefined)],
      ['Van', 'Van', srcName || attr(se.attrs, 'sourceRef')],
      ['Naar', 'Naar', tgtName || attr(se.attrs, 'targetRef')],
      ['Id', 'BPMN-id', e.el],
    ]);
    out.push(
      `<Shape ID="${sid}" Type="Shape" LineStyle="0" FillStyle="0" TextStyle="0">${cells.join('')}${data}<Section N="Geometry" IX="0">${cell('NoFill', 1)}${rows}</Section>${
        se.name ? text(se.name, 8, { color: '#333333' }) : ''
      }</Shape>`,
    );
    const from = visioId.get(attr(se.attrs, 'sourceRef') ?? '');
    const to = visioId.get(attr(se.attrs, 'targetRef') ?? '');
    if (from) connects.push(`<Connect FromSheet="${sid}" FromCell="BeginX" FromPart="9" ToSheet="${from}" ToCell="PinX" ToPart="3"/>`);
    if (to) connects.push(`<Connect FromSheet="${sid}" FromCell="EndX" FromPart="12" ToSheet="${to}" ToCell="PinX" ToPart="3"/>`);
  }

  const page = `<?xml version="1.0" encoding="utf-8"?>
<PageContents xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xml:space="preserve"><Shapes>${out.join('')}</Shapes>${connects.length ? `<Connects>${connects.join('')}</Connects>` : ''}</PageContents>`;

  const ns = 'xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xml:space="preserve"';
  const document = `<?xml version="1.0" encoding="utf-8"?>
<VisioDocument ${ns}><DocumentSettings TopPage="0" DefaultTextStyle="0" DefaultLineStyle="0" DefaultFillStyle="0" DefaultGuideStyle="0"><GlueSettings>9</GlueSettings><SnapSettings>295</SnapSettings><SnapExtensions>34</SnapExtensions><DynamicGridEnabled>0</DynamicGridEnabled><ProtectStyles>0</ProtectStyles><ProtectShapes>0</ProtectShapes><ProtectMasters>0</ProtectMasters><ProtectBkgnds>0</ProtectBkgnds></DocumentSettings><Colors><ColorEntry IX="0" RGB="#000000"/><ColorEntry IX="1" RGB="#FFFFFF"/><ColorEntry IX="2" RGB="${ACCENT}"/></Colors><FaceNames><FaceName NameU="Calibri" UnicodeRanges="-536859905 -1073732485 9 0" CharSets="536871423 0" Panos="2 15 5 2 2 2 4 3 2 4" Flags="325"/></FaceNames><StyleSheets><StyleSheet ID="0" NameU="No Style" IsCustomNameU="1" Name="No Style" IsCustomName="1">${[
    cell('EnableLineProps', 1),
    cell('EnableFillProps', 1),
    cell('EnableTextProps', 1),
    cell('HideForApply', 0),
    cell('LineWeight', 0.01041666666666667),
    cell('LineColor', '#000000'),
    cell('LinePattern', 1),
    cell('Rounding', 0),
    cell('EndArrowSize', 2),
    cell('BeginArrow', 0),
    cell('EndArrow', 0),
    cell('LineCap', 0),
    cell('BeginArrowSize', 2),
    cell('LineColorTrans', 0),
    cell('CompoundType', 0),
    cell('FillForegnd', '#FFFFFF'),
    cell('FillBkgnd', '#FFFFFF'),
    cell('FillPattern', 1),
    cell('ShdwForegnd', '#000000'),
    cell('ShdwPattern', 0),
    cell('FillForegndTrans', 0),
    cell('FillBkgndTrans', 0),
    cell('ShdwForegndTrans', 0),
    cell('LeftMargin', 0.05555555555555555),
    cell('RightMargin', 0.05555555555555555),
    cell('TopMargin', 0.05555555555555555),
    cell('BottomMargin', 0.05555555555555555),
    cell('VerticalAlign', 1),
    cell('TextBkgnd', 0),
    cell('DefaultTabStop', 0.5),
    cell('TextDirection', 0),
    cell('TextBkgndTrans', 0),
  ].join('')}<Section N="Character"><Row IX="0">${cell('Color', '#000000')}${cell('Style', 0)}${cell('Size', 0.1666666666666667)}</Row></Section><Section N="Paragraph"><Row IX="0">${cell('HorzAlign', 1)}</Row></Section></StyleSheet></StyleSheets><DocumentSheet NameU="TheDoc" IsCustomNameU="1" Name="TheDoc" IsCustomName="1" LineStyle="0" FillStyle="0" TextStyle="0">${cell('OutputFormat', 0)}${cell('LockPreview', 0)}${cell('AddMarkup', 0)}${cell('ViewMarkup', 0)}${cell('DocLockReplace', 0, ' U="BOOL"')}${cell('NoCoauth', 0, ' U="BOOL"')}${cell('DocLockDuplicatePage', 0, ' U="BOOL"')}${cell('PreviewQuality', 0)}${cell('PreviewScope', 0)}${cell('DocLangID', 1043)}</DocumentSheet></VisioDocument>`;

  const pages = `<?xml version="1.0" encoding="utf-8"?>
<Pages ${ns}><Page ID="0" NameU="${x(title.slice(0, 30) || 'Procesmodel')}" IsCustomNameU="1" Name="${x(title.slice(0, 30) || 'Procesmodel')}" IsCustomName="1" ViewScale="-1" ViewCenterX="${n(pageW / 2)}" ViewCenterY="${n(pageH / 2)}"><PageSheet LineStyle="0" FillStyle="0" TextStyle="0">${cell('PageWidth', pageW)}${cell('PageHeight', pageH)}${cell('ShdwOffsetX', 0.125)}${cell('ShdwOffsetY', -0.125)}${cell('PageScale', 1, ' U="IN_F"')}${cell('DrawingScale', 1, ' U="IN_F"')}${cell('DrawingSizeType', 0)}${cell('DrawingScaleType', 0)}${cell('InhibitSnap', 0)}${cell('PageLockReplace', 0, ' U="BOOL"')}${cell('PageLockDuplicate', 0, ' U="BOOL"')}${cell('UIVisibility', 0)}${cell('ShdwType', 0)}${cell('ShdwObliqueAngle', 0)}${cell('ShdwScaleFactor', 1)}${cell('DrawingResizeType', 1)}${cell('PageShapeSplit', 1)}${cell('PrintPageOrientation', pageW > pageH ? 2 : 1)}</PageSheet><Rel r:id="rPage1"/></Page></Pages>`;

  const files = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/><Override PartName="/visio/pages/pages.xml" ContentType="application/vnd.ms-visio.pages+xml"/><Override PartName="/visio/windows.xml" ContentType="application/vnd.ms-visio.windows+xml"/><Override PartName="/visio/pages/page1.xml" ContentType="application/vnd.ms-visio.page+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="utf-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/document" Target="visio/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    },
    {
      name: 'docProps/core.xml',
      data: `<?xml version="1.0" encoding="utf-8"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(title)}</dc:title><dc:creator>VertX Insight</dc:creator></cp:coreProperties>`,
    },
    {
      name: 'docProps/app.xml',
      data: `<?xml version="1.0" encoding="utf-8"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>VertX Insight</Application></Properties>`,
    },
    { name: 'visio/document.xml', data: document },
    {
      name: 'visio/_rels/document.xml.rels',
      data: `<?xml version="1.0" encoding="utf-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/pages" Target="pages/pages.xml"/><Relationship Id="rId2" Type="http://schemas.microsoft.com/visio/2010/relationships/windows" Target="windows.xml"/></Relationships>`,
    },
    {
      name: 'visio/windows.xml',
      data: `<?xml version="1.0" encoding="utf-8"?>
<Windows ClientWidth="1600" ClientHeight="900" ${ns}><Window ID="0" WindowType="Drawing" WindowState="1073741824" WindowLeft="-8" WindowTop="-31" WindowWidth="1616" WindowHeight="939" ContainerType="Page" Page="0" ViewScale="-1" ViewCenterX="${n(pageW / 2)}" ViewCenterY="${n(pageH / 2)}"><ShowRulers>1</ShowRulers><ShowGrid>0</ShowGrid><ShowPageBreaks>0</ShowPageBreaks><ShowGuides>1</ShowGuides><ShowConnectionPoints>1</ShowConnectionPoints><GlueSettings>9</GlueSettings><SnapSettings>295</SnapSettings><SnapExtensions>34</SnapExtensions><SnapAngles/><DynamicGridEnabled>0</DynamicGridEnabled><TabSplitterPos>0.5</TabSplitterPos></Window></Windows>`,
    },
    { name: 'visio/pages/pages.xml', data: pages },
    {
      name: 'visio/pages/_rels/pages.xml.rels',
      data: `<?xml version="1.0" encoding="utf-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rPage1" Type="http://schemas.microsoft.com/visio/2010/relationships/page" Target="page1.xml"/></Relationships>`,
    },
    { name: 'visio/pages/page1.xml', data: page },
  ];
  return createZip(files);
}
