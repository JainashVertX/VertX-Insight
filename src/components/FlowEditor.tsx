'use client';

import { useState } from 'react';
import type { Actor, ProcessFlow, Step, StepKind } from '@/core';

const KIND_LABEL: Record<StepKind, string> = {
  start: 'Start',
  task: 'Activiteit',
  gateway: 'Beslispunt',
  end: 'Einde',
};

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function FlowEditor({
  flow,
  onChange,
  highlight,
}: {
  flow: ProcessFlow;
  onChange: (flow: ProcessFlow) => void;
  highlight?: string | null;
}) {
  const steps = flow.steps;
  const num = (id: string) => String(steps.findIndex((s) => s.id === id) + 1).padStart(2, '0');

  const setSteps = (next: Step[]) => onChange({ ...flow, steps: next });
  const setActors = (next: Actor[]) => onChange({ ...flow, actors: next });
  const update = (id: string, patch: Partial<Step>) => setSteps(steps.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  function changeKind(step: Step, kind: StepKind) {
    const patch: Partial<Step> = { kind };
    if (kind === 'gateway') {
      patch.gatewayType = 'exclusive';
      patch.branches = step.next ? [{ label: 'Ja', target: step.next }] : [];
      patch.next = undefined;
      patch.actorId = step.actorId ?? flow.actors[0]?.id;
    } else if (kind === 'end') {
      patch.next = undefined;
      patch.branches = undefined;
    } else {
      patch.next = step.next ?? step.branches?.[0]?.target;
      patch.branches = undefined;
      if (kind === 'task') patch.actorId = step.actorId ?? flow.actors[0]?.id;
    }
    update(step.id, patch);
  }

  function insertAfter(step: Step) {
    const id = newId('stap');
    const created: Step = {
      id,
      kind: 'task',
      label: 'Nieuwe activiteit',
      actorId: step.actorId ?? flow.actors[0]?.id,
      next: step.kind === 'start' || step.kind === 'task' ? step.next : undefined,
    };
    const i = steps.findIndex((s) => s.id === step.id);
    const next = [...steps];
    if (step.kind === 'start' || step.kind === 'task') next[i] = { ...step, next: id };
    next.splice(i + 1, 0, created);
    setSteps(next);
  }

  function remove(step: Step) {
    if (!confirm(`Stap "${step.label}" verwijderen? Verwijzingen ernaar gaan door naar de volgende stap.`)) return;
    const replacement = step.next ?? step.branches?.[0]?.target;
    setSteps(
      steps
        .filter((s) => s.id !== step.id)
        .map((s) => ({
          ...s,
          next: s.next === step.id ? replacement : s.next,
          branches: s.branches
            ?.map((b) => (b.target === step.id ? { ...b, target: replacement ?? '' } : b))
            .filter((b) => b.target),
        })),
    );
  }

  function removeActor(actor: Actor) {
    const used = steps.filter((s) => s.actorId === actor.id).length;
    if (flow.actors.length === 1) return alert('Er moet minstens één actor blijven.');
    if (!confirm(`Actor "${actor.name}" verwijderen?${used ? ` ${used} stap(pen) gaan naar ${flow.actors.find((a) => a.id !== actor.id)!.name}.` : ''}`)) return;
    const fallback = flow.actors.find((a) => a.id !== actor.id)!.id;
    onChange({
      ...flow,
      actors: flow.actors.filter((a) => a.id !== actor.id),
      steps: steps.map((s) => (s.actorId === actor.id ? { ...s, actorId: fallback } : s)),
    });
  }

  const targetOptions = (self: string) =>
    steps
      .filter((s) => s.id !== self && s.kind !== 'start')
      .map((s) => (
        <option key={s.id} value={s.id}>
          {num(s.id)} · {s.label}
        </option>
      ));

  return (
    <div className="stack">
      <div className="panel">
        <div className="panel-pad" style={{ paddingBottom: 8 }}>
          <h2>Actoren</h2>
          <div className="muted small">Elke actor wordt een swimlane in het model.</div>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: '30%' }}>Actor</th>
              <th>Verantwoordelijkheden</th>
              <th style={{ width: 70 }}>Extern</th>
              <th style={{ width: 90 }} />
            </tr>
          </thead>
          <tbody>
            {flow.actors.map((a) => (
              <tr key={a.id}>
                <td>
                  <input className="input" value={a.name} onChange={(e) => setActors(flow.actors.map((x) => (x.id === a.id ? { ...x, name: e.target.value } : x)))} />
                </td>
                <td>
                  <input
                    className="input"
                    value={a.description ?? ''}
                    onChange={(e) => setActors(flow.actors.map((x) => (x.id === a.id ? { ...x, description: e.target.value } : x)))}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    checked={!!a.external}
                    onChange={(e) => setActors(flow.actors.map((x) => (x.id === a.id ? { ...x, external: e.target.checked || undefined } : x)))}
                  />
                </td>
                <td>
                  <button className="btn btn-ghost btn-sm btn-danger" onClick={() => removeActor(a)}>
                    Verwijderen
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="panel-pad" style={{ paddingTop: 8 }}>
          <button className="btn btn-sm" onClick={() => setActors([...flow.actors, { id: newId('actor'), name: 'Nieuwe actor' }])}>
            + Actor toevoegen
          </button>
        </div>
      </div>

      <div className="panel">
        <div className="panel-pad" style={{ paddingBottom: 8 }}>
          <h2>Hoofdflow</h2>
          <div className="muted small">Het procespad, genummerd. Beslispunten hebben takken die naar een stap verwijzen.</div>
        </div>
        {steps.map((step) => (
          <div key={step.id} id={`step-${step.id}`} className={`flow-step kind-${step.kind} ${highlight === step.id ? 'highlight' : ''}`}>
            <div className="flow-num">{num(step.id)}</div>
            <div className="stack" style={{ gap: 8 }}>
              <div className="flow-fields">
                <select className="input" value={step.kind} onChange={(e) => changeKind(step, e.target.value as StepKind)}>
                  {Object.entries(KIND_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <input
                  className="input"
                  value={step.label}
                  placeholder={step.kind === 'gateway' ? 'Korte vraag, bijv. "Gegevens volledig?"' : undefined}
                  onChange={(e) => update(step.id, { label: e.target.value })}
                />
                <select
                  className="input"
                  value={step.actorId ?? ''}
                  onChange={(e) => update(step.id, { actorId: e.target.value || undefined })}
                  disabled={step.kind === 'start' || step.kind === 'end'}
                  title={step.kind === 'start' || step.kind === 'end' ? 'Start en einde volgen de lane van hun buurstap' : undefined}
                >
                  {(step.kind === 'start' || step.kind === 'end') && <option value="">(automatisch)</option>}
                  {flow.actors.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <div className="row">
                  <button className="btn btn-ghost btn-sm" onClick={() => insertAfter(step)} title="Stap hieronder invoegen">
                    + stap
                  </button>
                  <button className="btn btn-ghost btn-sm btn-danger" onClick={() => remove(step)} title="Stap verwijderen">
                    ✕
                  </button>
                </div>
              </div>

              <SourceLine step={step} onChange={(patch) => update(step.id, patch)} />

              {(step.kind === 'start' || step.kind === 'task') && (
                <div className="row small" style={{ flexWrap: 'wrap' }}>
                  <span className="muted">→ gaat verder op</span>
                  <select className="input" style={{ maxWidth: 420 }} value={step.next ?? ''} onChange={(e) => update(step.id, { next: e.target.value })}>
                    {!step.next && <option value="">(kies een stap)</option>}
                    {targetOptions(step.id)}
                  </select>
                  {step.kind === 'task' && (
                    <>
                      <span className="muted">✉ stuurt bericht naar</span>
                      <select
                        className="input"
                        style={{ maxWidth: 220 }}
                        value={step.sendsTo ?? ''}
                        onChange={(e) => update(step.id, { sendsTo: e.target.value || undefined })}
                      >
                        <option value="">(niemand)</option>
                        {flow.actors
                          .filter((a) => a.id !== step.actorId)
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </select>
                    </>
                  )}
                </div>
              )}

              {step.kind === 'gateway' && (
                <div className="flow-branches">
                  <div className="row">
                    <select
                      className="input"
                      style={{ width: 140 }}
                      value={step.gatewayType ?? 'exclusive'}
                      onChange={(e) => update(step.id, { gatewayType: e.target.value as 'exclusive' | 'parallel' })}
                    >
                      <option value="exclusive">Exclusief (XOR)</option>
                      <option value="parallel">Parallel (AND)</option>
                    </select>
                    <input
                      className="input"
                      placeholder="Beslisvraag (optioneel)"
                      value={step.question ?? ''}
                      onChange={(e) => update(step.id, { question: e.target.value || undefined })}
                    />
                  </div>
                  {(step.branches ?? []).map((b, i) => (
                    <div key={i} className="flow-branch">
                      <input
                        className="input"
                        placeholder="Label, bijv. Ja"
                        value={b.label}
                        onChange={(e) =>
                          update(step.id, { branches: step.branches!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })
                        }
                      />
                      <select
                        className="input"
                        value={b.target}
                        onChange={(e) =>
                          update(step.id, { branches: step.branches!.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)) })
                        }
                      >
                        {targetOptions(step.id)}
                      </select>
                      <button className="btn btn-ghost btn-sm" onClick={() => update(step.id, { branches: step.branches!.filter((_, j) => j !== i) })}>
                        ✕
                      </button>
                    </div>
                  ))}
                  <div>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        const first = steps.find((s) => s.id !== step.id && s.kind !== 'start');
                        if (first) update(step.id, { branches: [...(step.branches ?? []), { label: '', target: first.id }] });
                      }}
                    >
                      + Tak toevoegen
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Bronverwijzing en aanname onder een stap; citaat en aanname zijn te bewerken. */
function SourceLine({ step, onChange }: { step: Step; onChange: (patch: Partial<Step>) => void }) {
  const [open, setOpen] = useState(false);
  const status = !step.sourceQuote
    ? { cls: 'chip-warn', text: 'Geen bron' }
    : step.quoteFound === false
      ? { cls: 'chip-danger', text: 'Citaat niet in bron' }
      : { cls: 'chip-ok', text: 'Bron' };
  return (
    <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button type="button" className={`chip chip-toggle ${status.cls}`} onClick={() => setOpen(!open)} title="Bronverwijzing tonen/bewerken">
          {status.text}
        </button>
        {step.assumption && <span className="chip chip-warn">Aanname</span>}
        {!open && step.sourceQuote && <span className="quote" style={{ flex: 1, minWidth: 0 }}>“{step.sourceQuote}”</span>}
      </div>
      {!open && step.assumption && <div className="muted">Aanname: {step.assumption}</div>}
      {open && (
        <div className="stack" style={{ gap: 6 }}>
          <label className="field">
            Citaat uit de bron
            <textarea
              className="input"
              style={{ minHeight: 50 }}
              value={step.sourceQuote ?? ''}
              onChange={(e) => onChange({ sourceQuote: e.target.value || undefined, quoteFound: undefined })}
            />
          </label>
          <label className="field">
            Aanname (wat niet letterlijk in de bron staat)
            <input className="input" value={step.assumption ?? ''} onChange={(e) => onChange({ assumption: e.target.value || undefined })} />
          </label>
        </div>
      )}
    </div>
  );
}
