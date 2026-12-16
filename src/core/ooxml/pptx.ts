import { xmlEscape as x, type Report, type ReportImage } from '../report';
import { createZip } from '../zip';
import { coreXml } from './docx';

// PowerPoint-export (.pptx, 16:9) zonder dependencies.
// Dia's: titel, procesmodel, rollen, processtappen (verdeeld over dia's), verbeteringen.

const W = 12192000;
const H = 6858000;
const CM = 360000;
const ACCENT = '293373'; // VertX donkerblauw

interface Para {
  text: string;
  bold?: boolean;
  size?: number; // pt
  color?: string;
  indent?: boolean;
  bullet?: boolean;
  spaceBefore?: number; // pt
}

let shapeId = 10;

function textBox(name: string, xEmu: number, yEmu: number, w: number, h: number, paras: Para[], anchor: 't' | 'ctr' = 't') {
  const ps = paras
    .map((p) => {
      const ppr = `<a:pPr${p.bullet ? ` marL="${p.indent ? 571500 : 285750}" indent="-228600"` : p.indent ? ' marL="285750"' : ''}>${
        p.spaceBefore ? `<a:spcBef><a:spcPts val="${p.spaceBefore * 100}"/></a:spcBef>` : ''
      }${p.bullet ? '<a:buFont typeface="Arial"/><a:buChar char="•"/>' : '<a:buNone/>'}</a:pPr>`;
      const rpr = `<a:rPr lang="nl-NL" sz="${(p.size ?? 16) * 100}"${p.bold ? ' b="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${p.color ?? '222222'}"/></a:solidFill></a:rPr>`;
      return `<a:p>${ppr}<a:r>${rpr}<a:t>${x(p.text)}</a:t></a:r></a:p>`;
    })
    .join('');
  const id = shapeId++;
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${x(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(xEmu)}" y="${Math.round(yEmu)}"/><a:ext cx="${Math.round(w)}" cy="${Math.round(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" rIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${ps}</p:txBody></p:sp>`;
}

function bar() {
  const id = shapeId++;
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Balk"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${W}" cy="${Math.round(0.25 * CM)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${ACCENT}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
}

function slideXml(shapes: string[]) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes.join(
    '',
  )}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const M = 1.2 * CM; // marge
const titleShape = (t: string, sub?: string) =>
  textBox('Titel', M, 0.7 * CM, W - 2 * M, 1.6 * CM, [{ text: t, bold: true, size: 26, color: ACCENT }, ...(sub ? [{ text: sub, size: 12, color: '777777' }] : [])]);

function chunk<T>(list: T[], size: (item: T) => number, budget: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let used = 0;
  for (const it of list) {
    const s = size(it);
    if (cur.length && used + s > budget) {
      out.push(cur);
      cur = [];
      used = 0;
    }
    cur.push(it);
    used += s;
  }
  if (cur.length) out.push(cur);
  return out;
}

const lines = (text: string, perLine: number) => Math.max(1, Math.ceil(text.length / perLine));

export function reportToPptx(r: Report, diagram?: ReportImage): Uint8Array {
  shapeId = 10;
  const slides: { xml: string; image?: boolean }[] = [];
  const bodyY = 2.6 * CM;
  const bodyH = H - bodyY - 0.8 * CM;
  const bodyW = W - 2 * M;

  // 1. titel
  slides.push({
    xml: slideXml([
      bar(),
      textBox('Titel', M, 2.2 * CM, bodyW, 3 * CM, [{ text: r.title, bold: true, size: 36, color: ACCENT }], 'ctr'),
      textBox('Samenvatting', M, 5.6 * CM, bodyW, 9 * CM, [
        { text: r.summary || '', size: 16, color: '333333' },
        ...(r.meta ? [{ text: r.meta, size: 11, color: '888888', spaceBefore: 18 }] : []),
      ]),
    ]),
  });

  // 2. procesmodel
  if (diagram) {
    const maxW = W - 2 * M;
    const maxH = H - bodyY - 0.5 * CM;
    const wEmu = (diagram.width / 96) * 914400;
    const hEmu = (diagram.height / 96) * 914400;
    const s = Math.min(maxW / wEmu, maxH / hEmu);
    const cx = Math.round(wEmu * s);
    const cy = Math.round(hEmu * s);
    const pic = `<p:pic><p:nvPicPr><p:cNvPr id="${shapeId++}" name="Procesmodel"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rImg"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${Math.round((W - cx) / 2)}" y="${Math.round(bodyY + (maxH - cy) / 2)}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    slides.push({ xml: slideXml([bar(), titleShape('Procesmodel'), pic]), image: true });
  }

  // 3. rollen
  const roleGroups = chunk(r.actors, (a) => 1.2 + lines(a.description, 140), 14);
  roleGroups.forEach((g, i) => {
    const paras: Para[] = g.flatMap((a) => [
      { text: `${a.name}${a.external ? ' (extern)' : ''} · ${a.steps} stap${a.steps === 1 ? '' : 'pen'}`, bold: true, size: 15, spaceBefore: 8 },
      ...(a.description ? [{ text: a.description, size: 13, color: '444444', indent: true }] : []),
    ]);
    slides.push({ xml: slideXml([bar(), titleShape(`Rollen en verantwoordelijkheden${roleGroups.length > 1 ? ` (${i + 1}/${roleGroups.length})` : ''}`), textBox('Rollen', M, bodyY, bodyW, bodyH, paras)]) });
  });

  // 4. stappen
  const steps = r.steps.filter((s) => s.kind !== 'Start' && s.kind !== 'Einde');
  const stepGroups = chunk(steps, (s) => 1 + s.next.length * 0.8 + (s.description ? lines(s.description, 150) * 0.8 : 0), 15);
  stepGroups.forEach((g, i) => {
    const paras: Para[] = g.flatMap((s) => [
      { text: `${s.nr}  ${s.kind === 'Activiteit' ? '' : `${s.kind}: `}${s.label}${s.role ? `  —  ${s.role}` : ''}`, bold: true, size: 14, spaceBefore: 6 },
      ...(s.description ? [{ text: s.description, size: 11, color: '555555', indent: true }] : []),
      ...s.next.map((n) => ({ text: `→ ${n}`, size: 11, color: ACCENT, indent: true })),
    ]);
    slides.push({ xml: slideXml([bar(), titleShape(`Processtappen${stepGroups.length > 1 ? ` (${i + 1}/${stepGroups.length})` : ''}`), textBox('Stappen', M, bodyY, bodyW, bodyH, paras)]) });
  });

  // 5. verbeteringen
  const fGroups = chunk(r.findings, (f) => 1.2 + lines(f.description, 150) * 0.85, 14);
  fGroups.forEach((g, i) => {
    const paras: Para[] = g.flatMap((f) => [
      { text: `${f.type}${f.impact === 'hoog' ? ' · hoge impact' : ''}${f.step ? ` · stap ${f.step}` : ''}: ${f.title}`, bold: true, size: 14, spaceBefore: 8 },
      ...(f.description ? [{ text: f.description, size: 12, color: '444444', indent: true }] : []),
      ...(f.solution ? [{ text: `Oplossing: ${f.solution}`, size: 12, color: ACCENT, indent: true }] : []),
    ]);
    slides.push({ xml: slideXml([bar(), titleShape(`Verbeteringen en bevindingen${fGroups.length > 1 ? ` (${i + 1}/${fGroups.length})` : ''}`), textBox('Bevindingen', M, bodyY, bodyW, bodyH, paras)]) });
  });

  const rel = (type: string, target: string, id: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  const rels = (inner: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;

  const files = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides
        .map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`)
        .join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: rels(
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`,
      ),
    },
    { name: 'docProps/core.xml', data: coreXml(r.title) },
    {
      name: 'ppt/presentation.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rMaster"/></p:sldMasterIdLst><p:sldIdLst>${slides
        .map((_, i) => `<p:sldId id="${256 + i}" r:id="rSlide${i + 1}"/>`)
        .join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr lang="nl-NL"/></a:lvl1pPr></p:defaultTextStyle></p:presentation>`,
    },
    {
      name: 'ppt/_rels/presentation.xml.rels',
      data: rels(
        rel('slideMaster', 'slideMasters/slideMaster1.xml', 'rMaster') +
          rel('theme', 'theme/theme1.xml', 'rTheme') +
          slides.map((_, i) => rel('slide', `slides/slide${i + 1}.xml`, `rSlide${i + 1}`)).join(''),
      ),
    },
    {
      name: 'ppt/slideMasters/slideMaster1.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rLayout"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3200"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`,
    },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: rels(rel('slideLayout', '../slideLayouts/slideLayout1.xml', 'rLayout') + rel('theme', '../theme/theme1.xml', 'rTheme')) },
    {
      name: 'ppt/slideLayouts/slideLayout1.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld name="Leeg"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: rels(rel('slideMaster', '../slideMasters/slideMaster1.xml', 'rMaster')) },
    { name: 'ppt/theme/theme1.xml', data: THEME },
    ...slides.flatMap((s, i) => [
      { name: `ppt/slides/slide${i + 1}.xml`, data: s.xml },
      {
        name: `ppt/slides/_rels/slide${i + 1}.xml.rels`,
        data: rels(rel('slideLayout', '../slideLayouts/slideLayout1.xml', 'rLayout') + (s.image ? rel('image', '../media/procesmodel.png', 'rImg') : '')),
      },
    ]),
    ...(diagram ? [{ name: 'ppt/media/procesmodel.png', data: diagram.png }] : []),
  ];
  return createZip(files);
}

const THEME = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="VertX Insight"><a:themeElements><a:clrScheme name="VertX Insight"><a:dk1><a:srgbClr val="222222"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F3B3B"/></a:dk2><a:lt2><a:srgbClr val="F4F7F7"/></a:lt2><a:accent1><a:srgbClr val="293373"/></a:accent1><a:accent2><a:srgbClr val="4DD43D"/></a:accent2><a:accent3><a:srgbClr val="4F81BD"/></a:accent3><a:accent4><a:srgbClr val="9BBB59"/></a:accent4><a:accent5><a:srgbClr val="8064A2"/></a:accent5><a:accent6><a:srgbClr val="C0504D"/></a:accent6><a:hlink><a:srgbClr val="4240A6"/></a:hlink><a:folHlink><a:srgbClr val="1F3B3B"/></a:folHlink></a:clrScheme><a:fontScheme name="VertX Insight"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="VertX Insight"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
