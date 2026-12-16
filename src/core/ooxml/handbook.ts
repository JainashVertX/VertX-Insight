import { xmlEscape as x } from '../report';
import { createZip } from '../zip';
import { coreXml } from './docx';

// Proceshandboek (.docx) zonder dependencies: titelpagina, inhoudsopgave, en per proces koppen, opgemaakte
// tekst, procesplaat (liggende pagina), tabellen. Afbeeldingen uit beschrijvingen (png/jpeg/gif) gaan mee.

const CM = 360000;
const TWIP_CM = 567;
const ACCENT = '293373';

export interface DocRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  size?: number;
}

export type DocBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'para'; runs: DocRun[]; style?: 'Normal' | 'Meta' | 'Quote'; indentCm?: number }
  | { type: 'table'; header: string[]; rows: (string | DocRun[])[][]; widthsCm: number[] }
  | { type: 'image'; data: Uint8Array; ext: 'png' | 'jpeg' | 'gif'; width: number; height: number; landscape?: boolean; caption?: string }
  | { type: 'pagebreak' }
  | { type: 'toc' };

export interface Handbook {
  title: string;
  subtitle?: string;
  meta?: string;
  blocks: DocBlock[];
}

/** Breedte/hoogte uit de kop van een png-, jpeg- of gif-bestand. */
export function imageSize(b: Uint8Array): { width: number; height: number; ext: 'png' | 'jpeg' | 'gif' } | undefined {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { width: v.getUint32(16), height: v.getUint32(20), ext: 'png' };
  }
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8), ext: 'gif' };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length - 9) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      const len = (b[i + 2] << 8) | b[i + 3];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], ext: 'jpeg' };
      i += 2 + len;
    }
  }
  return undefined;
}

function runs(list: DocRun[]): string {
  return list
    .map((o) => {
      const props = [o.bold ? '<w:b/>' : '', o.italic ? '<w:i/>' : '', o.underline ? '<w:u w:val="single"/>' : '', o.color ? `<w:color w:val="${o.color}"/>` : '', o.size ? `<w:sz w:val="${o.size}"/>` : '']
        .filter(Boolean)
        .join('');
      return o.text
        .split('\n')
        .map((line, i) => `${i ? '<w:r><w:br/></w:r>' : ''}<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${x(line)}</w:t></w:r>`)
        .join('');
    })
    .join('');
}

const para = (content: DocRun[] | string, style?: string, pPr = '') =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${pPr}</w:pPr>${runs(typeof content === 'string' ? [{ text: content }] : content)}</w:p>`;

function sectPr(landscape: boolean) {
  const [w, h] = landscape ? [16838, 11906] : [11906, 16838];
  return `<w:sectPr><w:footerReference w:type="default" r:id="rFooter"/><w:pgSz w:w="${w}" w:h="${h}"${landscape ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`;
}

export function handbookToDocx(doc: Handbook): Uint8Array {
  const body: string[] = [];
  const media: { name: string; data: Uint8Array; id: string }[] = [];
  let landscape = false;
  let picId = 1;

  const image = (img: Extract<DocBlock, { type: 'image' }>, maxWcm: number, maxHcm: number) => {
    const id = `rImg${media.length + 1}`;
    const name = `media/afbeelding${media.length + 1}.${img.ext === 'jpeg' ? 'jpg' : img.ext}`;
    media.push({ name, data: img.data, id });
    const wcm = (img.width / 96) * 2.54;
    const hcm = (img.height / 96) * 2.54;
    const scale = Math.min(maxWcm / wcm, maxHcm / hcm, 1);
    const cx = Math.round(wcm * scale * CM);
    const cy = Math.round(hcm * scale * CM);
    const n = picId++;
    return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Afbeelding ${n}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  };

  const table = (t: Extract<DocBlock, { type: 'table' }>) => {
    const grid = t.widthsCm.map((w) => `<w:gridCol w:w="${Math.round(w * TWIP_CM)}"/>`).join('');
    const cell = (c: string | DocRun[], w: number, head = false) =>
      `<w:tc><w:tcPr><w:tcW w:w="${Math.round(w * TWIP_CM)}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="ECEBFB"/>' : ''}</w:tcPr>${para(
        typeof c === 'string' ? [{ text: c, bold: head }] : c,
        'TableText',
      )}</w:tc>`;
    const head = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${t.header.map((h, i) => cell(h, t.widthsCm[i], true)).join('')}</w:tr>`;
    const rows = t.rows.map((r) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${r.map((c, i) => cell(c, t.widthsCm[i])).join('')}</w:tr>`).join('');
    return `<w:tbl><w:tblPr><w:tblStyle w:val="Raster"/><w:tblW w:w="0" w:type="auto"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${head}${rows}</w:tbl>${para('', undefined, '<w:spacing w:after="60"/>')}`;
  };

  // Titelpagina
  body.push(para('', undefined, '<w:spacing w:before="3000"/>'));
  body.push(para(doc.title, 'Title'));
  if (doc.subtitle) body.push(para([{ text: doc.subtitle, color: '444444', size: 28 }]));
  if (doc.meta) body.push(para([{ text: doc.meta, color: '777777', size: 18 }]));
  body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');

  for (const b of doc.blocks) {
    if (b.type !== 'image' || !b.landscape) landscape = false;
    switch (b.type) {
      case 'heading':
        body.push(para(b.text, `Heading${b.level}`));
        break;
      case 'para':
        body.push(para(b.runs, b.style === 'Normal' ? undefined : b.style, b.indentCm ? `<w:ind w:left="${Math.round(b.indentCm * TWIP_CM)}" w:hanging="${Math.round(0.5 * TWIP_CM)}"/>` : ''));
        break;
      case 'table':
        body.push(table(b));
        break;
      case 'pagebreak':
        body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        break;
      case 'toc':
        body.push(para('Inhoud', 'TOCHeading'));
        body.push(
          `<w:p><w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Klik met rechts en kies "Veld bijwerken" om de inhoudsopgave te vullen.</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
        );
        body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        break;
      case 'image':
        if (b.landscape) {
          // Sectie-einde: vorige stuk staand, dan een liggende pagina voor de procesplaat, daarna weer staand.
          if (!landscape) body.push(`<w:p><w:pPr>${sectPr(false)}</w:pPr></w:p>`);
          if (b.caption) body.push(para(b.caption, 'Heading3'));
          body.push(image(b, 25.5, 15.5));
          body.push(`<w:p><w:pPr>${sectPr(true)}</w:pPr></w:p>`);
          landscape = true; // twee platen achter elkaar: geen lege staande pagina ertussen
        } else {
          if (b.caption) body.push(para([{ text: b.caption, italic: true, color: '666666', size: 18 }]));
          body.push(image(b, 17, 20));
        }
        break;
    }
  }

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body.join('')}${sectPr(false)}</w:body></w:document>`;

  const heading = (n: number, size: number, before: number) =>
    `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="100"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="${ACCENT}"/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="21"/><w:lang w:val="nl-NL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:b/><w:color w:val="${ACCENT}"/><w:sz w:val="56"/></w:rPr></w:style>
${heading(1, 34, 360)}${heading(2, 28, 300)}${heading(3, 24, 240)}
<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:color w:val="${ACCENT}"/><w:sz w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="TOC2"><w:name w:val="toc 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="40"/><w:ind w:left="400"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TOC3"><w:name w:val="toc 3"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="40"/><w:ind w:left="800"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Meta"><w:name w:val="Meta"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="666666"/><w:sz w:val="18"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="400"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="4DD43D"/></w:pBdr></w:pPr><w:rPr><w:i/><w:color w:val="555555"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="20" w:after="20" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="18"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="888888"/><w:sz w:val="16"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="Raster"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="C9CEE3"/><w:left w:val="single" w:sz="4" w:color="C9CEE3"/><w:bottom w:val="single" w:sz="4" w:color="C9CEE3"/><w:right w:val="single" w:sz="4" w:color="C9CEE3"/><w:insideH w:val="single" w:sz="4" w:color="C9CEE3"/><w:insideV w:val="single" w:sz="4" w:color="C9CEE3"/></w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;

  const footer = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pStyle w:val="Footer"/><w:tabs><w:tab w:val="right" w:pos="9600"/></w:tabs></w:pPr><w:r><w:t xml:space="preserve">${x(doc.title)}</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t xml:space="preserve">Pagina </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;

  const exts = [...new Set(media.map((m) => m.name.split('.').pop()!))];
  const mime: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif' };
  return createZip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts
        .map((e) => `<Default Extension="${e}" ContentType="${mime[e]}"/>`)
        .join(
          '',
        )}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    },
    { name: 'docProps/core.xml', data: coreXml(doc.title) },
    { name: 'word/document.xml', data: document },
    { name: 'word/styles.xml', data: styles },
    {
      name: 'word/settings.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:updateFields w:val="true"/><w:defaultTabStop w:val="708"/></w:settings>`,
    },
    { name: 'word/footer1.xml', data: footer },
    {
      name: 'word/_rels/document.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${media
        .map((m) => `<Relationship Id="${m.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${m.name}"/>`)
        .join('')}</Relationships>`,
    },
    ...media.map((m) => ({ name: `word/${m.name}`, data: m.data })),
  ]);
}
