'use client';

import { useEffect, useState } from 'react';
import { api, formatDate } from '@/lib/api';
import type { TrashItem } from '@/lib/types';
import { useMe } from '@/lib/useMe';

/** Verwijderde processen en bibliotheekobjecten: terugzetten of definitief verwijderen. */
export default function TrashPage() {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const me = useMe();
  const admin = me?.role === 'eigenaar' || me?.role === 'beheerder';
  const load = () => api<TrashItem[]>('/api/procesbeheer/trash').then(setItems).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);
  async function act(id: string, method: 'POST' | 'DELETE') {
    setBusy(id);
    setError('');
    try {
      await api(`/api/procesbeheer/trash/${id}`, { method });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy('');
  }
  return (
    <>
      <div className="page-head">
        <h1 style={{ margin: 0 }}>Prullenbak</h1>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Verwijderde processen en objecten blijven hier staan tot een eigenaar of beheerder ze definitief verwijdert. Terugzetten herstelt ook de koppelingen en relaties.
      </p>
      {error && <div className="error-box">{error}</div>}
      {!items ? (
        <div className="empty">Laden…</div>
      ) : items.length ? (
        <table className="table">
          <thead>
            <tr>
              <th>Naam</th>
              <th>Soort</th>
              <th>Verwijderd</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((t) => (
              <tr key={t.id}>
                <td>
                  <b>{t.name}</b>
                </td>
                <td>{t.kind === 'proces' ? 'Proces' : 'Bibliotheekobject'}</td>
                <td className="small">
                  {formatDate(t.deletedAt)} door {t.deletedBy}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn btn-sm" disabled={busy === t.id} onClick={() => act(t.id, 'POST')}>
                    Terugzetten
                  </button>{' '}
                  {admin && (
                    <button
                      className="btn btn-sm btn-ghost btn-danger"
                      disabled={busy === t.id}
                      onClick={() => confirm(`"${t.name}" definitief verwijderen? Dit kan niet ongedaan worden gemaakt.`) && act(t.id, 'DELETE')}
                    >
                      Definitief verwijderen
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="empty">De prullenbak is leeg.</div>
      )}
    </>
  );
}
