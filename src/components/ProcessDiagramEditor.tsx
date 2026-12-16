'use client';

import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn-embedded.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { bpmnXmlToFlow, flowToBpmnXml, lintFlow, type ProcessFlow } from '@/core';
import { Modal } from '@/components/Modal';
import { api } from '@/lib/api';
import type { LibraryObject, ManagedProcess, Relation } from '@/lib/types';
import { LIBRARY_LABELS } from '@/lib/types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Modeler = any;
type Lint = ReturnType<typeof lintFlow>[number];

/** Een lege startplaat: start → activiteit → einde in één lane. */
export function starterXml(name: string, laneName = 'Rol'): string {
  const flow: ProcessFlow = {
    title: name,
    summary: '',
    findings: [],
    actors: [{ id: 'rol-1', name: laneName }],
    steps: [
      { id: 'start', kind: 'start', label: 'Start', actorId: 'rol-1', next: 'stap-1' },
      { id: 'stap-1', kind: 'task', label: 'Eerste activiteit', actorId: 'rol-1', next: 'einde' },
      { id: 'einde', kind: 'end', label: 'Einde', actorId: 'rol-1' },
    ],
  };
  return flowToBpmnXml(flow);
}

/**
 * De procesplaat bewerken in procesbeheer. Tijdens het tekenen controleert de app de modelleerregels en laat zien
 * welke koppelingen (relaties, RACI, toelichtingen, doorklikken) bij verwijderde stappen zouden verdwijnen.
 */
export function ProcessDiagramEditor({
  process,
  relations,
  lib,
  onSaved,
  onCancel,
}: {
  process: ManagedProcess;
  relations: Relation[];
  lib: LibraryObject[];
  onSaved: (info: { version?: number; warnings: string[]; removed: { relations: number; links: number } }) => void;
  onCancel: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const modeler = useRef<Modeler>(null);
  const prevFlow = process.model?.flow;
  const [lint, setLint] = useState<Lint[]>([]);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [removedSteps, setRemovedSteps] = useState<{ id: string; label: string; links: string[] }[]>([]);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [lane, setLane] = useState<{ id: string; name: string } | null>(null);
  const [laneRoles, setLaneRoles] = useState<Record<string, string | null>>({});
  const [saveOpen, setSaveOpen] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const elementToStep = useRef<Record<string, string>>({});
  const elementToActor = useRef<Record<string, string>>({});
  const roles = useMemo(() => lib.filter((o) => o.type === 'rol' || o.type === 'afdeling' || o.type === 'extern'), [lib]);

  // Wat hangt er aan een stap (om te waarschuwen als die verdwijnt)?
  const linksOf = (stepId: string) => {
    const out: string[] = [];
    const n = relations.filter((r) => r.stepId === stepId).length;
    if (n) out.push(`${n} relatie${n === 1 ? '' : 's'}`);
    if (process.links.stepObjects[stepId]?.length) out.push('gekoppelde objecten');
    if (process.links.subprocesses[stepId]) out.push('doorklik naar subproces');
    if (process.stepNotes?.[stepId]) out.push('toelichting');
    return out;
  };

  async function analyse() {
    const m = modeler.current;
    if (!m) return;
    try {
      const { xml } = await m.saveXML();
      const r = bpmnXmlToFlow(xml, prevFlow);
      elementToStep.current = r.elementToStep;
      elementToActor.current = r.elementToActor;
      const issues = lintFlow(r.flow);
      setLint(issues);
      setImportWarnings(r.warnings);
      const now = new Set(r.flow.steps.map((s) => s.id));
      setRemovedSteps(
        (prevFlow?.steps ?? [])
          .filter((s) => !now.has(s.id))
          .map((s) => ({ id: s.id, label: s.label || s.kind, links: linksOf(s.id) }))
          .filter((s) => s.links.length),
      );
      // Markeringen in de plaat
      const canvas = m.get('canvas');
      const reg = m.get('elementRegistry');
      for (const el of reg.getAll()) {
        canvas.removeMarker(el.id, 'vxi-lint-fout');
        canvas.removeMarker(el.id, 'vxi-lint-letop');
      }
      const elOf = Object.fromEntries(Object.entries(r.elementToStep).map(([el, s]) => [s, el]));
      for (const i of issues) if (i.stepId && elOf[i.stepId]) canvas.addMarker(elOf[i.stepId], i.level === 'fout' ? 'vxi-lint-fout' : 'vxi-lint-letop');
    } catch (e) {
      setLint([{ level: 'fout', message: `De plaat kan niet worden gelezen: ${(e as Error).message}` }]);
    }
  }

  useEffect(() => {
    let destroyed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      const { default: BpmnModeler } = await import('bpmn-js/lib/Modeler');
      if (destroyed || !container.current) return;
      const m: Modeler = new BpmnModeler({ container: container.current });
      modeler.current = m;
      try {
        await m.importXML(process.model?.bpmnXml ?? starterXml(process.name));
        m.get('canvas').zoom('fit-viewport', 'auto');
      } catch (e) {
        setError(`De plaat kon niet worden geopend: ${(e as Error).message}`);
        return;
      }
      m.on('commandStack.changed', () => {
        setDirty(true);
        clearTimeout(timer);
        timer = setTimeout(analyse, 400);
      });
      m.on('selection.changed', (e: any) => {
        const el = e.newSelection?.[0];
        if (el?.type === 'bpmn:Lane' || (el?.type === 'bpmn:Participant' && !el.businessObject?.processRef)) setLane({ id: el.id, name: el.businessObject?.name ?? '' });
        else setLane(null);
      });
      analyse();
    })();
    const warn = (e: BeforeUnloadEvent) => {
      if (modeler.current && dirtyRef.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      destroyed = true;
      clearTimeout(timer);
      window.removeEventListener('beforeunload', warn);
      modeler.current?.destroy();
      modeler.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  const goTo = (stepId?: string) => {
    const m = modeler.current;
    if (!m || !stepId) return;
    const el = Object.entries(elementToStep.current).find(([, s]) => s === stepId)?.[0];
    const shape = el && m.get('elementRegistry').get(el);
    if (!shape) return;
    m.get('canvas').scrollToElement(shape, { top: 120, bottom: 120, left: 200, right: 200 });
    m.get('selection').select(shape);
  };

  const currentRoleOfLane = (laneEl: string) => {
    if (laneEl in laneRoles) return laneRoles[laneEl] ?? '';
    const actorId = elementToActor.current[laneEl];
    return actorId ? (process.links.actors[actorId] ?? '') : '';
  };

  function setRole(laneEl: string, objId: string) {
    setLaneRoles((r) => ({ ...r, [laneEl]: objId || null }));
    setDirty(true);
    const obj = roles.find((o) => o.id === objId);
    const m = modeler.current;
    const el = m?.get('elementRegistry').get(laneEl);
    // Lane krijgt de naam van de rol (alleen als die anders is), zodat plaat en bibliotheek gelijk lopen.
    if (obj && el && el.businessObject?.name !== obj.name) m.get('modeling').updateLabel(el, obj.name);
  }

  async function save() {
    const m = modeler.current;
    if (!m) return;
    setSaving(true);
    setError('');
    try {
      const { xml } = await m.saveXML({ format: true });
      const res = await api<{ version?: number; warnings: string[]; removed: { relations: number; links: number } }>(`/api/procesbeheer/processes/${process.id}/diagram`, {
        method: 'PUT',
        json: { bpmnXml: xml, note, laneRoles },
      });
      setDirty(false);
      onSaved(res);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  const errors = lint.filter((l) => l.level === 'fout');
  const cmd = (fn: (m: Modeler) => void) => () => modeler.current && fn(modeler.current);

  return (
    <div className="diagram-editor">
      <div className="row diagram-editor-bar">
        <b>Procesplaat bewerken</b>
        <span className="muted small">{process.model ? `nu versie ${process.model.version}` : 'nieuwe plaat'}</span>
        <div className="grow" />
        <button className="btn btn-sm" onClick={cmd((m) => m.get('commandStack').undo())} title="Ongedaan maken (Ctrl+Z)">
          ↶
        </button>
        <button className="btn btn-sm" onClick={cmd((m) => m.get('commandStack').redo())} title="Opnieuw (Ctrl+Y)">
          ↷
        </button>
        <button className="btn btn-sm" onClick={cmd((m) => m.get('canvas').zoom('fit-viewport', 'auto'))}>
          Passend
        </button>
        <button className="btn btn-sm" onClick={() => (!dirty || confirm('Wijzigingen aan de plaat weggooien?')) && onCancel()}>
          Annuleren
        </button>
        <button className="btn btn-sm btn-primary" disabled={!dirty || saving} onClick={() => setSaveOpen(true)}>
          Opslaan als nieuwe versie
        </button>
      </div>
      {error && <div className="error-box">{error}</div>}
      <div className="diagram-editor-body">
        <div ref={container} className="diagram-editor-canvas" />
        <aside className="diagram-editor-side">
          {lane && (
            <section>
              <h4>Lane: {lane.name || '(naamloos)'}</h4>
              <label className="field">
                Rol uit de bibliotheek
                <select className="input input-sm" value={currentRoleOfLane(lane.id)} onChange={(e) => setRole(lane.id, e.target.value)}>
                  <option value="">Niet gekoppeld</option>
                  {roles.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({LIBRARY_LABELS[o.type].one.toLowerCase()})
                    </option>
                  ))}
                </select>
              </label>
              <span className="muted small">De lane krijgt de naam van de rol. Nieuwe rollen maak je in de bibliotheek.</span>
            </section>
          )}
          <section>
            <h4>
              Controle {errors.length ? <span className="chip sev-chip-hoog">{errors.length} fout</span> : lint.length ? null : <span className="chip chip-ok">in orde</span>}
            </h4>
            {lint.length ? (
              <ul className="lint-list">
                {lint.map((l, i) => (
                  <li key={i} className={`lint-${l.level === 'fout' ? 'fout' : 'letop'}`}>
                    <button className="link-btn" onClick={() => goTo(l.stepId)} disabled={!l.stepId}>
                      {l.message}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="muted small">Geen opmerkingen over de modelleerregels.</div>
            )}
            {importWarnings.map((w, i) => (
              <div key={i} className="small lint-letop" style={{ marginTop: 4 }}>
                {w}
              </div>
            ))}
          </section>
          {removedSteps.length > 0 && (
            <section>
              <h4>Verwijderde stappen met koppelingen</h4>
              <ul className="lint-list">
                {removedSteps.map((s) => (
                  <li key={s.id} className="lint-fout">
                    “{s.label}”: {s.links.join(', ')}
                  </li>
                ))}
              </ul>
              <span className="muted small">Bij opslaan verdwijnen deze koppelingen. Ongedaan maken (↶) zet de stap terug.</span>
            </section>
          )}
          <section className="muted small">
            Tip: sleep elementen uit de gereedschapsbalk links in de plaat. Dubbelklik om een naam te wijzigen. Stappen behouden hun relaties zolang je ze niet verwijdert.
          </section>
        </aside>
      </div>
      {saveOpen && (
        <Modal
          title="Opslaan als nieuwe versie"
          onClose={() => setSaveOpen(false)}
          footer={
            <>
              <button className="btn" onClick={() => setSaveOpen(false)}>
                Terug
              </button>
              <button className="btn btn-primary" disabled={saving} onClick={save}>
                {saving ? 'Opslaan…' : 'Opslaan'}
              </button>
            </>
          }
        >
          <div className="stack">
            <p style={{ margin: 0 }}>
              Dit wordt plaatversie {(process.model?.version ?? 0) + 1}. Het proces wordt weer <b>Concept</b>
              {process.published ? '; lezers blijven de gepubliceerde versie zien tot de volgende publicatie' : ''}.
            </p>
            {errors.length > 0 && <div className="error-box small">Er {errors.length === 1 ? 'is 1 fout' : `zijn ${errors.length} fouten`} volgens de modelleerregels. Je kunt toch opslaan.</div>}
            {removedSteps.length > 0 && (
              <div className="error-box small">
                Bij {removedSteps.length} verwijderde stap{removedSteps.length === 1 ? '' : 'pen'} verdwijnen koppelingen: {removedSteps.map((s) => `“${s.label}”`).join(', ')}.
              </div>
            )}
            <label className="field">
              Wat is er veranderd? (optioneel)
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="bijv. controle-stap toegevoegd na audit" autoFocus />
            </label>
          </div>
        </Modal>
      )}
    </div>
  );
}
