import { xmlEscape as x, type Report } from '../report';
import { createZip } from '../zip';
import { coreXml } from './docx';

// Excel-export (.xlsx) zonder dependencies: werkbladen Stappen, Rollen en Bevindingen.

export interface Sheet {
  name: string;
  columns: { title: string; width: number }[];
  rows: (string | number)[][];
}

const col = (i: number) => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

function sheetXml(sh: Sheet): string {
  const cols = sh.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join('');
  const cell = (v: string | number, r: number, c: number, style: number) =>
    typeof v === 'number'
      ? `<c r="${col(c)}${r}" s="${style}"><v>${v}</v></c>`
      : `<c r="${col(c)}${r}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
  const head = `<row r="1">${sh.columns.map((c, i) => cell(c.title, 1, i, 1)).join('')}</row>`;
  const body = sh.rows.map((row, ri) => `<row r="${ri + 2}">${row.map((v, ci) => cell(v, ri + 2, ci, 2)).join('')}</row>`).join('');
  const last = `${col(sh.columns.length - 1)}${Math.max(1, sh.rows.length + 1)}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${head}${body}</sheetData><autoFilter ref="A1:${last}"/></worksheet>`;
}

export function reportToXlsx(r: Report): Uint8Array {
  const sheets: Sheet[] = [
    {
      name: 'Stappen',
      columns: [
        { title: 'Nr', width: 6 },
        { title: 'Soort', width: 12 },
        { title: 'Stap', width: 40 },
        { title: 'Rol', width: 22 },
        { title: 'Omschrijving', width: 45 },
        { title: 'Vervolg', width: 40 },
        { title: 'Bron (citaat)', width: 50 },
        { title: 'Citaat gevonden', width: 10 },
        { title: 'Aanname', width: 35 },
      ],
      rows: r.steps.map((s) => [s.nr, s.kind, s.label, s.role, s.description, s.next.join('\n'), s.sourceQuote, s.sourceQuote ? (s.quoteFound === false ? 'nee' : 'ja') : '', s.assumption]),
    },
    {
      name: 'Rollen',
      columns: [
        { title: 'Rol', width: 28 },
        { title: 'Extern', width: 8 },
        { title: 'Verantwoordelijkheden', width: 70 },
        { title: 'Aantal stappen', width: 10 },
      ],
      rows: r.actors.map((a) => [a.name, a.external ? 'ja' : 'nee', a.description, a.steps]),
    },
    {
      name: 'Bevindingen',
      columns: [
        { title: 'Type', width: 18 },
        { title: 'Bevinding', width: 40 },
        { title: 'Toelichting', width: 60 },
        { title: 'Stap', width: 30 },
        { title: 'Impact', width: 9 },
        { title: 'Status', width: 11 },
        { title: 'Oplossing', width: 40 },
        { title: 'Herkomst', width: 13 },
      ],
      rows: r.findings.map((f) => [f.type, f.title, f.description, f.step, f.impact, f.status, f.solution, f.origin]),
    },
  ];

  return sheetsToXlsx(r.title, sheets);
}

/** Algemene Excel-export: één werkblad per tabel (kopregel vast, filter aan). Excel staat max. 31 tekens per bladnaam toe. */
export function sheetsToXlsx(title: string, input: Sheet[]): Uint8Array {
  const used = new Set<string>();
  const sheets = input.map((sh) => {
    let name = sh.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Blad';
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${name.slice(0, 28)} ${n}`;
    used.add(name.toLowerCase());
    return { ...sh, name };
  });
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF293373"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

  const files = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
        .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    },
    { name: 'docProps/core.xml', data: coreXml(title) },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
        .map((s, i) => `<sheet name="${x(s.name)}" sheetId="${i + 1}" r:id="rS${i + 1}"/>`)
        .join('')}</sheets><definedNames>${sheets
        .map((s, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${x(s.name)}'!$A$1:$${col(s.columns.length - 1)}$${Math.max(1, s.rows.length + 1)}</definedName>`)
        .join('')}</definedNames></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map((_, i) => `<Relationship Id="rS${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join('')}<Relationship Id="rStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', data: styles },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
  return createZip(files);
}
