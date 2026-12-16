// Opgemaakte tekst (beschrijvingen): een veilige subset van HTML.
// Wordt zowel op de server (bij opslaan) als in de browser (bij tonen en plakken) gefilterd.
// Geen afhankelijkheden: een eenvoudige tokenizer met een strikte lijst van toegestane tags en attributen.

const ALLOWED: Record<string, string[]> = {
  p: [],
  br: [],
  b: [],
  strong: [],
  i: [],
  em: [],
  u: [],
  s: [],
  h2: [],
  h3: [],
  h4: [],
  ul: [],
  ol: [],
  li: [],
  blockquote: [],
  hr: [],
  a: ['href'],
  table: [],
  thead: [],
  tbody: [],
  tr: [],
  th: ['colspan', 'rowspan'],
  td: ['colspan', 'rowspan'],
  img: ['src', 'alt', 'width'],
};
const VOID = new Set(['br', 'hr', 'img']);
/** Tags waarvan ook de inhoud weg moet. */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg', 'math', 'title', 'head']);
/** Synoniemen die we omzetten naar onze eigen tags. */
const MAP: Record<string, string> = { h1: 'h2', h5: 'h4', h6: 'h4', div: 'p', section: 'p', article: 'p', header: 'p', footer: 'p' };

const escapeText = (s: string) => s.replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const decodeEntities = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');

function safeUrl(tag: string, attr: string, raw: string): string | undefined {
  const v = decodeEntities(raw).trim();
  if (tag === 'a' && attr === 'href') return /^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(v) && !/[\s<>"]/.test(v.replace(/ /g, '%20')) ? v : undefined;
  if (tag === 'img' && attr === 'src') return /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/.test(v) ? v.replace(/\s/g, '') : undefined;
  if (attr === 'width') return /^\d{1,4}%?$/.test(v) ? v : undefined;
  if (attr === 'colspan' || attr === 'rowspan') return /^\d{1,2}$/.test(v) ? v : undefined;
  if (attr === 'alt') return v.slice(0, 200);
  return undefined;
}

function attrs(tag: string, raw: string): string {
  const allowed = ALLOWED[tag] ?? [];
  if (!allowed.length) return '';
  const out: string[] = [];
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const name = m[1].toLowerCase();
    if (!allowed.includes(name)) continue;
    const value = safeUrl(tag, name, m[3] ?? m[4] ?? m[5] ?? '');
    if (value !== undefined) out.push(`${name}="${escapeAttr(value)}"`);
  }
  if (tag === 'a' && out.some((a) => a.startsWith('href="http'))) out.push('target="_blank"', 'rel="noopener noreferrer"');
  return out.length ? ' ' + out.join(' ') : '';
}

/** Filtert HTML tot de toegestane opmaak. Alles wat niet expliciet mag, verdwijnt (de tekst blijft staan). */
export function sanitizeHtml(input: string, maxLength = 3_000_000): string {
  if (!input) return '';
  const html = input.slice(0, maxLength).replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<\?[\s\S]*?\?>/g, '');
  const out: string[] = [];
  const open: string[] = [];
  let drop: string | null = null;
  const re = /<\/?([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>|[^<]+|</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const token = m[0];
    if (!m[1]) {
      if (!drop) out.push(token === '<' ? '&lt;' : escapeText(token));
      continue;
    }
    const closing = token.startsWith('</');
    let tag = m[1].toLowerCase();
    if (drop) {
      if (closing && tag === drop) drop = null;
      continue;
    }
    if (DROP_WITH_CONTENT.has(tag)) {
      if (!closing && !/\/\s*$/.test(m[2])) drop = tag;
      continue;
    }
    tag = MAP[tag] ?? tag;
    if (!(tag in ALLOWED)) continue; // onbekende tag: weg, inhoud blijft
    if (closing) {
      if (VOID.has(tag)) continue;
      const idx = open.lastIndexOf(tag);
      if (idx < 0) continue;
      while (open.length > idx) out.push(`</${open.pop()}>`);
      continue;
    }
    if (tag === 'img') {
      const a = attrs(tag, m[2]);
      if (a.includes('src=')) out.push(`<img${a}>`);
      continue;
    }
    if (VOID.has(tag)) {
      out.push(`<${tag}>`);
      continue;
    }
    out.push(`<${tag}${attrs(tag, m[2])}>`);
    open.push(tag);
  }
  while (open.length) out.push(`</${open.pop()}>`);
  return out
    .join('')
    .replace(/(<p>\s*(<br>)?\s*<\/p>\s*)+$/g, '')
    .trim();
}

/** Oude platte tekst (of al opgemaakte tekst) als veilige HTML. */
export function toRichHtml(text?: string): string {
  if (!text) return '';
  if (/<(p|br|h[2-4]|ul|ol|table|b|strong|i|em|u|a|img|blockquote)\b/i.test(text)) return sanitizeHtml(text);
  return text
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeText(para.replace(/&/g, '&amp;')).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/** Platte tekst (voor zoeken, AI en korte omschrijvingen). */
export function richToText(html?: string): string {
  if (!html) return '';
  return decodeEntities(
    html
      .replace(/<img[^>]*>/gi, ' [afbeelding] ')
      .replace(/<(br|\/p|\/h[2-4]|\/li|\/tr|\/blockquote)>/gi, '\n')
      .replace(/<\/t[dh]>/gi, '\t')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const isRichEmpty = (html?: string) => !richToText(html).trim() && !/<img/i.test(html ?? '');

// ---------- Voor export (Word): HTML → eenvoudige blokken ----------

export interface RichRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  link?: string;
}
export type RichBlock =
  | { type: 'p' | 'h2' | 'h3' | 'h4' | 'quote'; runs: RichRun[] }
  | { type: 'li'; ordered: boolean; level: number; index: number; runs: RichRun[] }
  | { type: 'table'; rows: { header: boolean; cells: RichRun[][] }[] }
  | { type: 'img'; src: string; width?: number }
  | { type: 'hr' };

/** Zet (gefilterde) HTML om naar blokken met opgemaakte stukjes tekst. */
export function parseRich(html: string): RichBlock[] {
  const clean = toRichHtml(html);
  const blocks: RichBlock[] = [];
  const re = /<\/?([a-z0-9]+)([^>]*)>|[^<]+/g;
  const fmt = { bold: 0, italic: 0, underline: 0 };
  let link: string | undefined;
  let cur: RichRun[] | null = null;
  let curType: 'p' | 'h2' | 'h3' | 'h4' | 'quote' | 'li' = 'p';
  const lists: { ordered: boolean; count: number }[] = [];
  let table: { header: boolean; cells: RichRun[][] }[] | null = null;
  let row: { header: boolean; cells: RichRun[][] } | null = null;
  let cell: RichRun[] | null = null;
  let quote = 0;

  const flush = () => {
    if (cur && cur.some((r) => r.text.trim())) {
      if (curType === 'li') {
        const l = lists[lists.length - 1] ?? { ordered: false, count: 0 };
        blocks.push({ type: 'li', ordered: l.ordered, level: Math.max(0, lists.length - 1), index: l.count, runs: cur });
      } else blocks.push({ type: curType, runs: cur });
    }
    cur = null;
  };
  const target = () => {
    if (cell) return cell;
    if (!cur) {
      cur = [];
      curType = quote ? 'quote' : 'p';
    }
    return cur;
  };
  const addText = (t: string) => {
    const text = decodeEntities(t);
    if (!text) return;
    if (!cur && !cell && !text.trim()) return;
    target().push({ text, bold: fmt.bold > 0 || undefined, italic: fmt.italic > 0 || undefined, underline: fmt.underline > 0 || undefined, link });
  };

  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    if (!m[1]) {
      addText(m[0]);
      continue;
    }
    const closing = m[0].startsWith('</');
    const tag = m[1];
    switch (tag) {
      case 'p':
      case 'h2':
      case 'h3':
      case 'h4':
        if (cell) break;
        flush();
        if (!closing) {
          cur = [];
          curType = tag === 'p' ? (quote ? 'quote' : 'p') : tag;
        }
        break;
      case 'blockquote':
        flush();
        quote += closing ? -1 : 1;
        break;
      case 'br':
        target().push({ text: '\n' });
        break;
      case 'b':
      case 'strong':
        fmt.bold += closing ? -1 : 1;
        break;
      case 'i':
      case 'em':
        fmt.italic += closing ? -1 : 1;
        break;
      case 'u':
        fmt.underline += closing ? -1 : 1;
        break;
      case 'a':
        link = closing ? undefined : /href="([^"]*)"/.exec(m[2])?.[1]?.replace(/&amp;/g, '&');
        break;
      case 'ul':
      case 'ol':
        flush();
        if (closing) lists.pop();
        else lists.push({ ordered: tag === 'ol', count: 0 });
        break;
      case 'li':
        flush();
        if (!closing) {
          cur = [];
          curType = 'li';
          const l = lists[lists.length - 1];
          if (l) l.count++;
        }
        break;
      case 'table':
        flush();
        if (closing) {
          if (table?.length) blocks.push({ type: 'table', rows: table });
          table = null;
        } else table = [];
        break;
      case 'tr':
        if (closing) {
          if (row && table) table.push(row);
          row = null;
        } else row = { header: false, cells: [] };
        break;
      case 'th':
      case 'td':
        if (closing) {
          if (row && cell) row.cells.push(cell);
          cell = null;
        } else {
          cell = [];
          if (tag === 'th' && row) row.header = true;
        }
        break;
      case 'img': {
        flush();
        const src = /src="([^"]*)"/.exec(m[2])?.[1];
        const w = Number(/width="(\d+)"/.exec(m[2])?.[1]);
        if (src) blocks.push({ type: 'img', src, width: w || undefined });
        break;
      }
      case 'hr':
        flush();
        blocks.push({ type: 'hr' });
        break;
    }
  }
  flush();
  return blocks;
}
