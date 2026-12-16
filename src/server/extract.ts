import 'server-only';
import { inflateRawSync } from 'node:zlib';
import { bpmnToText, pptxToText, readZip, vsdxToText, xlsxToText } from '@/core';
import { currentProvider, transcribeVisual } from './llm';
import { transcribeParts } from './transcribe';

// Haalt platte tekst uit geüploade bestanden.
// - tekst: txt, md, csv, json, xml
// - Office: docx (mammoth), pptx, xlsx, vsdx (eigen zip-lezer)
// - BPMN 2.0 (.bpmn): als leesbare procesbeschrijving (rollen, stappen, pijlen)
// - PDF met tekstlaag (unpdf); gescande PDF en afbeeldingen via een AI-model dat beelden leest
// - audio/video via een transcriptiedienst (TRANSCRIBE_API_KEY)

export interface Extracted {
  text: string;
  error?: string;
  /** Hoe de tekst verkregen is (getoond bij de bron). */
  method?: string;
}

export const ACCEPTED_EXTENSIONS = [
  'pdf', 'docx', 'pptx', 'xlsx', 'vsdx', 'bpmn', 'txt', 'md', 'csv', 'json', 'xml',
  'png', 'jpg', 'jpeg', 'gif', 'webp',
  'mp3', 'm4a', 'wav', 'webm', 'ogg', 'mp4', 'mpeg', 'mpga',
];

const IMAGE: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const AUDIO = ['mp3', 'm4a', 'wav', 'webm', 'ogg', 'mp4', 'mpeg', 'mpga'];

const unzip = (buffer: Buffer) => readZip(new Uint8Array(buffer), (d) => new Uint8Array(inflateRawSync(d)));

export async function extractText(fileName: string, mimeType: string, buffer: Buffer): Promise<Extracted> {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  try {
    if (ext === 'bpmn' || (ext === 'xml' && /<(?:[\w-]+:)?definitions\b[^>]*BPMN/i.test(buffer.subarray(0, 4000).toString('utf8')))) {
      return { text: bpmnToText(buffer.toString('utf8')), method: 'BPMN-model omgezet naar tekst' };
    }
    if (['txt', 'md', 'csv', 'json', 'xml'].includes(ext) || mimeType.startsWith('text/')) {
      return { text: buffer.toString('utf8') };
    }
    if (ext === 'docx') {
      const mammoth = await import('mammoth');
      const result = await mammoth.extractRawText({ buffer });
      return { text: result.value };
    }
    if (ext === 'pptx') return checkEmpty({ text: pptxToText(unzip(buffer)), method: 'Tekst en notities uit de dia’s' });
    if (ext === 'xlsx') return checkEmpty({ text: xlsxToText(unzip(buffer)), method: 'Werkbladen als tabeltekst' });
    if (ext === 'vsdx') return checkEmpty({ text: vsdxToText(unzip(buffer)), method: 'Vormen en verbindingen uit Visio' });
    if (ext === 'pdf' || mimeType === 'application/pdf') {
      const { extractText: pdfText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { text } = await pdfText(pdf, { mergePages: true });
      const merged = Array.isArray(text) ? text.join('\n\n') : text;
      if (merged.trim().length >= 20) return { text: merged };
      // Gescand: laat de AI de pagina's lezen.
      if (currentProvider() === 'mock') return { text: merged, error: 'Deze PDF lijkt gescand (geen tekstlaag). Uitlezen van scans kan alleen met een AI-aanbieder.' };
      return checkEmpty({ text: await transcribeVisual('pdf', 'application/pdf', buffer), method: 'Gescande PDF uitgelezen door AI — controleer de tekst' });
    }
    if (IMAGE[ext] || mimeType.startsWith('image/')) {
      return checkEmpty({ text: await transcribeVisual('image', IMAGE[ext] ?? mimeType, buffer), method: 'Afbeelding uitgelezen door AI — controleer de tekst' });
    }
    if (AUDIO.includes(ext) || mimeType.startsWith('audio/') || mimeType.startsWith('video/')) {
      const t = await transcribeParts([{ name: fileName, type: mimeType, data: buffer }]);
      return checkEmpty({ text: t.text, method: `Audio uitgeschreven, ${t.note} — controleer de tekst` });
    }
    if (ext === 'doc' || ext === 'ppt' || ext === 'xls' || ext === 'vsd') {
      return { text: '', error: `Het oude .${ext}-formaat wordt niet ondersteund. Sla het bestand op als .${ext}x en upload het opnieuw.` };
    }
    return { text: '', error: `Bestandstype .${ext} wordt niet ondersteund. Ondersteund: ${ACCEPTED_EXTENSIONS.join(', ')}.` };
  } catch (e) {
    return { text: '', error: `Tekst uitlezen mislukt: ${(e as Error).message}` };
  }
}

function checkEmpty(r: Extracted): Extracted {
  return r.text.trim() ? r : { ...r, error: 'Er is geen tekst in dit bestand gevonden.' };
}
