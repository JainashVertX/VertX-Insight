'use client';

import { useMemo, useState } from 'react';
import { diffFlows } from '@/core';
import { ProcessViewer, type StepHighlight } from '@/components/ProcessViewer';
import { formatDate } from '@/lib/api';
import { relLabel } from '@/lib/relations';
import type { LibraryObject, ManagedProcess, ProcessVersion, Relation } from '@/lib/types';

/**
 * Twee versies van een procesplaat naast elkaar, met de verschillen gekleurd: nieuw (groen), gewijzigd (oranje),
 * verwijderd (rood). Bij "gepubliceerd ↔ huidig" ook de verschillen in relaties en RACI.
 */
export function VersionCompare({
  process,
  versions,
  relations,
  lib,
}: {
  process: ManagedProcess;
  versions: ProcessVersion[];
  relations: Relation[];
  lib: LibraryObject[];
}) {
  const sorted = [...versions].sort((a, b) => b.version - a.version);
  const current = process.model?.version;
  const published = process.published?.model?.version;
  const [toV, setToV] = useState<number>(current ?? sorted[0]?.version);
  const [fromV, setFromV] = useState<number>(published && published !== current ? published : (sorted.find((v) => v.version < (current ?? 0))?.version ?? sorted[sorted.length - 1]?.version));
  const from = sorted.find((v) => v.version === fromV);
  const to = sorted.find((v) => v.version === toV);

  const changes = useMemo(() => (from && to ? diffFlows(from.flow, to.flow) : []), [from, to]);
  const { oldMarks, newMarks } = useMemo(() => {
    const o: Record<string, StepHighlight> = {};
    const n: Record<string, StepHighlight> = {};
    for (const c of changes) {
      if (c.what !== 'stap') continue;
      if (c.kind === 'toegevoegd') n[c.id] = 'added';
      if (c.kind === 'verwijderd') o[c.id] = 'removed';
      if (c.kind === 'gewijzigd') o[c.id] = n[c.id] = 'changed';
    }
    return { oldMarks: o, newMarks: n };
  }, [changes]);

  // Relaties: gepubliceerd ↔ nu (alleen als je de gepubliceerde met de huidige vergelijkt).
  const relDiff = useMemo(() => {
    if (!process.published || fromV !== published || toV !== current) return null;
    const name = (id: string) => lib.find((o) => o.id === id)?.name ?? '?';
    const step = (sid?: string) => (sid ? (to?.flow.steps.find((s) => s.id === sid)?.label ?? from?.flow.steps.find((s) => s.id === sid)?.label ?? '?') : 'hele proces');
    const key = (r: Relation) => [r.category, r.objectId, r.stepId ?? '', r.characteristic ?? ''].join('|');
    const describe = (r: Relation) => `${relLabel(r.category)}${r.characteristic ? ` ${r.characteristic}` : ''}: ${name(r.objectId)} · ${step(r.stepId)}`;
    const before = new Map(process.published.relations.map((r) => [key(r), r]));
    const after = new Map(relations.map((r) => [key(r), r]));
    return {
      added: [...after].filter(([k]) => !before.has(k)).map(([, r]) => describe(r)),
      removed: [...before].filter(([k]) => !after.has(k)).map(([, r]) => describe(r)),
    };
  }, [process, relations, lib, fromV, toV, published, current, from, to]);

  if (sorted.length < 2 && !relDiff) return <div className="empty">Er is maar één versie van de plaat; er is nog niets te vergelijken.</div>;
  const label = (v: ProcessVersion) => `v${v.version}${v.version === published ? ' (gepubliceerd)' : ''}${v.version === current ? ' (huidig)' : ''} · ${formatDate(v.at)}`;
  const count = (k: string) => changes.filter((c) => c.kind === k).length;

  return (
    <div className="stack">
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <label className="row small" style={{ gap: 6 }}>
          Oud
          <select className="input input-sm" value={fromV} onChange={(e) => setFromV(Number(e.target.value))}>
            {sorted.map((v) => (
              <option key={v.version} value={v.version}>
                {label(v)}
              </option>
            ))}
          </select>
        </label>
        <span>→</span>
        <label className="row small" style={{ gap: 6 }}>
          Nieuw
          <select className="input input-sm" value={toV} onChange={(e) => setToV(Number(e.target.value))}>
            {sorted.map((v) => (
              <option key={v.version} value={v.version}>
                {label(v)}
              </option>
            ))}
          </select>
        </label>
        <div className="grow" />
        <span className="cmp-legend small">
          <span className="cmp-added">{count('toegevoegd')} nieuw</span>
          <span className="cmp-changed">{count('gewijzigd')} gewijzigd</span>
          <span className="cmp-removed">{count('verwijderd')} verwijderd</span>
        </span>
      </div>
      {fromV === toV ? (
        <div className="muted">Kies twee verschillende versies.</div>
      ) : (
        <>
          {changes.length > 0 ? (
            <ul className="cmp-list">
              {changes.map((c, i) => (
                <li key={i} className={`cmp-${c.kind === 'toegevoegd' ? 'added' : c.kind === 'verwijderd' ? 'removed' : 'changed'}`}>
                  <b>
                    {c.what === 'rol' ? 'Rol' : 'Stap'} {c.kind}:
                  </b>{' '}
                  {c.label}
                  {c.details?.length ? <span className="muted"> — {c.details.join('; ')}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <div className="muted small">Geen verschillen in stappen en rollen.</div>
          )}
          {relDiff && (relDiff.added.length > 0 || relDiff.removed.length > 0) && (
            <div>
              <h4 style={{ margin: '4px 0' }}>Relaties sinds de publicatie</h4>
              <ul className="cmp-list">
                {relDiff.added.map((t, i) => (
                  <li key={'a' + i} className="cmp-added">
                    <b>Nieuw:</b> {t}
                  </li>
                ))}
                {relDiff.removed.map((t, i) => (
                  <li key={'r' + i} className="cmp-removed">
                    <b>Vervallen:</b> {t}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {from && to && (
            <div className="cmp-grid">
              <div>
                <div className="small muted">Oud: {label(from)}</div>
                <ProcessViewer key={`o${from.version}`} xml={from.bpmnXml} flow={from.flow} highlights={oldMarks} height={420} />
              </div>
              <div>
                <div className="small muted">Nieuw: {label(to)}</div>
                <ProcessViewer key={`n${to.version}`} xml={to.bpmnXml} flow={to.flow} highlights={newMarks} height={420} />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
