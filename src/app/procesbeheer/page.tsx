'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { Modal } from '@/components/Modal';
import { api } from '@/lib/api';
import { buildTree, flatten, type TreeNode } from '@/lib/processTree';
import type { ProcessCategory, ProcessSummary } from '@/lib/types';
import { useMe } from '@/lib/useMe';
import { StatusChip } from '@/components/WorkflowBar';
import { TransferDialog } from '@/components/TransferDialog';

interface ModelItem {
  projectId: string;
  projectName: string;
  analysisId: string;
  title: string;
  stepCount: number;
  updatedAt: string;
  process?: { id: string; name: string; version?: number };
  newerInModelleren: boolean;
}
type Drop = { parentId: string | null; category: ProcessCategory };
const DRAG_TYPE = 'application/x-vxi-model';

const CATEGORIES: { key: ProcessCategory; label: string; hint: string }[] = [
  { key: 'besturend', label: 'Besturende processen', hint: 'Strategie, planning, kwaliteit en verantwoording' },
  { key: 'primair', label: 'Primaire processen', hint: 'De waardeketen: van vraag tot levering' },
  { key: 'ondersteunend', label: 'Ondersteunende processen', hint: 'HR, financiën, ICT, inkoop, facilitair' },
];

type Edit = { mode: 'new'; parentId: string | null; name: string; category: ProcessCategory } | { mode: 'rename'; id: string; name: string };

export default function ProceshuisPage() {
  const [list, setList] = useState<ProcessSummary[] | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<'huis' | 'structuur'>('huis');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [query, setQuery] = useState('');
  const me = useMe();
  const canEdit = !!me && me.role !== 'lezer';
  const router = useRouter();
  const [models, setModels] = useState<ModelItem[] | null>(null);
  const [modelQuery, setModelQuery] = useState('');
  const [onlyNew, setOnlyNew] = useState(false);
  const [dragging, setDragging] = useState<ModelItem | null>(null);
  const [over, setOver] = useState('');
  const [transfer, setTransfer] = useState<{ item: ModelItem; placement?: Drop } | null>(null);
  const [placedNotice, setPlacedNotice] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => {
    if (canEdit) api<ModelItem[]>('/api/procesbeheer/modellen').then(setModels).catch(() => setModels([]));
  }, [canEdit]);

  /** Maakt een element een plek waar je een model uit Modelleren op kunt laten vallen. */
  const dropZone = (key: string, target: Drop) =>
    canEdit
      ? {
          onDragOver: (e: DragEvent) => {
            if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'copy';
            if (over !== key) setOver(key);
          },
          onDragLeave: (e: DragEvent) => {
            if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver((o) => (o === key ? '' : o));
          },
          onDrop: (e: DragEvent) => {
            const raw = e.dataTransfer.getData(DRAG_TYPE);
            if (!raw) return;
            e.preventDefault();
            e.stopPropagation();
            setOver('');
            setDragging(null);
            const item = models?.find((m) => m.analysisId === raw);
            if (item) setTransfer({ item, placement: target });
          },
        }
      : {};
  const zoneClass = (key: string) => (dragging ? `drop-ok${over === key ? ' drop-over' : ''}` : '');

  const [reviews, setReviews] = useState<{ mine: ProcessSummary[]; all: ProcessSummary[] } | null>(null);
  const load = () => {
    api<{ mine: ProcessSummary[]; all: ProcessSummary[] }>('/api/procesbeheer/reviews').then(setReviews).catch(() => setReviews(null));
    return api<ProcessSummary[]>('/api/procesbeheer/processes').then(setList).catch((e) => setError(e.message));
  };
  useEffect(() => {
    load();
    try {
      const v = localStorage.getItem('vxi-proceshuis-view');
      if (v === 'structuur' || v === 'huis') setView(v);
    } catch {
      /* geen opslag beschikbaar */
    }
  }, []);
  const switchView = (v: 'huis' | 'structuur') => {
    setView(v);
    try {
      localStorage.setItem('vxi-proceshuis-view', v);
    } catch {
      /* geen opslag beschikbaar */
    }
  };

  const tree = useMemo(() => buildTree(list ?? []), [list]);
  const flat = useMemo(() => flatten(tree), [tree]);
  const withModel = flat.filter((n) => n.hasModel).length;

  async function run(fn: () => Promise<unknown>) {
    setError('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function saveEdit() {
    if (!edit?.name.trim()) return;
    await run(async () => {
      if (edit.mode === 'new')
        await api('/api/procesbeheer/processes', { method: 'POST', json: { name: edit.name, parentId: edit.parentId, category: edit.category } });
      else await api(`/api/procesbeheer/processes/${edit.id}`, { method: 'PATCH', json: { name: edit.name } });
      setEdit(null);
    });
  }

  const move = (n: TreeNode, parentId: string | null, index: number) =>
    run(() => api(`/api/procesbeheer/processes/${n.id}`, { method: 'PATCH', json: { parentId, index } }));

  const siblingsOf = (n: TreeNode) => (n.parentId ? (flat.find((x) => x.id === n.parentId)?.children ?? []) : tree);

  function remove(n: TreeNode) {
    if (n.children.length) return setError(`"${n.name}" heeft nog subprocessen. Verplaats of verwijder die eerst.`);
    if (!confirm(`"${n.code} ${n.name}" verwijderen?${n.hasModel ? ' De procesplaat en alle versies gaan verloren.' : ''} Het model in Modelleren blijft bestaan.`)) return;
    run(() => api(`/api/procesbeheer/processes/${n.id}`, { method: 'DELETE' }));
  }

  const matches = (n: TreeNode): boolean => !query || n.name.toLowerCase().includes(query.toLowerCase()) || n.children.some(matches);

  return (
    <>
      <section className="project-hero hero-green">
        <div className="project-hero-text">
          <span className="hero-back" style={{ cursor: 'default' }}>
            Procesbeheer
          </span>
          <h1>Proceshuis</h1>
          <div className="hero-meta">
            {list === null ? 'Laden…' : `${flat.length} processen · ${withModel} met procesplaat`}
          </div>
        </div>
        {canEdit && (
          <button className="btn btn-cta btn-lg" onClick={() => setEdit({ mode: 'new', parentId: null, name: '', category: 'primair' })}>
            + Nieuw hoofdproces
          </button>
        )}
        <div className="hero-stripe" aria-hidden="true" />
        <div className="hero-stripe green" aria-hidden="true" />
      </section>

      <div className="section-head">
        <div className="segmented" role="tablist" aria-label="Weergave" hidden={!canEdit}>
          <button role="tab" aria-selected={view === 'huis'} className={view === 'huis' ? 'on' : ''} onClick={() => switchView('huis')}>
            Huis
          </button>
          <button role="tab" aria-selected={view === 'structuur'} className={view === 'structuur' ? 'on' : ''} onClick={() => switchView('structuur')}>
            Structuur bewerken
          </button>
        </div>
        <input className="input" placeholder="Zoek een proces" aria-label="Zoek een proces" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: 280 }} />
      </div>

      {canEdit && (() => {
        const today = new Date().toISOString().slice(0, 10);
        const overdue = flat.filter((n) => n.reviewDate && n.reviewDate < today);
        const others = (reviews?.all ?? []).filter((r) => !reviews?.mine.some((m) => m.id === r.id));
        if (!reviews?.mine.length && !others.length && !overdue.length) return null;
        const code = (pid: string) => flat.find((n) => n.id === pid)?.code ?? '';
        return (
          <div className="attention">
            {reviews?.mine.length ? (
              <div>
                <b>Wacht op jouw beoordeling</b>
                <ul>
                  {reviews.mine.map((r) => (
                    <li key={r.id}>
                      <Link href={`/procesbeheer/p/${r.id}`}>
                        <span className="code">{code(r.id)}</span> {r.name}
                      </Link>{' '}
                      <span className="muted small">ingediend door {r.review?.requestedBy}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {others.length > 0 && (
              <div>
                <b>Ter review bij anderen</b>
                <ul>
                  {others.map((r) => (
                    <li key={r.id}>
                      <Link href={`/procesbeheer/p/${r.id}`}>
                        <span className="code">{code(r.id)}</span> {r.name}
                      </Link>{' '}
                      <span className="muted small">{r.review?.reviewer ? `bij ${r.review.reviewer.name}` : 'open voor iedereen'}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {overdue.length > 0 && (
              <div>
                <b>Herziening verlopen</b>
                <ul>
                  {overdue.map((n) => (
                    <li key={n.id}>
                      <Link href={`/procesbeheer/p/${n.id}`}>
                        <span className="code">{n.code}</span> {n.name}
                      </Link>{' '}
                      <span className="muted small">gepland {n.reviewDate}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        );
      })()}
      {placedNotice && (
        <div className="info-box" style={{ marginBottom: 12 }}>
          “{placedNotice.title}” staat nu in het proceshuis.{' '}
          <button className="link-btn" onClick={() => router.push(`/procesbeheer/p/${placedNotice.id}`)}>
            Openen
          </button>{' '}
          ·{' '}
          <button className="link-btn" onClick={() => setPlacedNotice(null)}>
            Sluiten
          </button>
        </div>
      )}
      {error && (
        <div className="error-box" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      {list === null ? (
        <div className="empty">Laden…</div>
      ) : !tree.length && !canEdit ? (
        <div className="empty-big">
          <strong>Je proceshuis is nog leeg</strong>
          <span className="muted">
            Begin met de hoofdprocessen (bijv. &quot;Verkoop&quot;, &quot;Levering&quot;, &quot;Service&quot;) en hang daar processen onder.
            <br />
            Of open een analyse in Modelleren en kies <b>Naar procesbeheer</b>.
          </span>
          {canEdit && (
            <button className="btn btn-primary" style={{ marginTop: 10 }} onClick={() => setEdit({ mode: 'new', parentId: null, name: '', category: 'primair' })}>
              + Eerste hoofdproces
            </button>
          )}
        </div>
      ) : view === 'huis' || !canEdit ? (
        <div className={canEdit ? 'house-with-tray' : ''}>
        <div className="house">
          {CATEGORIES.map((cat) => {
            const items = tree.filter((n) => (n.category ?? 'primair') === cat.key && matches(n));
            return (
              <section key={cat.key} className={`house-band band-${cat.key} ${zoneClass(`cat:${cat.key}`)}`} {...dropZone(`cat:${cat.key}`, { parentId: null, category: cat.key })}>
                <header>
                  <h2>{cat.label}</h2>
                  <span className="muted small">{cat.hint}</span>
                  {dragging && <span className="drop-hint">Loslaten = nieuw hoofdproces</span>}
                </header>
                {items.length ? (
                  <div className={`house-row ${cat.key === 'primair' ? 'chain' : ''}`}>
                    {items.map((n) => (
                      <article key={n.id} className={`house-card ${zoneClass(n.id)}`} {...dropZone(n.id, { parentId: n.id, category: cat.key })}>
                        <Link href={`/procesbeheer/p/${n.id}`} className="house-card-title">
                          <span className="code">{n.code}</span> {n.name}
                        </Link>
                        {canEdit ? <StatusChip p={n} /> : null}
                        {n.children.length > 0 && (
                          <ul className="house-children">
                            {n.children.filter(matches).map((c) => (
                              <li key={c.id} className={zoneClass(c.id)} {...dropZone(c.id, { parentId: c.id, category: cat.key })}>
                                <Link href={`/procesbeheer/p/${c.id}`}>
                                  <span className="code">{c.code}</span> {c.name}
                                </Link>
                                {c.published && <span className="dot-ok" title={`Gepubliceerd (publicatie ${c.published.number})`} />}
                                {canEdit && c.status === 'review' && <span className="dot-review" title="Ter review" />}
                                {c.children.length > 0 && <span className="muted small"> · {flatten(c.children).length} onder</span>}
                              </li>
                            ))}
                          </ul>
                        )}
                        {canEdit && (
                          <button className="btn btn-ghost btn-sm house-add" onClick={() => setEdit({ mode: 'new', parentId: n.id, name: '', category: 'primair' })}>
                            + Proces
                          </button>
                        )}
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="muted small house-empty">
                    Nog geen {cat.label.toLowerCase()}.{' '}
                    {canEdit && (
                      <button className="link-btn" onClick={() => setEdit({ mode: 'new', parentId: null, name: '', category: cat.key })}>
                        Toevoegen
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
        {canEdit && (
          <aside className="model-tray" aria-label="Modellen uit Modelleren">
            <header>
              <h3>Uit Modelleren</h3>
              <span className="muted small">Sleep een model naar een band (nieuw hoofdproces) of op een proces (eronder hangen).</span>
            </header>
            <input className="input input-sm" placeholder="Zoek een model" aria-label="Zoek een model" value={modelQuery} onChange={(e) => setModelQuery(e.target.value)} />
            <label className="row small" style={{ gap: 6 }}>
              <input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> Alleen nog niet overgezet
            </label>
            {models === null ? (
              <div className="muted small">Laden…</div>
            ) : (
              (() => {
                const q = modelQuery.toLowerCase();
                const shown = models.filter(
                  (m) => (!onlyNew || !m.process) && (!q || m.title.toLowerCase().includes(q) || m.projectName.toLowerCase().includes(q)),
                );
                if (!models.length)
                  return (
                    <div className="muted small">
                      Nog geen modellen. Maak er een in <Link href="/">Modelleren</Link>.
                    </div>
                  );
                if (!shown.length) return <div className="muted small">Geen modellen gevonden.</div>;
                return (
                  <ul className="model-list">
                    {shown.map((m) => {
                      const placed = m.process && flat.find((x) => x.id === m.process!.id);
                      return (
                        <li
                          key={m.analysisId}
                          className={`model-card ${dragging?.analysisId === m.analysisId ? 'is-dragging' : ''}`}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData(DRAG_TYPE, m.analysisId);
                            e.dataTransfer.setData('text/plain', m.title);
                            e.dataTransfer.effectAllowed = 'copy';
                            setDragging(m);
                          }}
                          onDragEnd={() => (setDragging(null), setOver(''))}
                        >
                          <span className="model-grip" aria-hidden="true">⠿</span>
                          <div className="grow" style={{ minWidth: 0 }}>
                            <b className="model-title">{m.title}</b>
                            <div className="muted small">
                              {m.projectName} · {m.stepCount} stappen
                            </div>
                            {placed ? (
                              <div className="small">
                                <span className="chip chip-ok">In proceshuis</span>
                                {m.newerInModelleren && <span className="chip chip-warn" title="Het model in Modelleren is gewijzigd na het overzetten">Nieuwere versie</span>}
                                <div>
                                  <Link href={`/procesbeheer/p/${placed.id}`}>
                                    {placed.code} {placed.name}
                                  </Link>
                                </div>
                              </div>
                            ) : (
                              <span className="chip">Nog niet overgezet</span>
                            )}
                          </div>
                          <button className="btn btn-ghost btn-sm" title="Overzetten zonder slepen" onClick={() => setTransfer({ item: m })}>
                            Plaatsen
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                );
              })()
            )}
          </aside>
        )}
        </div>
      ) : (
        <div className="tree-panel">
          {flat
            .filter((n) => matches(n))
            .map((n) => {
              const sibs = siblingsOf(n);
              const idx = sibs.findIndex((s) => s.id === n.id);
              const prev = sibs[idx - 1];
              const parent = n.parentId ? flat.find((x) => x.id === n.parentId) : undefined;
              return (
                <div key={n.id} className="tree-row" style={{ paddingLeft: 12 + n.depth * 28 }}>
                  <span className="code">{n.code}</span>
                  <Link href={`/procesbeheer/p/${n.id}`} className="grow tree-name">
                    {n.name}
                  </Link>
                  <StatusChip p={n} />
                  {n.owner && <span className="muted small">{n.owner.name}</span>}
                  {!n.hasModel && <span className="chip">Geen plaat</span>}
                  {!n.parentId && (
                    <select
                      className="input input-sm"
                      aria-label="Plek in het proceshuis"
                      value={n.category ?? 'primair'}
                      onChange={(e) => run(() => api(`/api/procesbeheer/processes/${n.id}`, { method: 'PATCH', json: { category: e.target.value } }))}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label.replace(' processen', '')}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="tree-actions">
                    <button className="btn btn-ghost btn-sm" disabled={idx <= 0} title="Omhoog" aria-label={`${n.name} omhoog`} onClick={() => move(n, n.parentId, idx - 1)}>
                      ↑
                    </button>
                    <button className="btn btn-ghost btn-sm" disabled={idx >= sibs.length - 1} title="Omlaag" aria-label={`${n.name} omlaag`} onClick={() => move(n, n.parentId, idx + 1)}>
                      ↓
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      disabled={!prev}
                      title={prev ? `Onder "${prev.name}" hangen` : 'Geen proces erboven om onder te hangen'}
                      aria-label={`${n.name} een niveau dieper`}
                      onClick={() => prev && move(n, prev.id, prev.children.length)}
                    >
                      →
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      disabled={!parent}
                      title="Een niveau hoger"
                      aria-label={`${n.name} een niveau hoger`}
                      onClick={() => parent && move(n, parent.parentId, siblingsOf(parent).findIndex((s) => s.id === parent.id) + 1)}
                    >
                      ←
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ mode: 'new', parentId: n.id, name: '', category: 'primair' })}>
                      + Sub
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ mode: 'rename', id: n.id, name: n.name })}>
                      Hernoemen
                    </button>
                    <button className="btn btn-ghost btn-sm btn-danger" onClick={() => remove(n)}>
                      Verwijderen
                    </button>
                  </div>
                </div>
              );
            })}
          <p className="muted small" style={{ padding: '10px 12px 0' }}>
            Pijltjes: ↑↓ volgorde, → onder het proces erboven hangen, ← een niveau hoger. De nummering past zich vanzelf aan.
          </p>
        </div>
      )}

      {transfer && (
        <TransferDialog
          projectId={transfer.item.projectId}
          analysisId={transfer.item.analysisId}
          placement={transfer.placement}
          onClose={() => setTransfer(null)}
          onDone={async (id) => {
            const title = transfer.item.title;
            setTransfer(null);
            await load();
            api<ModelItem[]>('/api/procesbeheer/modellen').then(setModels).catch(() => undefined);
            setPlacedNotice({ id, title });
          }}
        />
      )}
      {edit && (
        <Modal
          title={edit.mode === 'rename' ? 'Proces hernoemen' : edit.parentId ? 'Nieuw subproces' : 'Nieuw hoofdproces'}
          onClose={() => setEdit(null)}
          footer={
            <>
              <button className="btn" onClick={() => setEdit(null)}>
                Annuleren
              </button>
              <button className="btn btn-primary" disabled={!edit.name.trim()} onClick={saveEdit}>
                {edit.mode === 'rename' ? 'Opslaan' : 'Toevoegen'}
              </button>
            </>
          }
        >
          <div className="stack">
            {edit.mode === 'new' && edit.parentId && (
              <div className="muted small">
                Onder: <b>{flat.find((x) => x.id === edit.parentId)?.code} {flat.find((x) => x.id === edit.parentId)?.name}</b>
              </div>
            )}
            <label className="field">
              Naam
              <input
                className="input"
                autoFocus
                value={edit.name}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && saveEdit()}
                placeholder="bijv. Order tot levering"
              />
            </label>
            {edit.mode === 'new' && !edit.parentId && (
              <label className="field">
                Plek in het proceshuis
                <select className="input" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value as ProcessCategory })}>
                  {CATEGORIES.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

