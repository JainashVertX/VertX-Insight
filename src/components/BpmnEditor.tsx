'use client';

import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn-embedded.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { bpmnXmlToVsdx, stepElementId, type Finding, type ProcessFlow } from '@/core';
import { download, safeFileName } from '@/lib/api';
import { flowToMarkdown } from '@/lib/markdown';
import { exportOffice } from '@/lib/officeExport';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Modeler = any;

type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

/**
 * BPMN-editor op basis van bpmn-js (bpmn.io). Slaat automatisch op
 * 1,5 seconde na de laatste wijziging.
 */
export function BpmnEditor({
  xml,
  fileName,
  onSave,
  onRegenerate,
  flow,
  focusStepId,
  onFindingClick,
  exportMeta,
}: {
  xml: string;
  fileName: string;
  onSave: (xml: string) => Promise<void>;
  onRegenerate: () => void;
  /** Voor de markeringen van verbeteringen op het diagram. */
  flow?: ProcessFlow;
  /** Stap om naartoe te scrollen en te markeren. */
  focusStepId?: string | null;
  onFindingClick?: (stepId: string) => void;
  /** Voor de Word-/PowerPoint-export. */
  exportMeta?: { provider: string; updatedAt: string };
}) {
  const container = useRef<HTMLDivElement>(null);
  const modeler = useRef<Modeler>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [state, setState] = useState<SaveState>('saved');
  const [error, setError] = useState('');
  const [fullscreen, setFullscreen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [showFindings, setShowFindings] = useState(true);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onFindingClickRef = useRef(onFindingClick);
  onFindingClickRef.current = onFindingClick;

  const save = useCallback(async () => {
    if (!modeler.current) return;
    setState('saving');
    try {
      const { xml: out } = await modeler.current.saveXML({ format: true });
      await onSaveRef.current(out);
      setState('saved');
    } catch (e) {
      setError((e as Error).message);
      setState('error');
    }
  }, []);

  useEffect(() => {
    let destroyed = false;
    (async () => {
      const { default: BpmnModeler } = await import('bpmn-js/lib/Modeler');
      if (destroyed || !container.current) return;
      const m: Modeler = new BpmnModeler({ container: container.current });
      modeler.current = m;
      try {
        const { warnings } = await m.importXML(xml);
        if (warnings?.length) console.warn('BPMN-importwaarschuwingen', warnings);
        m.get('canvas').zoom('fit-viewport', 'auto');
        setReady(true);
      } catch (e) {
        setError(`Model kon niet worden geladen: ${(e as Error).message}`);
      }
      m.on('commandStack.changed', () => {
        setState('dirty');
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(save, 1500);
      });
    })();
    return () => {
      destroyed = true;
      if (timer.current) clearTimeout(timer.current);
      modeler.current?.destroy();
      modeler.current = null;
    };
    // xml alleen bij het laden gebruiken; een nieuw model = nieuwe key van de ouder
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Markeringen van open verbeteringen op de bijbehorende elementen.
  const openFindings = (flow?.findings ?? []).filter((f) => f.stepId && (f.status === 'open' || f.status === 'relevant' || !f.status));
  useEffect(() => {
    const m = modeler.current;
    if (!ready || !m || !flow) return;
    const overlays = m.get('overlays');
    const registry = m.get('elementRegistry');
    overlays.remove({ type: 'finding' });
    if (!showFindings) return;
    const byStep = new Map<string, Finding[]>();
    for (const f of openFindings) byStep.set(f.stepId!, [...(byStep.get(f.stepId!) ?? []), f]);
    for (const [stepId, list] of byStep) {
      const step = flow.steps.find((s) => s.id === stepId);
      if (!step) continue;
      const el = registry.get(stepElementId(step));
      if (!el) continue;
      const html = document.createElement('div');
      html.className = 'bpmn-badge';
      html.title = list.map((f) => `• ${f.title}`).join('\n');
      const counts = new Map<string, number>();
      for (const f of list) counts.set(f.type, (counts.get(f.type) ?? 0) + 1);
      for (const [type, n] of counts) {
        const b = document.createElement('span');
        b.className = type;
        b.textContent = String(n);
        html.appendChild(b);
      }
      html.addEventListener('click', () => onFindingClickRef.current?.(stepId));
      overlays.add(el, 'finding', { position: { top: -10, right: 10 }, html });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, flow, showFindings]);

  // Naar een stap springen ("Toon in model").
  useEffect(() => {
    const m = modeler.current;
    if (!ready || !m || !flow || !focusStepId) return;
    const step = flow.steps.find((s) => s.id === focusStepId);
    const el = step && m.get('elementRegistry').get(stepElementId(step));
    if (!el) return;
    const canvas = m.get('canvas');
    canvas.scrollToElement(el, { top: 120, bottom: 120, left: 200, right: 200 });
    m.get('selection').select(el);
    canvas.addMarker(el, 'focus-highlight');
    const t = setTimeout(() => canvas.removeMarker(el, 'focus-highlight'), 4000);
    return () => clearTimeout(t);
  }, [ready, flow, focusStepId]);

  const cmd = (fn: (m: Modeler) => void) => () => modeler.current && fn(modeler.current);
  const zoom = (delta: number) => cmd((m) => m.get('zoomScroll').stepZoom(delta));

  useEffect(() => {
    if (!exportOpen) return;
    const close = (e: MouseEvent) => !exportRef.current?.contains(e.target as Node) && setExportOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [exportOpen]);

  type ExportKind = 'bpmn' | 'vsdx' | 'svg' | 'png' | 'docx' | 'pptx' | 'xlsx' | 'md' | 'json';
  async function exportAs(kind: ExportKind) {
    setExportOpen(false);
    const m = modeler.current;
    if (!m) return;
    const name = safeFileName(fileName);
    try {
      setExporting(true);
      if (kind === 'bpmn') {
        const { xml: out } = await m.saveXML({ format: true });
        return download(`${name}.bpmn`, out, 'application/xml');
      }
      if (kind === 'vsdx') {
        const { xml: out } = await m.saveXML();
        const bytes = bpmnXmlToVsdx(out, fileName);
        return download(`${name}.vsdx`, new Blob([bytes as BlobPart], { type: 'application/vnd.ms-visio.drawing' }), 'application/vnd.ms-visio.drawing');
      }
      if (kind === 'md' && flow) return download(`${name}.md`, flowToMarkdown(flow), 'text/markdown');
      if (kind === 'json' && flow) return download(`${name}.json`, JSON.stringify(flow, null, 2), 'application/json');
      const { svg } = await m.saveSVG();
      if (kind === 'svg') return download(`${name}.svg`, svg, 'image/svg+xml');
      if (kind === 'png') return download(`${name}.png`, await svgToPng(svg), 'image/png');
      if (flow && (kind === 'docx' || kind === 'pptx' || kind === 'xlsx'))
        await exportOffice(kind, { title: fileName, flow, svg, provider: exportMeta?.provider ?? '', updatedAt: exportMeta?.updatedAt ?? new Date().toISOString() });
    } catch (e) {
      setError(`Exporteren mislukt: ${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  }

  const exportItem = (kind: ExportKind, label: string, hint: string) => (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }} onClick={() => exportAs(kind)}>
      <div>{label}</div>
      <div className="muted small">{hint}</div>
    </div>
  );
  const exportGroup = (label: string) => (
    <div className="muted small" style={{ padding: '8px 12px 4px', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>
      {label}
    </div>
  );

  const status = { saved: 'Opgeslagen', dirty: 'Niet opgeslagen', saving: 'Opslaan…', error: 'Opslaan mislukt' }[state];

  return (
    <div className={`panel ${fullscreen ? 'canvas fullscreen' : ''}`} style={fullscreen ? { display: 'flex', flexDirection: 'column' } : undefined}>
      <div className="toolbar">
        <button className="btn btn-sm" onClick={cmd((m) => m.get('commandStack').undo())} title="Ongedaan maken (Ctrl+Z)">
          ↶
        </button>
        <button className="btn btn-sm" onClick={cmd((m) => m.get('commandStack').redo())} title="Opnieuw (Ctrl+Y)">
          ↷
        </button>
        <span className="sep" />
        <button className="btn btn-sm" onClick={zoom(1)} title="Inzoomen">
          +
        </button>
        <button className="btn btn-sm" onClick={zoom(-1)} title="Uitzoomen">
          −
        </button>
        <button className="btn btn-sm" onClick={cmd((m) => m.get('canvas').zoom('fit-viewport', 'auto'))} title="Passend maken">
          Passend
        </button>
        <button className="btn btn-sm" onClick={() => setFullscreen(!fullscreen)}>
          {fullscreen ? 'Volledig scherm sluiten' : 'Volledig scherm'}
        </button>
        <span className="sep" />
        <div ref={exportRef} style={{ position: 'relative' }}>
          <button className="btn btn-sm" onClick={() => setExportOpen(!exportOpen)} disabled={exporting}>
            {exporting ? 'Exporteren…' : 'Exporteren ▾'}
          </button>
          {exportOpen && (
            <div className="panel" style={{ position: 'absolute', top: 32, left: 0, zIndex: 20, minWidth: 300, maxHeight: '70vh', overflow: 'auto' }}>
              {flow && (
                <>
                  {exportGroup('Documenten')}
                  <div className="list">
                    {exportItem('docx', 'Word (.docx)', 'Procesbeschrijving met diagram, rollen, stappen en verbeteringen')}
                    {exportItem('pptx', 'PowerPoint (.pptx)', 'Presentatie met diagram, rollen, stappen en verbeteringen')}
                    {exportItem('xlsx', 'Excel (.xlsx)', 'Stappen, rollen en bevindingen als tabellen')}
                  </div>
                </>
              )}
              {exportGroup('Model')}
              <div className="list">
                {exportItem('bpmn', 'BPMN 2.0 (.bpmn)', 'Voor Camunda, Signavio, ADONIS …')}
                {exportItem('vsdx', 'Visio (.vsdx)', 'Bewerkbare tekening met lanes, vormen en gekoppelde pijlen')}
                {exportItem('png', 'Afbeelding (.png)', 'Het diagram als plaatje')}
                {exportItem('svg', 'Afbeelding (.svg)', 'Scherp op elk formaat')}
              </div>
              {flow && (
                <>
                  {exportGroup('Gegevens')}
                  <div className="list">
                    {exportItem('md', 'Markdown (.md)', 'Samenvatting als tekst')}
                    {exportItem('json', 'Flow (.json)', 'Het tussenmodel')}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        {flow && (
          <button className={`btn btn-sm ${showFindings ? 'btn-primary' : ''}`} onClick={() => setShowFindings(!showFindings)} title="Verbeteringen op het diagram tonen">
            Verbeteringen {openFindings.length}
          </button>
        )}
        <button className="btn btn-sm" onClick={onRegenerate} title="Model opnieuw berekenen uit de Flow">
          Model opnieuw genereren
        </button>
        <span className="grow" />
        <span className={`chip ${state === 'saved' ? 'chip-ok' : state === 'error' ? 'chip-danger' : 'chip-warn'}`}>{status}</span>
        {state === 'dirty' && (
          <button className="btn btn-sm btn-primary" onClick={save}>
            Opslaan
          </button>
        )}
      </div>
      {error && <div className="error-box" style={{ margin: 8 }}>{error}</div>}
      <div ref={container} className="canvas" style={fullscreen ? { flex: 1, height: 'auto' } : undefined} />
    </div>
  );
}

async function svgToPng(svg: string): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = img.width * scale;
    canvas.height = img.height * scale;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    return await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
