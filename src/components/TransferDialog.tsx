'use client';

import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/components/Modal';
import { api } from '@/lib/api';
import { buildTree, flatten } from '@/lib/processTree';
import type { Actor } from '@/core';
import type { LibraryObject, LibraryType, ProcessCategory, ProcessSummary } from '@/lib/types';
import { LIBRARY_LABELS } from '@/lib/types';

interface TransferInfo {
  analysis: { id: string; title: string; actors: Actor[]; steps: { id: string; label: string }[] };
  existing?: ProcessSummary;
  processes: ProcessSummary[];
  library: LibraryObject[];
  actorMatches: Record<string, string | undefined>;
  previousSteps: Record<string, string[]>;
}

interface ObjItem {
  key: string;
  type: LibraryType;
  name: string;
  stepIds: string[];
  /** Bestaand bibliotheek-id, of '' = nieuw object aanmaken. */
  target: string;
  include: boolean;
  basis?: string;
  fromAi?: boolean;
}

/**
 * Zet een analyse uit Modelleren over naar Procesbeheer: kies de plek in het proceshuis (of werk een bestaand proces
 * bij), koppel de lanes aan rollen in de bibliotheek en (optioneel) systemen en documenten per stap.
 */
export function TransferDialog({
  projectId,
  analysisId,
  onClose,
  onDone,
  placement,
}: {
  projectId: string;
  analysisId: string;
  onClose: () => void;
  onDone: (processId: string) => void;
  /** Plek gekozen door slepen in het proceshuis: onder een proces, of als hoofdproces in een categorie. */
  placement?: { parentId: string | null; category: ProcessCategory };
}) {
  const [info, setInfo] = useState<TransferInfo | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'update' | 'new'>('new');
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState<string>('');
  const [category, setCategory] = useState<ProcessCategory>('primair');
  const [note, setNote] = useState('');
  const [actors, setActors] = useState<Record<string, string>>({});
  const [objects, setObjects] = useState<ObjItem[]>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<TransferInfo>(`/api/procesbeheer/transfer?projectId=${encodeURIComponent(projectId)}&analysisId=${encodeURIComponent(analysisId)}`)
      .then((i) => {
        setInfo(i);
        setMode(i.existing && !placement ? 'update' : 'new');
        setName(placement ? i.analysis.title : (i.existing?.name ?? i.analysis.title));
        if (placement) {
          setParentId(placement.parentId ?? '');
          setCategory(placement.category);
        }
        // Lanes: bestaand object, anders een nieuw object van het passende type.
        setActors(Object.fromEntries(i.analysis.actors.map((a) => [a.id, i.actorMatches[a.id] ?? `new:${a.external ? 'extern' : 'rol'}`])));
        // Bij bijwerken: de koppelingen van de vorige versie voorstellen.
        const prev = new Map<string, string[]>();
        for (const [stepId, ids] of Object.entries(i.previousSteps))
          for (const id of ids) if (i.analysis.steps.some((s) => s.id === stepId)) (prev.get(id) ?? prev.set(id, []).get(id)!).push(stepId);
        setObjects(
          [...prev].flatMap(([id, stepIds]) => {
            const o = i.library.find((x) => x.id === id);
            return o ? [{ key: id, type: o.type, name: o.name, stepIds, target: id, include: true }] : [];
          }),
        );
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, analysisId]);

  const tree = useMemo(() => flatten(buildTree(info?.processes ?? [])), [info]);
  const stepLabel = (id: string) => info?.analysis.steps.find((s) => s.id === id)?.label ?? id;
  const libOf = (...types: LibraryType[]) => (info?.library ?? []).filter((o) => types.includes(o.type));

  async function recognize() {
    setAiBusy(true);
    setError('');
    try {
      const sugg = await api<{ type: LibraryType; name: string; existingId?: string; stepIds: string[]; basis?: string }[]>('/api/procesbeheer/suggest', {
        method: 'POST',
        json: { projectId, analysisId },
      });
      setObjects((cur) => {
        const next = [...cur];
        for (const s of sugg) {
          const same = next.find((o) => (s.existingId && o.target === s.existingId) || (o.type === s.type && o.name.toLowerCase() === s.name.toLowerCase()));
          if (same) same.stepIds = [...new Set([...same.stepIds, ...s.stepIds])];
          else next.push({ key: `ai:${s.type}:${s.name}`, type: s.type, name: s.name, stepIds: s.stepIds, target: s.existingId ?? '', include: true, basis: s.basis, fromAi: true });
        }
        return next;
      });
      if (!sugg.length) setError('De AI vond geen systemen of documenten die letterlijk in het model genoemd worden.');
    } catch (e) {
      setError((e as Error).message);
    }
    setAiBusy(false);
  }

  async function submit() {
    if (!info) return;
    setSaving(true);
    setError('');
    try {
      const actorPayload: Record<string, unknown> = {};
      for (const [actorId, v] of Object.entries(actors)) {
        if (!v) continue;
        actorPayload[actorId] = v.startsWith('new:') ? { new: v.slice(4), name: info.analysis.actors.find((a) => a.id === actorId)?.name ?? actorId } : v;
      }
      const stepObjects: Record<string, unknown[]> = {};
      for (const o of objects.filter((x) => x.include && x.stepIds.length))
        for (const stepId of o.stepIds) (stepObjects[stepId] ??= []).push(o.target || { new: o.type, name: o.name });
      const res = await api<{ id: string }>('/api/procesbeheer/transfer', {
        method: 'POST',
        json: {
          projectId,
          analysisId,
          processId: mode === 'update' ? info.existing?.id : undefined,
          parentId: mode === 'new' ? parentId || null : undefined,
          category,
          name,
          note,
          actors: actorPayload,
          stepObjects,
        },
      });
      onDone(res.id);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <Modal
      wide
      title="Naar procesbeheer"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Annuleren
          </button>
          <button className="btn btn-primary" disabled={!info || saving || !name.trim()} onClick={submit}>
            {saving ? 'Overzetten…' : mode === 'update' ? `Versie ${(info?.existing?.version ?? 0) + 1} overzetten` : 'Overzetten'}
          </button>
        </>
      }
    >
      {!info ? (
        error ? <div className="error-box">{error}</div> : <div className="empty">Laden…</div>
      ) : (
        <div className="stack transfer">
          <p className="muted" style={{ margin: 0 }}>
            Het model wordt een beheerd proces in het proceshuis, met eigen versies. Je blijft het in Modelleren verbeteren en zet daarna een nieuwe versie over.
          </p>

          <section>
            <h3>1. Plek in het proceshuis</h3>
            {info.existing && (
              <div className="segmented" style={{ marginBottom: 10 }}>
                <button className={mode === 'update' ? 'on' : ''} onClick={() => (setMode('update'), setName(info.existing!.name))}>
                  Bijwerken: {info.existing.name} (nu versie {info.existing.version})
                </button>
                <button className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>
                  Als nieuw proces
                </button>
              </div>
            )}
            {placement && mode === 'new' && info.existing && (
              <div className="info-box small" style={{ marginBottom: 10 }}>
                Dit model staat al in het proceshuis als <b>{info.existing.name}</b>. Kies <b>Bijwerken</b> hierboven om dat proces bij te werken in plaats van een tweede
                proces te maken. Wil je het bestaande proces alleen verplaatsen? Gebruik dan <b>Structuur bewerken</b>.
              </div>
            )}
            {mode === 'update' && info.existing?.diagramEditedHere && (
              <div className="error-box small" style={{ marginBottom: 10 }}>
                Let op: de procesplaat van “{info.existing.name}” is na het overzetten in procesbeheer zelf bewerkt. Overzetten vervangt die plaat door het model uit
                Modelleren (de bewerkte versie blijft wel bewaard onder Versies). Koppelingen bij stappen die niet meer bestaan, worden niet meer getoond.
              </div>
            )}
            <div className="grid-2">
              <label className="field">
                Naam van het proces
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              {mode === 'new' ? (
                <label className="field">
                  Onder
                  <select className="input" value={parentId} onChange={(e) => setParentId(e.target.value)}>
                    <option value="">— Bovenste niveau (nieuw hoofdproces) —</option>
                    {tree.map((n) => (
                      <option key={n.id} value={n.id}>
                        {' '.repeat(n.depth)}
                        {n.code} {n.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="field">
                  Toelichting bij deze versie (optioneel)
                  <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="bijv. na review met de procesbeheerder" />
                </label>
              )}
            </div>
            {mode === 'new' && !parentId && (
              <label className="field" style={{ maxWidth: 320 }}>
                Soort hoofdproces
                <select className="input" value={category} onChange={(e) => setCategory(e.target.value as ProcessCategory)}>
                  <option value="besturend">Besturend</option>
                  <option value="primair">Primair</option>
                  <option value="ondersteunend">Ondersteunend</option>
                </select>
              </label>
            )}
          </section>

          <section>
            <h3>2. Rollen koppelen aan de bibliotheek</h3>
            <p className="muted small" style={{ marginTop: 0 }}>
              Zelfde rol in meerdere processen = één object in de bibliotheek. Zo zie je later waar een rol overal voorkomt.
            </p>
            <table className="table compact">
              <tbody>
                {info.analysis.actors.map((a) => {
                  const v = actors[a.id] ?? '';
                  const matched = info.actorMatches[a.id];
                  return (
                    <tr key={a.id}>
                      <td style={{ width: '40%' }}>
                        <b>{a.name}</b>
                        {a.external && <span className="muted small"> · extern</span>}
                      </td>
                      <td>
                        <select className="input" value={v} onChange={(e) => setActors({ ...actors, [a.id]: e.target.value })} aria-label={`Koppeling voor ${a.name}`}>
                          <option value={`new:${a.external ? 'extern' : 'rol'}`}>Nieuw: {a.name} ({a.external ? 'externe partij' : 'rol'})</option>
                          {!a.external && <option value="new:afdeling">Nieuw: {a.name} (afdeling)</option>}
                          {libOf('rol', 'extern', 'afdeling').length > 0 && (
                            <optgroup label="Bestaand in de bibliotheek">
                              {libOf('rol', 'extern', 'afdeling').map((o) => (
                                <option key={o.id} value={o.id}>
                                  {o.name} ({LIBRARY_LABELS[o.type].one.toLowerCase()})
                                </option>
                              ))}
                            </optgroup>
                          )}
                          <option value="">Niet koppelen</option>
                        </select>
                      </td>
                      <td style={{ width: 110 }}>{matched && v === matched ? <span className="chip chip-ok">Herkend</span> : v.startsWith('new:') ? <span className="chip">Nieuw</span> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          <section>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0 }}>3. Systemen en documenten (optioneel)</h3>
              <button className="btn btn-sm" onClick={recognize} disabled={aiBusy}>
                {aiBusy ? 'Bezig met herkennen…' : 'Herken met AI'}
              </button>
            </div>
            <p className="muted small">De AI zoekt per stap welke systemen en documenten in het model genoemd worden. Vink uit wat niet klopt; je kunt later ook zelf koppelen bij een stap.</p>
            {objects.length > 0 && (
              <table className="table compact">
                <tbody>
                  {objects.map((o, i) => (
                    <tr key={o.key} className={o.include ? '' : 'muted'}>
                      <td style={{ width: 28 }}>
                        <input
                          type="checkbox"
                          checked={o.include}
                          aria-label={`${o.name} meenemen`}
                          onChange={(e) => setObjects(objects.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)))}
                        />
                      </td>
                      <td style={{ width: '32%' }}>
                        <b>{o.name}</b>
                        <div className="muted small">
                          {LIBRARY_LABELS[o.type].one}
                          {o.basis ? ` · ${o.basis}` : ''}
                        </div>
                      </td>
                      <td className="small">{o.stepIds.map(stepLabel).join(', ')}</td>
                      <td style={{ width: 220 }}>
                        <select
                          className="input input-sm"
                          value={o.target}
                          aria-label={`Koppeling voor ${o.name}`}
                          onChange={(e) => setObjects(objects.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)))}
                        >
                          <option value="">Nieuw object</option>
                          {libOf(o.type).map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          {error && <div className="error-box">{error}</div>}
        </div>
      )}
    </Modal>
  );
}
