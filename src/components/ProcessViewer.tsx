'use client';

import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn-embedded.css';
import { useEffect, useRef, useState } from 'react';
import { stepElementId } from '@/core/bpmn';
import type { ProcessFlow } from '@/core';
import { ICONS } from '@/lib/icons';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Viewer = any;

export type StepHighlight = 'added' | 'changed' | 'removed';

/** Pictogram per soort bibliotheekobject (voor de badges op stappen). */
const TYPE_ICON: Record<string, string> = { systeem: 'monitor', document: 'document', risico: 'waarschuwing', maatregel: 'schild', kpi: 'grafiek', rol: 'persoon', afdeling: 'gebouw', extern: 'handdruk' };
const iconSvg = (name: string, size = 12) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${(ICONS[name]?.paths ?? [])
    .map((d) => `<path d="${d}"/>`)
    .join('')}</svg>`;

/**
 * Alleen-lezen weergave van een procesplaat (bpmn-js). Klik op een stap om die te selecteren; stappen met een
 * subproces krijgen het BPMN-teken ⊞ (doorklikken). Optioneel: badges voor gekoppelde systemen/documenten/risico's,
 * een rol uitlichten (de rest vervaagt) en verschillen tussen versies kleuren.
 */
export function ProcessViewer({
  xml,
  flow,
  selectedStepId,
  onSelect,
  subprocessSteps = {},
  objectBadges = {},
  onOpenSubprocess,
  focusActorIds,
  highlights,
  height = 560,
  onViewer,
}: {
  xml: string;
  flow: ProcessFlow;
  selectedStepId?: string | null;
  onSelect?: (stepId: string | null) => void;
  /** Stap-id → naam van het subproces. */
  subprocessSteps?: Record<string, string>;
  /** Stap-id → gekoppelde objecten (soort + naam). */
  objectBadges?: Record<string, { type: string; name: string }[]>;
  onOpenSubprocess?: (stepId: string) => void;
  /** Alleen deze lanes (actor-id's) normaal tonen, de rest vervaagd. */
  focusActorIds?: string[];
  highlights?: Record<string, StepHighlight>;
  height?: number;
  /** Toegang tot de viewer (bijv. om als SVG af te drukken). */
  onViewer?: (v: Viewer | null) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(0);
  const cb = useRef({ onSelect, onOpenSubprocess, onViewer });
  cb.current = { onSelect, onOpenSubprocess, onViewer };

  // Element in de plaat ↔ stap in de flow: eerst via het vaste id, anders op naam.
  const stepFor = useRef<(el: { id: string; businessObject?: { name?: string } }) => string | undefined>(() => undefined);
  const elementFor = useRef<(stepId: string) => string | undefined>(() => undefined);
  useEffect(() => {
    const byElement = new Map(flow.steps.map((s) => [stepElementId(s), s.id]));
    const ids = new Set(flow.steps.map((s) => s.id));
    stepFor.current = (el) => {
      if (byElement.has(el.id)) return byElement.get(el.id);
      if (ids.has(el.id)) return el.id; // in procesbeheer bewerkte platen: nieuwe stappen hebben het element-id als stap-id
      const name = el.businessObject?.name?.trim();
      return name ? flow.steps.find((s) => s.label.trim() === name)?.id : undefined;
    };
    elementFor.current = (stepId) => {
      const reg = viewer.current?.get('elementRegistry');
      if (!reg) return undefined;
      const step = flow.steps.find((s) => s.id === stepId);
      if (!step) return undefined;
      if (reg.get(stepElementId(step))) return stepElementId(step);
      if (reg.get(step.id)) return step.id;
      return reg.filter((e: any) => e.businessObject?.name?.trim() === step.label.trim() && e.type !== 'label')[0]?.id;
    };
  }, [flow]);

  useEffect(() => {
    let destroyed = false;
    (async () => {
      const { default: NavigatedViewer } = await import('bpmn-js/lib/NavigatedViewer');
      if (destroyed || !container.current) return;
      const v: Viewer = new NavigatedViewer({ container: container.current });
      viewer.current = v;
      try {
        await v.importXML(xml);
        if (destroyed) return;
        v.get('canvas').zoom('fit-viewport', 'auto');
        v.get('eventBus').on('element.click', (e: any) => {
          const stepId = e.element ? stepFor.current(e.element) : undefined;
          cb.current.onSelect?.(stepId ?? null);
        });
        setError('');
        setReady((n) => n + 1);
        cb.current.onViewer?.(v);
      } catch (e) {
        setError(`De plaat kon niet worden getoond: ${(e as Error).message}`);
      }
    })();
    return () => {
      destroyed = true;
      cb.current.onViewer?.(null);
      viewer.current?.destroy();
      viewer.current = null;
    };
  }, [xml]);

  // Markeringen, badges en doorklik-knoppen bijwerken.
  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready) return;
    const canvas = v.get('canvas');
    const overlays = v.get('overlays');
    const registry = v.get('elementRegistry');
    overlays.remove({ type: 'vxi' });
    const MARKERS = ['vxi-selected', 'vxi-linked', 'vxi-dim', 'vxi-added', 'vxi-changed', 'vxi-removed'];
    for (const el of registry.getAll()) for (const m of MARKERS) canvas.removeMarker(el.id, m);

    const focus = focusActorIds?.length ? new Set(focusActorIds) : undefined;
    for (const s of flow.steps) {
      const elId = elementFor.current(s.id);
      if (!elId) continue;
      if (s.id === selectedStepId) canvas.addMarker(elId, 'vxi-selected');
      if (focus && !(s.actorId && focus.has(s.actorId))) canvas.addMarker(elId, 'vxi-dim');
      const h = highlights?.[s.id];
      if (h) canvas.addMarker(elId, `vxi-${h}`);
      const sub = subprocessSteps[s.id];
      if (sub) {
        canvas.addMarker(elId, 'vxi-linked');
        const btn = document.createElement('button');
        btn.className = 'vxi-drill';
        btn.title = `Subproces: ${sub} (klik om te openen)`;
        btn.setAttribute('aria-label', `Open subproces ${sub}`);
        btn.textContent = '+';
        btn.onclick = (ev) => {
          ev.stopPropagation();
          cb.current.onOpenSubprocess?.(s.id);
        };
        const shape = registry.get(elId);
        overlays.add(elId, 'vxi', { position: { bottom: 16, left: Math.round((shape?.width ?? 100) / 2) - 8 }, html: btn });
      }
      const badges = objectBadges[s.id];
      if (badges?.length) {
        const wrap = document.createElement('div');
        wrap.className = 'vxi-badges';
        const types = [...new Set(badges.map((b) => b.type))].slice(0, 4);
        for (const t of types) {
          const items = badges.filter((b) => b.type === t);
          const b = document.createElement('span');
          b.className = `vxi-badge vxi-badge-${t}`;
          b.title = items.map((x) => x.name).join('\n');
          b.innerHTML = iconSvg(TYPE_ICON[t] ?? 'schakel') + (items.length > 1 ? `<i>${items.length}</i>` : '');
          wrap.appendChild(b);
        }
        overlays.add(elId, 'vxi', { position: { top: -11, right: 4 }, html: wrap });
      }
    }
    // Lanes buiten de focus ook vervagen.
    if (focus)
      for (const el of registry.filter((e: any) => e.type === 'bpmn:Lane')) {
        const actor = flow.actors.find((a) => `Lane_${a.id.replace(/[^A-Za-z0-9_.-]/g, '_')}` === el.id || a.id === el.id || a.name === el.businessObject?.name);
        if (!actor || !focus.has(actor.id)) canvas.addMarker(el.id, 'vxi-dim');
      }
  }, [ready, flow, selectedStepId, subprocessSteps, objectBadges, focusActorIds, highlights]);

  return (
    <div className="process-viewer" style={{ height }}>
      {error && <div className="error-box">{error}</div>}
      <div ref={container} style={{ width: '100%', height: '100%' }} />
      <div className="process-viewer-tools">
        <button className="btn btn-sm" onClick={() => viewer.current?.get('canvas').zoom('fit-viewport', 'auto')} title="Hele plaat tonen">
          Passend
        </button>
        <button className="btn btn-sm" onClick={() => viewer.current?.get('zoomScroll').stepZoom(1)} aria-label="Inzoomen">
          +
        </button>
        <button className="btn btn-sm" onClick={() => viewer.current?.get('zoomScroll').stepZoom(-1)} aria-label="Uitzoomen">
          −
        </button>
      </div>
    </div>
  );
}

/** Drukt een plaat af (of bewaart als PDF via het afdrukvenster) met kop, versie en publicatiedatum. */
export async function printDiagram(v: Viewer, title: string, meta: string) {
  const { svg } = await v.saveSVG();
  const w = window.open('', '_blank', 'width=1200,height=800');
  if (!w) throw new Error('Het afdrukvenster werd geblokkeerd. Sta pop-ups toe voor deze site.');
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  w.document.write(`<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: Inter, 'Segoe UI', Arial, sans-serif; margin: 0; color: #1c1f33; }
    header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #293373; padding-bottom: 6px; margin-bottom: 10px; }
    h1 { font-size: 18px; margin: 0; color: #293373; } .meta { font-size: 11px; color: #666; }
    .plaat svg { width: 100%; height: auto; max-height: 165mm; }
  </style></head><body><header><h1>${esc(title)}</h1><span class="meta">${esc(meta)}</span></header><div class="plaat">${svg}</div>
  <script>window.onload = () => setTimeout(() => window.print(), 200);</script></body></html>`);
  w.document.close();
}
