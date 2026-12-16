'use client';

import { handbookToDocx, sheetsToXlsx, type Sheet } from '@/core';
import { api, download, safeFileName } from './api';
import { buildHandbook, type DiagramImage, type HandbookData } from './handbook';
import { renderDiagramPng } from './officeExport';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Proceshandboek (Word) voor het hele proceshuis of één proces met alles eronder. Procesplaten worden in de browser getekend. */
export async function exportHandbook(opts: { rootId?: string; reader?: boolean; diagrams?: boolean; onProgress?: (msg: string) => void } = {}) {
  opts.onProgress?.('Gegevens ophalen…');
  const data = await api<HandbookData>('/api/procesbeheer/export?voor=handboek');
  const inScope = (id: string) => {
    if (!opts.rootId) return true;
    for (let cur: string | null | undefined = id; cur; cur = data.processes.find((p) => p.id === cur)?.parentId) if (cur === opts.rootId) return true;
    return false;
  };
  const diagrams = new Map<string, DiagramImage>();
  if (opts.diagrams !== false) {
    const todo = data.processes.filter((p) => inScope(p.id) && p.model?.bpmnXml);
    for (const [i, p] of todo.entries()) {
      opts.onProgress?.(`Procesplaat ${i + 1} van ${todo.length} tekenen…`);
      const img = await renderDiagramPng(p.model!.bpmnXml);
      if (img) diagrams.set(p.id, img);
    }
  }
  opts.onProgress?.('Word-document opbouwen…');
  const doc = buildHandbook(data, { rootId: opts.rootId, diagrams, reader: opts.reader });
  download(`${safeFileName(doc.title)}.docx`, handbookToDocx(doc) as BlobPart, DOCX);
}

/** Tabellen als Excel-bestand (één werkblad per tabel). */
export function exportSheets(title: string, sheets: Sheet[]) {
  download(`${safeFileName(title)}.xlsx`, sheetsToXlsx(title, sheets) as BlobPart, XLSX);
}
