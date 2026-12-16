'use client';

import { useEffect, useState } from 'react';
import type { FlowChange } from '@/core';
import { api, formatDate } from '@/lib/api';
import type { Analysis, VersionSummary } from '@/lib/types';

/** Zijpaneel met de versiegeschiedenis van een analyse: bekijken wat er veranderde en terugzetten. */
export function VersionsPanel({
  base,
  refreshKey,
  onClose,
  onRestored,
}: {
  base: string;
  refreshKey: string;
  onClose: () => void;
  onRestored: (a: Analysis) => void;
}) {
  const [versions, setVersions] = useState<VersionSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ changesToCurrent: FlowChange[] } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<VersionSummary[]>(`${base}/versions`).then(setVersions).catch((e) => setError(e.message));
  }, [base, refreshKey]);

  useEffect(() => {
    setDetail(null);
    if (selected) api<{ changesToCurrent: FlowChange[] }>(`${base}/versions/${selected}`).then(setDetail).catch((e) => setError(e.message));
  }, [base, selected]);

  async function restore(v: VersionSummary) {
    if (!confirm(`Terugzetten naar de versie van ${formatDate(v.createdAt)}? De huidige stand blijft bewaard als versie.`)) return;
    try {
      onRestored(await api<Analysis>(`${base}/versions/${v.id}`, { method: 'POST' }));
      setSelected(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <aside className="panel versions-panel">
      <div className="toolbar">
        <strong className="grow">Versiegeschiedenis</strong>
        <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Sluiten">
          ✕
        </button>
      </div>
      {error && <div className="error-box small" style={{ margin: 8 }}>{error}</div>}
      <div className="list" style={{ overflow: 'auto' }}>
        {versions === null && <div className="empty">Laden…</div>}
        {versions?.length === 0 && <div className="empty">Nog geen versies.</div>}
        {versions?.map((v, i) => (
          <div key={v.id} className={`list-item ${selected === v.id ? 'selected' : ''}`} style={{ display: 'block' }} onClick={() => setSelected(selected === v.id ? null : v.id)}>
            <div className="row">
              <strong className="grow">{v.note}</strong>
              {i === 0 && <span className="chip chip-ok">Huidig</span>}
            </div>
            <div className="muted small">
              {v.author} · {formatDate(v.createdAt)} · {v.changes}
            </div>
            {selected === v.id && (
              <div className="stack" style={{ gap: 6, marginTop: 8 }} onClick={(e) => e.stopPropagation()}>
                {i === 0 ? (
                  <div className="muted small">Dit is de huidige werkversie.</div>
                ) : detail ? (
                  <>
                    <div className="small" style={{ fontWeight: 600 }}>Verschil met de huidige versie ({detail.changesToCurrent.length})</div>
                    <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                      {detail.changesToCurrent.slice(0, 40).map((c, k) => (
                        <li key={k}>
                          {c.kind} {c.what} “{c.label}”{c.details?.length ? <span className="muted"> — {c.details.join('; ')}</span> : null}
                        </li>
                      ))}
                    </ul>
                    <div>
                      <button className="btn btn-sm" onClick={() => restore(v)}>
                        Terugzetten naar deze versie
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="muted small">Laden…</div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
