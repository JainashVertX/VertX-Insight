'use client';

import { useEffect, useRef, useState } from 'react';
import type { ProcessFlow } from '@/core';
import { download, safeFileName } from '@/lib/api';
import { flowToMarkdown } from '@/lib/markdown';
import { exportOffice, type OfficeFormat } from '@/lib/officeExport';

/** Exporteren van een hele analyse: Office-documenten, Markdown, Flow-JSON en BPMN. */
export function ExportMenu({ title, flow, bpmnXml, provider, updatedAt, modelOutdated }: { title: string; flow: ProcessFlow; bpmnXml: string; provider: string; updatedAt: string; modelOutdated: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  async function office(format: OfficeFormat) {
    setOpen(false);
    setBusy(format);
    setError('');
    try {
      await exportOffice(format, { title, flow, bpmnXml, provider, updatedAt });
    } catch (e) {
      setError(`Exporteren mislukt: ${(e as Error).message}`);
    } finally {
      setBusy('');
    }
  }
  const name = safeFileName(title);
  const item = (label: string, hint: string, fn: () => void) => (
    <div
      className="list-item"
      style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}
      onClick={() => {
        setOpen(false);
        fn();
      }}
    >
      <div>{label}</div>
      <div className="muted small">{hint}</div>
    </div>
  );

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="btn" onClick={() => setOpen(!open)} disabled={!!busy}>
        {busy ? 'Exporteren…' : 'Exporteren ▾'}
      </button>
      {error && <div className="error-box small" style={{ position: 'absolute', right: 0, top: 40, width: 280, zIndex: 20 }}>{error}</div>}
      {open && (
        <div className="panel" style={{ position: 'absolute', top: 40, right: 0, zIndex: 20, minWidth: 280 }}>
          {modelOutdated && <div className="info-box small" style={{ margin: 8 }}>Het diagram is ouder dan de Flow. Genereer het model opnieuw voor een actueel plaatje.</div>}
          <div className="list">
            {item('Word (.docx)', 'Procesbeschrijving met diagram, rollen, stappen en verbeteringen', () => office('docx'))}
            {item('PowerPoint (.pptx)', 'Presentatie met diagram, rollen, stappen en verbeteringen', () => office('pptx'))}
            {item('Excel (.xlsx)', 'Stappen, rollen en bevindingen als tabellen', () => office('xlsx'))}
            {item('BPMN 2.0 (.bpmn)', 'Voor Camunda, Signavio, ADONIS, bpmn.io …', () => download(`${name}.bpmn`, bpmnXml, 'application/xml'))}
            {item('Markdown (.md)', 'Samenvatting als tekst', () => download(`${name}.md`, flowToMarkdown(flow), 'text/markdown'))}
            {item('Flow (.json)', 'Het tussenmodel, om later te importeren', () => download(`${name}.json`, JSON.stringify(flow, null, 2), 'application/json'))}
          </div>
        </div>
      )}
    </div>
  );
}
