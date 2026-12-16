'use client';

import { useState } from 'react';
import type { LibraryObject, ManagedProcess, Relation } from '@/lib/types';
import { RACI_LABELS } from '@/lib/types';

const LETTERS = ['R', 'A', 'C', 'I'] as const;

/**
 * RACI-matrix van één proces: stappen × rollen. De uitvoerder (de lane van de stap) telt automatisch als R,
 * tenzij er een eigen letter is gezet. Wijzigen gaat via relaties.
 */
export function RaciMatrix({
  process,
  relations,
  lib,
  canEdit,
  onSet,
}: {
  process: ManagedProcess;
  relations: Relation[];
  lib: LibraryObject[];
  canEdit: boolean;
  /** letter = '' → relatie weghalen. */
  onSet: (roleId: string, stepId: string, letter: string, existing?: Relation) => Promise<void>;
}) {
  const flow = process.model!.flow;
  const tasks = flow.steps.filter((s) => s.kind === 'task');
  const raci = relations.filter((r) => r.category === 'raci' && r.stepId);
  const laneRole = (actorId?: string) => (actorId ? process.links.actors[actorId] : undefined);
  const [extra, setExtra] = useState<string[]>([]);
  const [busy, setBusy] = useState('');

  // Kolommen: rollen uit de lanes, uit RACI-relaties en handmatig toegevoegd.
  const roleIds = [...new Set([...flow.actors.map((a) => laneRole(a.id)).filter((x): x is string => !!x), ...raci.map((r) => r.objectId), ...extra])].filter((id) =>
    lib.some((o) => o.id === id),
  );
  const roles = roleIds.map((id) => lib.find((o) => o.id === id)!);
  const candidates = lib.filter((o) => (o.type === 'rol' || o.type === 'afdeling' || o.type === 'extern') && !roleIds.includes(o.id));

  const cell = (roleId: string, stepId: string) => {
    const explicit = raci.find((r) => r.objectId === roleId && r.stepId === stepId);
    const step = tasks.find((s) => s.id === stepId)!;
    const derived = !explicit && laneRole(step.actorId) === roleId ? 'R' : '';
    return { explicit, letter: explicit?.characteristic ?? derived, derived: !!derived };
  };

  const problems = (stepId: string) => {
    const letters = roles.map((r) => cell(r.id, stepId).letter);
    const out: string[] = [];
    if (!letters.includes('R')) out.push('geen R');
    const a = letters.filter((l) => l === 'A').length;
    if (a === 0) out.push('geen A');
    if (a > 1) out.push('meer dan één A');
    return out;
  };

  if (!tasks.length) return <div className="empty">Deze procesplaat heeft nog geen activiteiten.</div>;

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div className="raci-legend small">
          {LETTERS.map((l) => (
            <span key={l}>
              <b className={`raci-badge raci-${l}`}>{l}</b> {RACI_LABELS[l].split(': ')[1]}
            </span>
          ))}
          <span className="muted">· grijze R = uitvoerder volgens de lane</span>
        </div>
        {canEdit && candidates.length > 0 && (
          <select className="input input-sm" value="" onChange={(e) => e.target.value && setExtra([...extra, e.target.value])} aria-label="Rol toevoegen aan de matrix">
            <option value="">+ Rol toevoegen…</option>
            {candidates.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="raci-wrap">
        <table className="raci">
          <thead>
            <tr>
              <th className="raci-step">Activiteit</th>
              {roles.map((r) => (
                <th key={r.id} className="raci-role">
                  <span>{r.name}</span>
                </th>
              ))}
              <th className="raci-check">Controle</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((s) => {
              const issues = problems(s.id);
              return (
                <tr key={s.id}>
                  <td className="raci-step">{s.label}</td>
                  {roles.map((r) => {
                    const c = cell(r.id, s.id);
                    const key = `${r.id}:${s.id}`;
                    return (
                      <td key={r.id} className="raci-cell">
                        {canEdit ? (
                          <select
                            className={`raci-select ${c.letter ? `raci-${c.letter}` : ''} ${c.derived ? 'derived' : ''}`}
                            value={c.explicit ? c.letter : ''}
                            disabled={busy === key}
                            aria-label={`${r.name} bij ${s.label}`}
                            title={c.derived ? 'Uitvoerder volgens de lane (R). Kies een letter om dit te overschrijven.' : c.letter ? RACI_LABELS[c.letter] : ''}
                            onChange={async (e) => {
                              setBusy(key);
                              try {
                                await onSet(r.id, s.id, e.target.value, c.explicit);
                              } finally {
                                setBusy('');
                              }
                            }}
                          >
                            <option value="">{c.derived ? 'R' : '·'}</option>
                            {LETTERS.map((l) => (
                              <option key={l} value={l}>
                                {l}
                              </option>
                            ))}
                          </select>
                        ) : c.letter ? (
                          <b className={`raci-badge raci-${c.letter} ${c.derived ? 'derived' : ''}`} title={RACI_LABELS[c.letter]}>
                            {c.letter}
                          </b>
                        ) : null}
                      </td>
                    );
                  })}
                  <td className="raci-check">{issues.length ? <span className="chip chip-warn">{issues.join(', ')}</span> : <span className="chip chip-ok">ok</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Per activiteit hoort precies één A (eindverantwoordelijke) en minstens één R (uitvoerder). De letters worden als relatie opgeslagen en zijn ook terug te zien bij de rol in de
        bibliotheek (rolhandboek).
      </p>
    </div>
  );
}
