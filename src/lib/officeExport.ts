'use client';

import { buildReport, reportToDocx, reportToPptx, reportToXlsx, type ProcessFlow, type ReportImage } from '@/core';
import { download, formatDate, safeFileName } from './api';

// Export van een analyse naar Word, PowerPoint en Excel (in de browser, zonder extra pakketten).

/** Tekent BPMN-XML met bpmn-js en geeft het als PNG terug (2× scherp). */
export async function renderDiagramPng(xml: string): Promise<ReportImage | undefined> {
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;left:-10000px;top:0;width:1600px;height:900px;';
  document.body.appendChild(container);
  try {
    const { default: Viewer } = await import('bpmn-js/lib/Viewer');
    const viewer = new Viewer({ container });
    await viewer.importXML(xml);
    const { svg } = await viewer.saveSVG();
    viewer.destroy();
    return await svgToPngBytes(svg);
  } catch {
    return undefined; // export gaat door zonder plaatje
  } finally {
    container.remove();
  }
}

export async function svgToPngBytes(svg: string, scale = 2): Promise<ReportImage> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    // Begrens de grootte (Office en browsers houden niet van enorme afbeeldingen).
    const s = Math.min(scale, 8000 / img.width, 8000 / img.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * s);
    canvas.height = Math.round(img.height * s);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(s, s);
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
    // width/height in "CSS-pixels" zodat de afbeelding in Office op ware grootte begint
    return { png: new Uint8Array(await blob.arrayBuffer()), width: img.width, height: img.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export type OfficeFormat = 'docx' | 'pptx' | 'xlsx';

const MIME: Record<OfficeFormat, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** svg: het actuele diagram uit de editor (anders wordt bpmnXml opnieuw getekend). */
export async function exportOffice(format: OfficeFormat, input: { title: string; flow: ProcessFlow; bpmnXml?: string; svg?: string; provider: string; updatedAt: string }) {
  const report = buildReport(input.flow, `VertX Insight · ${input.provider} · bijgewerkt ${formatDate(input.updatedAt)}`);
  report.title = input.title || report.title;
  const diagram =
    format === 'xlsx' ? undefined : input.svg ? await svgToPngBytes(input.svg).catch(() => undefined) : input.bpmnXml ? await renderDiagramPng(input.bpmnXml) : undefined;
  const bytes = format === 'docx' ? reportToDocx(report, diagram) : format === 'pptx' ? reportToPptx(report, diagram) : reportToXlsx(report);
  download(`${safeFileName(report.title)}.${format}`, new Blob([bytes as BlobPart], { type: MIME[format] }), MIME[format]);
}
