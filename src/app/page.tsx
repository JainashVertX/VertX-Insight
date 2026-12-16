'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/components/Modal';
import { api, formatDate } from '@/lib/api';
import type { Project } from '@/lib/types';
import { useMe } from '@/lib/useMe';

export default function ProjectsPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'nieuw' | 'naam'>('nieuw');
  const [editing, setEditing] = useState<{ id?: string; name: string } | null>(null);

  const me = useMe();
  useEffect(() => {
    if (me?.role === 'lezer') router.replace('/procesbeheer/voorpagina');
  }, [me, router]);

  const load = () => api<Project[]>('/api/projects').then(setProjects).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const visible = useMemo(() => {
    const list = (projects ?? []).filter((p) => p.name.toLowerCase().includes(query.toLowerCase()));
    return sort === 'naam' ? [...list].sort((a, b) => a.name.localeCompare(b.name, 'nl')) : list;
  }, [projects, query, sort]);

  async function save() {
    if (!editing?.name.trim()) return;
    try {
      if (editing.id) {
        await api(`/api/projects/${editing.id}`, { method: 'PATCH', json: { name: editing.name } });
        setEditing(null);
        load();
      } else {
        const p = await api<Project>('/api/projects', { method: 'POST', json: { name: editing.name } });
        router.push(`/projects/${p.id}`);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function remove(p: Project) {
    if (!confirm(`Project "${p.name}" en alle bronnen en analyses verwijderen? Dit kan niet ongedaan worden gemaakt.`)) return;
    await api(`/api/projects/${p.id}`, { method: 'DELETE' }).catch((e) => setError(e.message));
    load();
  }

  return (
    <>
      <section className="project-hero">
        <div className="project-hero-text">
          <span className="hero-back" style={{ cursor: 'default' }}>
            Modelleren
          </span>
          <h1>Projecten</h1>
          <div className="hero-meta">Van werkinstructie, presentatie of interview naar een gecontroleerd procesmodel.</div>
        </div>
        <button className="btn btn-cta btn-lg" onClick={() => setEditing({ name: '' })}>
          + Nieuw project
        </button>
        <div className="hero-stripe" aria-hidden="true" />
        <div className="hero-stripe green" aria-hidden="true" />
      </section>

      <div className="section-head" style={{ marginTop: 8 }}>
        <h2 style={{ margin: 0 }}>
          Alle projecten <span className="section-count">{projects?.length ?? 0}</span>
        </h2>
        <div className="row">
          <input className="input" placeholder="Zoek een project" aria-label="Zoek een project" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: 260 }} />
          <select className="input" aria-label="Sorteren" value={sort} onChange={(e) => setSort(e.target.value as 'nieuw' | 'naam')} style={{ width: 170 }}>
            <option value="nieuw">Nieuwste eerst</option>
            <option value="naam">Op naam</option>
          </select>
        </div>
      </div>

      {error && <div className="error-box">{error}</div>}
      {projects === null ? (
        <div className="empty">Laden…</div>
      ) : visible.length === 0 ? (
        <div className="empty-big">
          <strong>{query ? 'Geen projecten gevonden' : 'Nog geen projecten'}</strong>
          <span className="muted">{query ? 'Probeer een andere zoekterm.' : 'Maak je eerste project aan en voeg daarna je bronnen toe.'}</span>
        </div>
      ) : (
        <div className="tile-grid wide">
          {visible.map((p) => (
            <article key={p.id} className="project-tile">
              <span className="project-tile-mark" aria-hidden="true">
                {p.name.trim().slice(0, 1).toUpperCase()}
              </span>
              <a href={`/projects/${p.id}`} className="analysis-tile-title" onClick={(e) => (e.preventDefault(), router.push(`/projects/${p.id}`))}>
                {p.name}
              </a>
              <div className="muted small">Bijgewerkt {formatDate(p.updatedAt)}</div>
              <div className="row" style={{ marginTop: 'auto' }}>
                <button className="btn btn-primary btn-sm" onClick={() => router.push(`/projects/${p.id}`)}>
                  Openen
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => setEditing({ id: p.id, name: p.name })}>
                  Hernoemen
                </button>
                <button className="btn btn-ghost btn-sm btn-danger" onClick={() => remove(p)}>
                  Verwijderen
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {editing && (
        <Modal
          title={editing.id ? 'Project hernoemen' : 'Nieuw project'}
          onClose={() => setEditing(null)}
          footer={
            <>
              <button className="btn" onClick={() => setEditing(null)}>
                Annuleren
              </button>
              <button className="btn btn-primary" onClick={save} disabled={!editing.name.trim()}>
                {editing.id ? 'Opslaan' : 'Aanmaken'}
              </button>
            </>
          }
        >
          <label className="field">
            Naam
            <input
              className="input"
              autoFocus
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && save()}
            />
          </label>
        </Modal>
      )}
    </>
  );
}
