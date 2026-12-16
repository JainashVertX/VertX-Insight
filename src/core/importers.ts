// Tekst halen uit PowerPoint, Excel, Visio en BPMN, zonder dependencies.
// De zip-inhoud komt van readZip(); hier alleen XML → leesbare tekst.

const dec = new TextDecoder();
const str = (b?: Uint8Array) => (b ? dec.decode(b) : '');

export function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
  return m ? decodeXml(m[1]) : undefined;
};
const byNumber = (prefix: RegExp) => (a: string, b: string) => Number(a.match(prefix)?.[1] ?? 0) - Number(b.match(prefix)?.[1] ?? 0);

/** PowerPoint: tekst per dia (per alinea een regel), plus sprekersnotities. */
export function pptxToText(files: Map<string, Uint8Array>): string {
  const paragraphs = (xml: string) =>
    [...xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)]
      .map((p) => [...p[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => decodeXml(t[1])).join(''))
      .map((l) => l.trim())
      .filter(Boolean);
  const slides = [...files.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(byNumber(/slide(\d+)\.xml/));
  return slides
    .map((name, i) => {
      const n = name.match(/slide(\d+)/)![1];
      const notes = paragraphs(str(files.get(`ppt/notesSlides/notesSlide${n}.xml`))).filter((l) => !/^\d+$/.test(l));
      return [`## Dia ${i + 1}`, ...paragraphs(str(files.get(name))), ...(notes.length ? ['Notities:', ...notes] : [])].join('\n');
    })
    .join('\n\n');
}

/** Excel: per werkblad de rijen, cellen gescheiden door " | ". */
export function xlsxToText(files: Map<string, Uint8Array>): string {
  const shared = [...str(files.get('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1])).join(''),
  );
  const wb = str(files.get('xl/workbook.xml'));
  const rels = str(files.get('xl/_rels/workbook.xml.rels'));
  const sheets = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => {
    const rid = attr(m[0], 'r:id');
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].find((r) => attr(r[0], 'Id') === rid);
    const target = rel ? attr(rel[0], 'Target')!.replace(/^\/?(xl\/)?/, '') : '';
    return { name: attr(m[0], 'name') ?? 'Blad', path: `xl/${target}` };
  });
  const out: string[] = [];
  for (const sh of sheets) {
    const xml = str(files.get(sh.path));
    const rows: string[] = [];
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const type = attr(`<c ${c[1]}>`, 't');
        const inner = c[2] ?? '';
        let v = '';
        if (type === 's') v = shared[Number(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1])] ?? '';
        else if (type === 'inlineStr') v = [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1])).join('');
        else v = decodeXml(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '');
        cells.push(v.replace(/\s*\n\s*/g, ' / ').trim());
      }
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (cells.some(Boolean)) rows.push(cells.join(' | '));
    }
    if (rows.length) out.push([`## Werkblad: ${sh.name}`, ...rows].join('\n'));
  }
  return out.join('\n\n');
}

/** Visio: per pagina de teksten in de vormen en de verbindingen ("A → B") tussen vormen. */
export function vsdxToText(files: Map<string, Uint8Array>): string {
  const pagesXml = str(files.get('visio/pages/pages.xml'));
  const pageRels = str(files.get('visio/pages/_rels/pages.xml.rels'));
  let pages = [...pagesXml.matchAll(/<Page\b[^>]*>[\s\S]*?<\/Page>/g)].map((m) => {
    const name = attr(m[0], 'NameU') ?? attr(m[0], 'Name') ?? 'Pagina';
    const rid = m[0].match(/r:id="([^"]+)"/)?.[1];
    const rel = [...pageRels.matchAll(/<Relationship\b[^>]*>/g)].find((r) => attr(r[0], 'Id') === rid);
    return { name, path: rel ? `visio/pages/${attr(rel[0], 'Target')}` : '' };
  });
  if (!pages.length)
    pages = [...files.keys()].filter((n) => /^visio\/pages\/page\d+\.xml$/.test(n)).sort(byNumber(/page(\d+)\.xml/)).map((p, i) => ({ name: `Pagina ${i + 1}`, path: p }));
  const out: string[] = [];
  for (const pg of pages) {
    const xml = str(files.get(pg.path));
    const texts = new Map<string, string>();
    for (const sh of xml.matchAll(/<Shape\b([^>]*)>([\s\S]*?)<\/Shape>/g)) {
      const id = attr(`<s ${sh[1]}>`, 'ID');
      // alleen de directe tekst van deze vorm (geneste vormen hebben hun eigen <Shape>)
      const own = sh[2].replace(/<Shapes>[\s\S]*<\/Shapes>/g, '');
      const t = own.match(/<Text>([\s\S]*?)<\/Text>/)?.[1];
      if (id && t) {
        const clean = decodeXml(t.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
        if (clean) texts.set(id, clean);
      }
    }
    // Verbindingen: een verbindingslijn heeft een begin (BeginX) en eind (EndX) aan andere vormen.
    const ends = new Map<string, { from?: string; to?: string }>();
    for (const c of xml.matchAll(/<Connect\b[^>]*\/?>/g)) {
      const from = attr(c[0], 'FromSheet');
      const to = attr(c[0], 'ToSheet');
      const cell = attr(c[0], 'FromCell');
      if (!from || !to) continue;
      const e = ends.get(from) ?? {};
      if (cell === 'BeginX') e.from = to;
      else if (cell === 'EndX') e.to = to;
      ends.set(from, e);
    }
    const arrows = [...ends]
      .filter(([, e]) => e.from && e.to)
      .map(([conn, e]) => `${texts.get(e.from!) ?? `vorm ${e.from}`} → ${texts.get(e.to!) ?? `vorm ${e.to}`}${texts.get(conn) ? ` (${texts.get(conn)})` : ''}`);
    const connectorIds = new Set(ends.keys());
    const shapes = [...texts].filter(([id]) => !connectorIds.has(id)).map(([, t]) => `- ${t}`);
    if (shapes.length || arrows.length) out.push([`## Pagina: ${pg.name}`, 'Vormen:', ...shapes, ...(arrows.length ? ['Verbindingen:', ...arrows.map((a) => `- ${a}`)] : [])].join('\n'));
  }
  return out.join('\n\n');
}

/** BPMN 2.0-XML als leesbare procesbeschrijving (rollen, stappen, beslissingen, pijlen). */
export function bpmnToText(xml: string): string {
  const nodes = new Map<string, { kind: string; name: string; doc: string }>();
  const KINDS: Record<string, string> = {
    task: 'Taak',
    userTask: 'Gebruikerstaak',
    serviceTask: 'Systeemtaak',
    manualTask: 'Handmatige taak',
    sendTask: 'Verzendtaak',
    receiveTask: 'Ontvangsttaak',
    scriptTask: 'Scripttaak',
    businessRuleTask: 'Beslisregel',
    subProcess: 'Deelproces',
    callActivity: 'Aanroep',
    exclusiveGateway: 'Beslissing (of)',
    parallelGateway: 'Parallel (en)',
    inclusiveGateway: 'Beslissing (en/of)',
    eventBasedGateway: 'Wachten op gebeurtenis',
    startEvent: 'Start',
    endEvent: 'Einde',
    intermediateCatchEvent: 'Tussengebeurtenis',
    intermediateThrowEvent: 'Tussengebeurtenis',
    boundaryEvent: 'Randgebeurtenis',
  };
  // Alleen openingstags van bekende soorten; documentatie zoeken tot de volgende bekende tag.
  const openRe = new RegExp(`<(?:[\\w-]+:)?(${Object.keys(KINDS).join('|')})\\b([^>]*?)(/?)>`, 'g');
  const opens = [...xml.matchAll(openRe)];
  opens.forEach((m, i) => {
    const id = attr(m[2], 'id');
    if (!id) return;
    let doc = '';
    if (!m[3]) {
      const end = i + 1 < opens.length ? opens[i + 1].index! : xml.length;
      const chunk = xml.slice(m.index! + m[0].length, end);
      doc = decodeXml(chunk.match(/<(?:[\w-]+:)?documentation[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?documentation>/)?.[1] ?? '').trim();
    }
    nodes.set(id, { kind: KINDS[m[1]], name: (attr(m[2], 'name') ?? '').replace(/\s+/g, ' ').trim(), doc });
  });
  const label = (id: string) => {
    const n = nodes.get(id);
    return n ? `${n.kind}${n.name ? ` "${n.name}"` : ''}` : id;
  };
  const lines: string[] = [];
  const participantTags = [...xml.matchAll(/<(?:[\w-]+:)?participant\b[^>]*>/g)];
  for (const m of participantTags) {
    const id = attr(m[0], 'id');
    if (id && !nodes.has(id)) nodes.set(id, { kind: 'Deelnemer', name: attr(m[0], 'name') ?? '', doc: '' });
  }
  const participants = participantTags.map((m) => attr(m[0], 'name')).filter(Boolean);
  if (participants.length) lines.push('## Deelnemers (pools)', ...participants.map((p) => `- ${p}`), '');
  const lanes = [...xml.matchAll(/<((?:[\w-]+:)?lane)\b([^>]*)>([\s\S]*?)<\/\1>/g)];
  if (lanes.length) {
    lines.push('## Rollen (lanes) en hun stappen');
    for (const l of lanes) {
      const refs = [...l[3].matchAll(/<(?:[\w-]+:)?flowNodeRef>([\s\S]*?)<\/(?:[\w-]+:)?flowNodeRef>/g)].map((r) => r[1].trim());
      lines.push(`- ${attr(l[2], 'name') ?? '(naamloze lane)'}: ${refs.map(label).join('; ') || '—'}`);
    }
    lines.push('');
  }
  lines.push('## Stappen');
  for (const [, n] of nodes) if (n.kind !== 'Deelnemer') lines.push(`- ${n.kind}${n.name ? `: ${n.name}` : ''}${n.doc ? ` — ${n.doc.replace(/\s+/g, ' ')}` : ''}`);
  const flows = [...xml.matchAll(/<(?:[\w-]+:)?(sequenceFlow|messageFlow)\b([^>]*?)(?:\/>|>)/g)];
  if (flows.length) {
    lines.push('', '## Pijlen');
    for (const f of flows) {
      const name = attr(f[2], 'name');
      lines.push(`- ${label(attr(f[2], 'sourceRef') ?? '?')} → ${label(attr(f[2], 'targetRef') ?? '?')}${name ? ` [${name}]` : ''}${f[1] === 'messageFlow' ? ' (bericht)' : ''}`);
    }
  }
  return lines.join('\n');
}
