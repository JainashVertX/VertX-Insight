'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { HistoryEntry } from '@/lib/types';

const KIND_LABEL: Record<HistoryEntry['kind'], string> = { proces: 'Proces', object: 'Bibliotheek', relatie: 'Relatie', voorpagina: 'Voorpagina' };

/** Wie heeft wat wanneer gewijzigd in procesbeheer. */
export default function ActivityPage() {
  const [items, setItems] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<'' | HistoryEntry['kind']>('');
  useEffect(() => {
    api<HistoryEntry[]>('/api/procesbeheer/activity').then(setItems).catch((e) => setError(e.message));
  }, []);
  const shown = (items ?? []).filter((h) => !kind || h.kind === kind);
  const link = (h: HistoryEntry) =>
    h.kind === 'proces' && !/verwijderd|prullenbak/.test(h.action)
      ? `/procesbeheer/p/${h.id}`
      : h.kind === 'relatie' && h.processId
        ? `/procesbeheer/p/${h.processId}`
        : h.kind === 'object' && !/verwijderd|prullenbak/.test(h.action)
          ? `/procesbeheer/bibliotheek?object=${h.id}`
          : undefined;
  return (
    <>
      <div className="page-head">
        <h1 style={{ margin: 0 }}>Activiteit</h1>
        <select className="input" style={{ width: 200 }} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Filter">
          <option value="">Alles</option>
          {Object.entries(KIND_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      {error && <div className="error-box">{error}</div>}
      {!items ? (
        <div className="empty">Laden…</div>
      ) : shown.length ? (
        <ol className="history">
          {shown.map((h, i) => {
            const href = link(h);
            return (
              <li key={i}>
                <span className="muted small">{new Date(h.at).toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                <span>
                  <span className="chip">{KIND_LABEL[h.kind]}</span> <b>{h.by}</b> — {h.action}: {href ? <Link href={href}>{h.name}</Link> : h.name}
                  {h.detail && <span className="muted"> · {h.detail}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="empty">Nog geen activiteit.</div>
      )}
    </>
  );
}
