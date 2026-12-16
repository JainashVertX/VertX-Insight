'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { Modal } from '@/components/Modal';
import { RichText, RichTextEditor } from '@/components/RichText';
import { richToText } from '@/lib/richtext';
import { api } from '@/lib/api';
import type { LibraryObject, LibraryType, ObjectUsage, Relation } from '@/lib/types';
import { relLabel } from '@/lib/relations';
import { LIBRARY_LABELS, LIBRARY_TYPES } from '@/lib/types';
import { useMe } from '@/lib/useMe';

type Data = { objects: LibraryObject[]; usage: Record<string, ObjectUsage[]> };

export default function LibraryPage() {
  return (
    <Suspense fallback={<div className="empty">Laden…</div>}>
      <Library />
    </Suspense>
  );
}

function Library() {
  const router = useRouter();
  const params = useSearchParams();
  const openId = params.get('object');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const initialType = params.get('type');
  const [type, setType] = useState<LibraryType | 'alle'>(LIBRARY_TYPES.includes(initialType as LibraryType) ? (initialType as LibraryType) : 'alle');
  const me = useMe();
  const canEdit = !!me && me.role !== 'lezer';
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState<{ type: LibraryType; name: string; description: string } | null>(null);

  const load = () => api<Data>('/api/procesbeheer/library').then(setData).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const objects = data?.objects ?? [];
  const count = (t: LibraryType) => objects.filter((o) => o.type === t).length;
  const visible = useMemo(
    () =>
      objects.filter(
        (o) =>
          (type === 'alle' || o.type === type) &&
          (!query || [o.name, richToText(o.description), ...(o.aliases ?? [])].some((s) => s.toLowerCase().includes(query.toLowerCase()))),
      ),
    [objects, type, query],
  );
  const usedIn = (id: string) => data?.usage[id] ?? [];
  const processCount = (id: string) => new Set(usedIn(id).map((u) => u.processId)).size;
  const open = openId ? objects.find((o) => o.id === openId) : undefined;
  const setOpen = (id: string | null) => router.replace(id ? `/procesbeheer/bibliotheek?object=${id}` : '/procesbeheer/bibliotheek', { scroll: false });

  async function create() {
    if (!creating?.name.trim()) return;
    try {
      const o = await api<LibraryObject>('/api/procesbeheer/library', { method: 'POST', json: creating });
      setCreating(null);
      await load();
      setOpen(o.id);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <section className="project-hero hero-green">
        <div className="project-hero-text">
          <span className="hero-back" style={{ cursor: 'default' }}>
            Procesbeheer
          </span>
          <h1>Bibliotheek</h1>
          <div className="hero-meta">Rollen, systemen, documenten en afdelingen: één keer vastgelegd, in alle processen hergebruikt.</div>
        </div>
        {canEdit && (
          <button className="btn btn-cta btn-lg" onClick={() => setCreating({ type: type === 'alle' ? 'rol' : type, name: '', description: '' })}>
            + Nieuw object
          </button>
        )}
        <div className="hero-stripe" aria-hidden="true" />
        <div className="hero-stripe green" aria-hidden="true" />
      </section>

      <div className="section-head">
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className={`chip chip-toggle ${type === 'alle' ? 'on' : ''}`} onClick={() => setType('alle')}>
            Alles {objects.length}
          </button>
          {LIBRARY_TYPES.map((t) => (
            <button key={t} className={`chip chip-toggle ${type === t ? 'on' : ''}`} onClick={() => setType(t)}>
              {LIBRARY_LABELS[t].many} {count(t)}
            </button>
          ))}
        </div>
        <input className="input" placeholder="Zoek in de bibliotheek" aria-label="Zoek in de bibliotheek" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: 280 }} />
      </div>
      {error && (
        <div className="error-box" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      {data === null ? (
        <div className="empty">Laden…</div>
      ) : !objects.length ? (
        <div className="empty-big">
          <strong>De bibliotheek is nog leeg</strong>
          <span className="muted">
            Objecten ontstaan vanzelf als je een model overzet vanuit Modelleren (rollen uit de lanes, en systemen en documenten die de AI herkent). Je kunt ze ook zelf
            toevoegen.
          </span>
        </div>
      ) : (
        <div className="panel" style={{ padding: 0, overflow: 'hidden' }}>
          <table className="table lib-table">
            <thead>
              <tr>
                <th>Naam</th>
                <th>Type</th>
                <th>Gebruikt in</th>
                <th>Omschrijving</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((o) => (
                <tr key={o.id} className={`clickable ${openId === o.id ? 'selected' : ''}`} onClick={() => setOpen(o.id)}>
                  <td>
                    <button className="link-btn strong" onClick={(e) => (e.stopPropagation(), setOpen(o.id))}>
                      {o.name}
                    </button>
                    {o.aliases?.length ? <div className="muted small">ook: {o.aliases.join(', ')}</div> : null}
                  </td>
                  <td>
                    <span className={`chip type-${o.type}`}>{LIBRARY_LABELS[o.type].one}</span>
                  </td>
                  <td>{processCount(o.id) ? `${processCount(o.id)} proces${processCount(o.id) === 1 ? '' : 'sen'}` : <span className="muted">niet gebruikt</span>}</td>
                  <td className="small muted">{richToText(o.description).slice(0, 140)}</td>
                </tr>
              ))}
              {!visible.length && (
                <tr>
                  <td colSpan={4} className="empty">
                    Niets gevonden.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {open && <ObjectDrawer key={open.id} canEdit={canEdit} object={open} usage={usedIn(open.id)} all={objects} onClose={() => setOpen(null)} onChanged={load} onError={setError} />}

      {creating && (
        <Modal
          title="Nieuw object"
          onClose={() => setCreating(null)}
          footer={
            <>
              <button className="btn" onClick={() => setCreating(null)}>
                Annuleren
              </button>
              <button className="btn btn-primary" disabled={!creating.name.trim()} onClick={create}>
                Toevoegen
              </button>
            </>
          }
        >
          <div className="stack">
            <label className="field">
              Type
              <select className="input" value={creating.type} onChange={(e) => setCreating({ ...creating, type: e.target.value as LibraryType })}>
                {LIBRARY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {LIBRARY_LABELS[t].one}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Naam
              <input className="input" autoFocus value={creating.name} onChange={(e) => setCreating({ ...creating, name: e.target.value })} />
            </label>
            <label className="field">
              Omschrijving (optioneel)
              <textarea className="input" rows={3} value={creating.description} onChange={(e) => setCreating({ ...creating, description: e.target.value })} />
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}

function ObjectDrawer({
  canEdit,
  object,
  usage,
  all,
  onClose,
  onChanged,
  onError,
}: {
  canEdit: boolean;
  object: LibraryObject;
  usage: ObjectUsage[];
  all: LibraryObject[];
  onClose: () => void;
  onChanged: () => Promise<unknown>;
  onError: (msg: string) => void;
}) {
  const [name, setName] = useState(object.name);
  const [description, setDescription] = useState<string | null>(null);
  const [aliases, setAliases] = useState((object.aliases ?? []).join(', '));
  const [type, setType] = useState<LibraryType>(object.type);
  const [mergeInto, setMergeInto] = useState('');
  const [saving, setSaving] = useState(false);
  const dirty = name !== object.name || description !== null || aliases !== (object.aliases ?? []).join(', ') || type !== object.type;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function act(fn: () => Promise<unknown>, close = false) {
    setSaving(true);
    try {
      await fn();
      await onChanged();
      if (close) onClose();
    } catch (e) {
      onError((e as Error).message);
    }
    setSaving(false);
  }

  const processes = [...new Map(usage.map((u) => [u.processId, u.processName])).entries()];

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={object.name}>
        <button className="btn btn-ghost drawer-close" onClick={onClose} aria-label="Sluiten">
          ✕
        </button>
        <div className="stack">
          <div className="drawer-head">
            <span className={`chip type-${object.type}`}>{LIBRARY_LABELS[object.type].one}</span>
            <h2 style={{ marginTop: 8 }}>{object.name}</h2>
          </div>

          {(object.type === 'rol' || object.type === 'afdeling' || object.type === 'extern') ? (
            <RoleHandbook usage={usage} />
          ) : (
            <section>
              <h3>Gebruikt in</h3>
              {processes.length ? (
                <ul className="plain-list">
                  {processes.map(([pid, pname]) => {
                    const rows = usage.filter((u) => u.processId === pid);
                    const steps = [...new Set(rows.flatMap((u) => u.steps.map((s) => s.label)))];
                    const cats = [...new Set(rows.flatMap((u) => (u.relations ?? []).map((r) => relLabel(r.category))))];
                    return (
                      <li key={pid}>
                        <Link href={`/procesbeheer/p/${pid}`}>{pname}</Link>
                        <span className="muted small">
                          {cats.length ? ` · ${cats.join(', ')}` : ''}
                          {steps.length ? ` · ${steps.length} stap${steps.length === 1 ? '' : 'pen'}: ${steps.slice(0, 6).join(', ')}${steps.length > 6 ? ' …' : ''}` : ' · hele proces'}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="muted">Nog in geen enkel proces gebruikt.</div>
              )}
            </section>
          )}
          {(object.type === 'risico' || object.type === 'maatregel') && <ControlLinks object={object} all={all} canEdit={canEdit} />}

          {!canEdit && (object.description || object.aliases?.length) ? (
            <section>
              {object.description && <RichText html={object.description} />}
              {object.aliases?.length ? <p className="muted small">Ook bekend als: {object.aliases.join(', ')}</p> : null}
            </section>
          ) : null}
          {canEdit && (
          <>
          <section className="stack">
            <h3 style={{ margin: 0 }}>Gegevens</h3>
            <div className="grid-2">
              <label className="field">
                Naam
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="field">
                Type
                <select className="input" value={type} onChange={(e) => setType(e.target.value as LibraryType)}>
                  {LIBRARY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {LIBRARY_LABELS[t].one}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="field">
              Omschrijving
              <RichTextEditor value={object.description} onChange={setDescription} minHeight={120} placeholder="Wat is dit, wie is eigenaar, waar te vinden…" />
            </div>
            <label className="field">
              Andere namen (komma-gescheiden)
              <input className="input" value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="bijv. PLM-medewerker, Product Lifecycle Management" />
              <span className="muted small">Bij het overzetten van nieuwe modellen worden deze namen automatisch aan dit object gekoppeld.</span>
            </label>
            <div className="row">
              <button
                className="btn btn-primary"
                disabled={!dirty || saving || !name.trim()}
                onClick={() =>
                  act(() =>
                    api(`/api/procesbeheer/library/${object.id}`, {
                      method: 'PATCH',
                      json: { name, ...(description !== null ? { description } : {}), type, aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean) },
                    }),
                  )
                }
              >
                Opslaan
              </button>
            </div>
          </section>

          <section className="stack">
            <h3 style={{ margin: 0 }}>Samenvoegen</h3>
            <span className="muted small">Is dit hetzelfde als een ander object? Alle koppelingen gaan mee en deze naam wordt een &quot;andere naam&quot; van het gekozen object.</span>
            <div className="row" style={{ gap: 6 }}>
              <select className="input grow" value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} aria-label="Samenvoegen met">
                <option value="">Kies een object…</option>
                {all
                  .filter((o) => o.id !== object.id)
                  .sort((a, b) => Number(b.type === object.type) - Number(a.type === object.type) || a.name.localeCompare(b.name, 'nl'))
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({LIBRARY_LABELS[o.type].one.toLowerCase()})
                    </option>
                  ))}
              </select>
              <button
                className="btn"
                disabled={!mergeInto || saving}
                onClick={() => {
                  const target = all.find((o) => o.id === mergeInto);
                  if (target && confirm(`"${object.name}" samenvoegen met "${target.name}"?`))
                    act(() => api(`/api/procesbeheer/library/${object.id}/merge`, { method: 'POST', json: { intoId: mergeInto } }), true);
                }}
              >
                Samenvoegen
              </button>
            </div>
          </section>

          <section>
            <button
              className="btn btn-ghost btn-danger"
              disabled={saving}
              onClick={() => {
                if (confirm(`"${object.name}" verwijderen?${processes.length ? ` Het wordt ontkoppeld uit ${processes.length} proces(sen).` : ''}`))
                  act(() => api(`/api/procesbeheer/library/${object.id}`, { method: 'DELETE' }), true);
              }}
            >
              Verwijderen
            </button>
          </section>
          </>
          )}
        </div>
      </aside>
    </div>
  );
}

/** Rolhandboek: wat doet deze rol in welke processen (uitvoerder via de lane, plus RACI en andere relaties). */
function RoleHandbook({ usage }: { usage: ObjectUsage[] }) {
  const byProcess = new Map<string, { name: string; steps: Map<string, { label: string; letters: Set<string> }>; whole: Set<string> }>();
  for (const u of usage) {
    const p = byProcess.get(u.processId) ?? byProcess.set(u.processId, { name: u.processName, steps: new Map(), whole: new Set() }).get(u.processId)!;
    const label = (id: string) => u.steps.find((s) => s.id === id)?.label ?? id;
    if (u.as === 'lane') for (const s of u.steps) (p.steps.get(s.id) ?? p.steps.set(s.id, { label: s.label, letters: new Set() }).get(s.id)!).letters.add('R');
    for (const r of u.relations ?? []) {
      const letter = r.category === 'raci' ? (r.characteristic ?? '?') : relLabel(r.category);
      if (r.stepId) (p.steps.get(r.stepId) ?? p.steps.set(r.stepId, { label: label(r.stepId), letters: new Set() }).get(r.stepId)!).letters.add(letter);
      else p.whole.add(letter);
    }
  }
  const total = [...byProcess.values()].reduce((t, p) => t + p.steps.size, 0);
  return (
    <section>
      <h3>Rolhandboek</h3>
      {byProcess.size ? (
        <>
          <p className="muted small" style={{ marginTop: 0 }}>
            {total} activiteit{total === 1 ? '' : 'en'} in {byProcess.size} proces{byProcess.size === 1 ? '' : 'sen'}. R = voert uit, A = eindverantwoordelijk, C = geraadpleegd, I = geïnformeerd.
          </p>
          {[...byProcess].map(([pid, p]) => (
            <div key={pid} className="handbook-proc">
              <Link href={`/procesbeheer/p/${pid}`}>
                <b>{p.name}</b>
              </Link>
              {p.whole.size > 0 && <span className="muted small"> · hele proces: {[...p.whole].join(', ')}</span>}
              <ul className="plain-list" style={{ gap: 4, marginTop: 4 }}>
                {[...p.steps.values()].map((s, i) => (
                  <li key={i} className="small">
                    {[...s.letters].map((l) =>
                      l.length === 1 ? (
                        <b key={l} className={`raci-badge raci-${l}`}>
                          {l}
                        </b>
                      ) : (
                        <span key={l} className="chip">
                          {l}
                        </span>
                      ),
                    )}{' '}
                    {s.label}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      ) : (
        <div className="muted">Deze rol komt nog in geen enkel proces voor.</div>
      )}
    </section>
  );
}

/** Risico ↔ beheersmaatregel ("beheerst door"). */
function ControlLinks({ object, all, canEdit }: { object: LibraryObject; all: LibraryObject[]; canEdit: boolean }) {
  const [rels, setRels] = useState<Relation[] | null>(null);
  const [pick, setPick] = useState('');
  const [error, setError] = useState('');
  const load = () => api<Relation[]>('/api/procesbeheer/relations').then((r) => setRels(r.filter((x) => x.category === 'beheerst'))).catch(() => setRels([]));
  useEffect(() => {
    load();
  }, []);
  const isRisk = object.type === 'risico';
  const linked = (rels ?? []).filter((r) => (isRisk ? r.objectId === object.id : r.otherObjectId === object.id));
  const other = (r: Relation) => all.find((o) => o.id === (isRisk ? r.otherObjectId : r.objectId));
  const candidates = all.filter((o) => o.type === (isRisk ? 'maatregel' : 'risico') && !linked.some((r) => other(r)?.id === o.id));
  async function add() {
    setError('');
    try {
      await api('/api/procesbeheer/relations', { method: 'POST', json: isRisk ? { category: 'beheerst', objectId: object.id, otherObjectId: pick } : { category: 'beheerst', objectId: pick, otherObjectId: object.id } });
      setPick('');
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section>
      <h3>{isRisk ? 'Beheerst door' : 'Beheerst deze risico’s'}</h3>
      {linked.length ? (
        <ul className="plain-list">
          {linked.map((r) => (
            <li key={r.id}>
              <Link href={`/procesbeheer/bibliotheek?object=${other(r)?.id}`}>{other(r)?.name ?? '?'}</Link>
              {canEdit && (
                <button className="link-btn rel-x" aria-label="Verwijderen" onClick={() => api(`/api/procesbeheer/relations/${r.id}`, { method: 'DELETE' }).then(load)}>
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="muted small">{rels ? (isRisk ? 'Nog geen beheersmaatregel gekoppeld.' : 'Nog niet aan een risico gekoppeld.') : 'Laden…'}</div>
      )}
      {canEdit && candidates.length > 0 && (
        <div className="row" style={{ gap: 6, marginTop: 6 }}>
          <select className="input input-sm grow" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={isRisk ? 'Maatregel koppelen' : 'Risico koppelen'}>
            <option value="">{isRisk ? 'Kies een beheersmaatregel…' : 'Kies een risico…'}</option>
            {candidates.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <button className="btn btn-sm" disabled={!pick} onClick={add}>
            Koppelen
          </button>
        </div>
      )}
      {error && <div className="error-box small">{error}</div>}
    </section>
  );
}
