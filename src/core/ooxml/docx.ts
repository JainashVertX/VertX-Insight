import { xmlEscape as x, type Report, type ReportImage } from '../report';
import { createZip } from '../zip';

// Word-export (.docx) zonder dependencies: minimale, geldige WordprocessingML.
// Opbouw: titel + samenvatting + rollen (staand), procesmodel (liggend), stappen + verbeteringen (staand).

const CM = 360000; // EMU per cm
const TWIP_CM = 567; // twips per cm
const ACCENT = '293373'; // VertX donkerblauw

type Run = string | { text: string; bold?: boolean; italic?: boolean; color?: string; size?: number };

function runs(content: Run | Run[]): string {
  const list = Array.isArray(content) ? content : [content];
  return list
    .map((r) => {
      const o = typeof r === 'string' ? { text: r } : r;
      const props = [o.bold ? '<w:b/>' : '', o.italic ? '<w:i/>' : '', o.color ? `<w:color w:val="${o.color}"/>` : '', o.size ? `<w:sz w:val="${o.size}"/>` : '']
        .filter(Boolean)
        .join('');
      // regeleinden binnen een tekst als <w:br/>
      return o.text
        .split('\n')
        .map((line, i) => `${i ? '<w:r><w:br/></w:r>' : ''}<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${x(line)}</w:t></w:r>`)
        .join('');
    })
    .join('');
}

function p(content: Run | Run[], style?: string, extraPPr = ''): string {
  return `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extraPPr}</w:pPr>${runs(content)}</w:p>`;
}

function table(header: string[], rows: (Run | Run[])[][], widthsCm: number[]): string {
  const grid = widthsCm.map((w) => `<w:gridCol w:w="${Math.round(w * TWIP_CM)}"/>`).join('');
  const cell = (c: Run | Run[], w: number, head = false) =>
    `<w:tc><w:tcPr><w:tcW w:w="${Math.round(w * TWIP_CM)}" w:type="dxa"/>${head ? `<w:shd w:val="clear" w:color="auto" w:fill="ECEBFB"/>` : ''}</w:tcPr>${p(
      head ? { text: c as string, bold: true } : c,
      'TableText',
    )}</w:tc>`;
  const headRow = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${header.map((h, i) => cell(h, widthsCm[i], true)).join('')}</w:tr>`;
  const body = rows.map((r) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${r.map((c, i) => cell(c, widthsCm[i])).join('')}</w:tr>`).join('');
  return `<w:tbl><w:tblPr><w:tblStyle w:val="Raster"/><w:tblW w:w="0" w:type="auto"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${headRow}${body}</w:tbl>${p('')}`;
}

function sectPr(landscape: boolean) {
  const [w, h] = landscape ? [16838, 11906] : [11906, 16838];
  return `<w:sectPr><w:pgSz w:w="${w}" w:h="${h}"${landscape ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`;
}

function image(img: ReportImage, maxWcm: number, maxHcm: number) {
  const scale = Math.min(maxWcm / (img.width / 96 * 2.54), maxHcm / (img.height / 96 * 2.54), 1);
  const cx = Math.round((img.width / 96) * 2.54 * scale * CM);
  const cy = Math.round((img.height / 96) * 2.54 * scale * CM);
  return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Procesmodel"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="procesmodel.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rImg"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

export function reportToDocx(r: Report, diagram?: ReportImage): Uint8Array {
  const body: string[] = [];
  body.push(p(r.title, 'Title'));
  if (r.meta) body.push(p({ text: r.meta, color: '666666', size: 18 }));
  body.push(p('Samenvatting', 'Heading1'));
  body.push(p(r.summary || '—'));
  body.push(p('Rollen en verantwoordelijkheden', 'Heading1'));
  body.push(
    table(
      ['Rol', 'Verantwoordelijkheden', 'Stappen'],
      r.actors.map((a) => [[{ text: a.name, bold: true }, ...(a.external ? [{ text: ' (extern)', italic: true }] : [])], a.description || '—', String(a.steps)]),
      [5, 10.5, 2],
    ),
  );

  if (diagram) {
    // sectie-einde (staand) → liggende pagina met het procesmodel
    body.push(`<w:p><w:pPr>${sectPr(false)}</w:pPr></w:p>`);
    body.push(p('Procesmodel', 'Heading1'));
    body.push(image(diagram, 25.5, 15));
    body.push(`<w:p><w:pPr>${sectPr(true)}</w:pPr></w:p>`);
  }

  body.push(p('Processtappen', 'Heading1'));
  body.push(
    table(
      ['Nr', 'Stap', 'Rol', 'Vervolg'],
      r.steps.map((s) => {
        const stap: Run[] = [{ text: s.kind === 'Activiteit' ? s.label : `${s.kind}: ${s.label}`, bold: s.kind !== 'Activiteit' }];
        if (s.description) stap.push({ text: `\n${s.description}`, color: '444444' });
        if (s.sourceQuote) stap.push({ text: `\nBron: "${s.sourceQuote}"${s.quoteFound === false ? ' (niet letterlijk teruggevonden)' : ''}`, italic: true, color: '555555', size: 16 });
        if (s.assumption) stap.push({ text: `\nAanname: ${s.assumption}`, italic: true, color: 'A15C00', size: 16 });
        return [s.nr, stap, s.role || '—', s.next.join('\n') || '—'];
      }),
      [1.1, 8.4, 3.4, 4.6],
    ),
  );

  if (r.findings.length) {
    body.push(p('Verbeteringen en bevindingen', 'Heading1'));
    body.push(
      table(
        ['Type', 'Bevinding', 'Stap', 'Status'],
        r.findings.map((f) => {
          const b: Run[] = [{ text: f.title, bold: true }];
          if (f.description) b.push({ text: `\n${f.description}` });
          if (f.solution) b.push({ text: `\nOplossing: ${f.solution}`, italic: true });
          return [`${f.type}${f.impact === 'hoog' ? '\n(hoge impact)' : ''}`, b, f.step || '—', f.status];
        }),
        [3, 9.3, 3.4, 1.8],
      ),
    );
  }

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body.join('')}${sectPr(false)}</w:body></w:document>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="21"/><w:lang w:val="nl-NL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:b/><w:color w:val="${ACCENT}"/><w:sz w:val="44"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="${ACCENT}"/><w:sz w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="20" w:after="20" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="18"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="Raster"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="C9CEE3"/><w:left w:val="single" w:sz="4" w:color="C9CEE3"/><w:bottom w:val="single" w:sz="4" w:color="C9CEE3"/><w:right w:val="single" w:sz="4" w:color="C9CEE3"/><w:insideH w:val="single" w:sz="4" w:color="C9CEE3"/><w:insideV w:val="single" w:sz="4" w:color="C9CEE3"/></w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;

  const files = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    },
    { name: 'docProps/core.xml', data: coreXml(r.title) },
    { name: 'word/document.xml', data: document },
    { name: 'word/styles.xml', data: styles },
    {
      name: 'word/_rels/document.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${
        diagram ? '<Relationship Id="rImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/procesmodel.png"/>' : ''
      }</Relationships>`,
    },
    ...(diagram ? [{ name: 'word/media/procesmodel.png', data: diagram.png }] : []),
  ];
  return createZip(files);
}

export function coreXml(title: string) {
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(title)}</dc:title><dc:creator>VertX Insight</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
}
