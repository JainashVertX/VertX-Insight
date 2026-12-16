'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '@/components/Modal';
import { printDiagram, ProcessViewer } from '@/components/ProcessViewer';
import { ProcessDiagramEditor } from '@/components/ProcessDiagramEditor';
import { VersionCompare } from '@/components/VersionCompare';
import { RaciMatrix } from '@/components/RaciMatrix';
import { RichText, RichTextEditor } from '@/components/RichText';
import { TransferDialog } from '@/components/TransferDialog';
import { StatusChip, useMembers, WorkflowBar } from '@/components/WorkflowBar';
import { api, formatDate } from '@/lib/api';
import { buildTree, flatten, pathTo } from '@/lib/processTree';
import type { HistoryEntry, LibraryObject, LibraryType, ManagedProcess, ObjectUsage, ProcessLinks, ProcessSummary, ProcessVersion, Relation, RelationCategory } from '@/lib/types';
import { LIBRARY_LABELS, RACI_LABELS, RELATION_CATEGORIES } from '@/lib/types';
import { useMe } from '@/lib/useMe';
import { relLabel } from '@/lib/relations';
import { exportHandbook } from '@/lib/handbookExport';

type Detail = ManagedProcess & { relations: Relation[]; sourceChanged: boolean; sourceExists: boolean };
type Tab = 'plaat' | 'raci' | 'relaties' | 'sub' | 'versies' | 'geschiedenis' | 'gegevens';

export default function ProcessPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [p, setP] = useState<Detail | null>(null);
  const [all, setAll] = useState<ProcessSummary[]>([]);
  const [lib, setLib] = useState<LibraryObject[]>([]);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('plaat');
  const [selected, setSelected] = useState<string | null>(null);
  const [transfer, setTransfer] = useState(false);
  const [versions, setVersions] = useState<ProcessVersion[] | null>(null);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [viewVersion, setViewVersion] = useState<ProcessVersion | null>(null);
  const [desc, setDesc] = useState<string | null>(null);
  const [exporting, setExporting] = useState('');
  const [editing, setEditing] = useState(false);
  const [focusActor, setFocusActor] = useState('');
  const [notice, setNotice] = useState('');
  const viewerRef = useRef<unknown>(null);
  const viewer = useMe();
  const canEdit = !!viewer && viewer.role !== 'lezer';
  const members = useMembers();

  const load = async () => {
    try {
      const [proc, list, library] = await Promise.all([
        api<Detail>(`/api/procesbeheer/processes/${id}`),
        api<ProcessSummary[]>('/api/procesbeheer/processes'),
        api<{ objects: LibraryObject[]; usage: Record<string, ObjectUsage[]> }>('/api/procesbeheer/library'),
      ]);
      setP(proc);
      setAll(list);
      setLib(library.objects);
      setHistory(null);
      if (!proc.model) setTab((t) => (t === 'plaat' || t === 'raci' ? 'sub' : t));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    setSelected(null);
    setVersions(null);
    setHistory(null);
    setTab('plaat');
    setEditing(false);
    setFocusActor('');
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => {
    if (tab === 'versies' && !versions) api<ProcessVersion[]>(`/api/procesbeheer/processes/${id}/versions`).then(setVersions).catch((e) => setError(e.message));
    if (tab === 'geschiedenis' && !history) api<HistoryEntry[]>(`/api/procesbeheer/processes/${id}/history`).then(setHistory).catch((e) => setError(e.message));
  }, [tab, versions, history, id]);

  const tree = useMemo(() => buildTree(all), [all]);
  const flat = useMemo(() => flatten(tree), [tree]);
  const crumbs = useMemo(() => pathTo(tree, id), [tree, id]);
  const me = flat.find((n) => n.id === id);
  const byId = (oid: string) => lib.find((o) => o.id === oid);
  const procName = (pid: string) => {
    const n = flat.find((x) => x.id === pid);
    return n ? `${n.code} ${n.name}` : undefined;
  };

  async function patch(body: Record<string, unknown>) {
    setError('');
    try {
      await api<ManagedProcess>(`/api/procesbeheer/processes/${id}`, { method: 'PATCH', json: body });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const patchLinks = (links: Partial<ProcessLinks>) => patch({ links });

  async function addRelation(input: { category: RelationCategory; objectId: string; stepId?: string; characteristic?: string }) {
    setError('');
    try {
      await api('/api/procesbeheer/relations', { method: 'POST', json: { ...input, processId: id } });
      await load();
    } catch (e) {
      setError((e as Error).message);
      throw e;
    }
  }
  async function removeRelation(relId: string) {
    setError('');
    try {
      await api(`/api/procesbeheer/relations/${relId}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function newObject(type: LibraryType, name: string) {
    const o = await api<LibraryObject>('/api/procesbeheer/library', { method: 'POST', json: { type, name } });
    setLib((l) => [...l, o]);
    return o;
  }

  async function rename() {
    const name = prompt('Nieuwe naam', p?.name);
    if (name?.trim()) patch({ name });
  }

  async function remove() {
    if (!p) return;
    if (me?.children.length) return setError('Dit proces heeft nog subprocessen. Verplaats of verwijder die eerst (via Structuur bewerken).');
    if (!confirm(`"${p.name}" naar de prullenbak verplaatsen? Je kunt het daar terughalen.`)) return;
    try {
      await api(`/api/procesbeheer/processes/${id}`, { method: 'DELETE' });
      router.push('/procesbeheer');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function addChild(name: string, linkStep?: string) {
    try {
      const child = await api<ManagedProcess>('/api/procesbeheer/processes', { method: 'POST', json: { name, parentId: id } });
      if (linkStep && p) await patchLinks({ subprocesses: { ...p.links.subprocesses, [linkStep]: child.id } });
      else await load();
      return child;
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (error && !p)
    return (
      <div className="stack">
        <div className="error-box">{error}</div>
        <Link href="/procesbeheer">← Terug naar het proceshuis</Link>
      </div>
    );
  if (!p) return <div className="empty">Laden…</div>;

  const flow = p.model?.flow;
  const step = flow && selected ? flow.steps.find((s) => s.id === selected) : undefined;
  const liveSubs = Object.entries(p.links.subprocesses).filter(([, pid]) => procName(pid));
  const subNames = Object.fromEntries(liveSubs.map(([s, pid]) => [s, procName(pid)!]));
  const badges: Record<string, { type: string; name: string }[]> = {};
  for (const [s, l] of Object.entries(p.links.stepObjects)) for (const oid of l) if (byId(oid)) (badges[s] ??= []).push({ type: byId(oid)!.type, name: byId(oid)!.name });
  for (const r of p.relations)
    if (r.stepId && r.category !== 'raci' && byId(r.objectId)) (badges[r.stepId] ??= []).push({ type: byId(r.objectId)!.type, name: `${relLabel(r.category)}: ${byId(r.objectId)!.name}` });
  const roleOfActor = (actorId: string) => byId(p.links.actors[actorId] ?? '')?.name;
  const children = me?.children ?? [];
  const linkedElsewhere = [...new Set(liveSubs.map(([, pid]) => pid))].filter((pid) => !children.some((c) => c.id === pid));
  const stepLabel = (sid?: string) => (sid ? (flow?.steps.find((s) => s.id === sid)?.label ?? 'verwijderde stap') : 'Hele proces');

  // Alle relaties in één lijst: lanes, koppelingen bij stappen en getypeerde relaties.
  type Row = { key: string; category: string; characteristic?: string; object?: LibraryObject; step: string; source: string; relId?: string };
  const rows: Row[] = [];
  if (flow) {
    for (const [actorId, oid] of Object.entries(p.links.actors))
      rows.push({ key: `lane-${actorId}`, category: 'Uitvoerder (lane)', characteristic: 'R', object: byId(oid), step: `Lane ${flow.actors.find((a) => a.id === actorId)?.name ?? ''}`, source: 'Procesplaat' });
    for (const [sid, list] of Object.entries(p.links.stepObjects))
      for (const oid of list) rows.push({ key: `so-${sid}-${oid}`, category: 'Gebruikt', object: byId(oid), step: stepLabel(sid), source: 'Koppeling' });
  }
  for (const r of p.relations) rows.push({ key: r.id, category: relLabel(r.category), characteristic: r.characteristic, object: byId(r.objectId), step: stepLabel(r.stepId), source: 'Relatie', relId: r.id });
  const visibleRows = rows.filter((r) => r.object);

  const overdue = p.reviewDate && p.reviewDate < new Date().toISOString().slice(0, 10);
  const tabs: [Tab, string, number?][] = [
    ['plaat', 'Procesplaat'],
    ...(flow ? ([['raci', 'RACI']] as [Tab, string][]) : []),
    ['relaties', 'Relaties', visibleRows.length],
    ['sub', 'Subprocessen', children.length + linkedElsewhere.length],
    ...(canEdit ? ([['versies', 'Versies', p.model?.version], ['geschiedenis', 'Geschiedenis']] as [Tab, string, number?][]) : []),
    ['gegevens', canEdit ? 'Gegevens' : 'Beschrijving'],
  ];

  return (
    <>
      <nav className="breadcrumb" aria-label="Kruimelpad">
        <Link href="/procesbeheer">Proceshuis</Link>
        {crumbs.slice(0, -1).map((c) => (
          <span key={c.id}>
            {' › '}
            <Link href={`/procesbeheer/p/${c.id}`}>
              {c.code} {c.name}
            </Link>
          </span>
        ))}
      </nav>
      <div className="page-head">
        <div className="row" style={{ alignItems: 'flex-end', gap: 14, flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0 }}>
            {me && <span className="code-lg">{me.code}</span>} {p.name}
          </h1>
          <div className="row" style={{ marginBottom: 6, flexWrap: 'wrap' }}>
            {canEdit && <StatusChip p={p} />}
            {p.owner && <span className="chip">Eigenaar: {p.owner.name}</span>}
            {canEdit && p.reviewDate && <span className={`chip ${overdue ? 'chip-warn' : ''}`}>Herzien {overdue ? 'was gepland op' : 'vóór'} {formatDate(p.reviewDate)}</span>}
            {canEdit && p.model && <span className="chip">Plaat v{p.model.version}</span>}
            {canEdit && p.sourceChanged && <span className="chip chip-warn">Model in Modelleren is gewijzigd</span>}
          </div>
        </div>
        <div className="row">
          <button
            className="btn"
            disabled={!!exporting}
            title="Proceshandboek (Word) van dit proces en alles eronder"
            onClick={async () => {
              setError('');
              try {
                await exportHandbook({ rootId: id, reader: !canEdit, onProgress: setExporting });
              } catch (e) {
                setError((e as Error).message);
              }
              setExporting('');
            }}
          >
            {exporting || 'Handboek (Word)'}
          </button>
        {canEdit && (
          <>
            {p.model?.source && p.sourceExists && (
              <Link className="btn" href={`/projects/${p.model.source.projectId}/analyses/${p.model.source.analysisId}`}>
                Openen in Modelleren
              </Link>
            )}
            {p.model?.source && p.sourceExists && (
              <button className={`btn ${p.sourceChanged ? 'btn-primary' : ''}`} onClick={() => setTransfer(true)}>
                Nieuwe versie overnemen
              </button>
            )}
            <button className="btn" onClick={rename}>
              Hernoemen
            </button>
            <button className="btn btn-ghost btn-danger" onClick={remove}>
              Verwijderen
            </button>
          </>
        )}
        </div>
      </div>
      <WorkflowBar process={p} me={viewer} onChanged={load} />
      {error && (
        <div className="error-box" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      <div className="tabs" role="tablist">
        {tabs.map(([k, label, n]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {label}
            {n ? <span className="chip count">{n}</span> : null}
          </button>
        ))}
      </div>

      {notice && (
        <div className="info-box" style={{ marginBottom: 10 }}>
          {notice}{' '}
          <button className="link-btn" onClick={() => setNotice('')}>
            Sluiten
          </button>
        </div>
      )}
      {tab === 'plaat' &&
        (editing ? (
          <ProcessDiagramEditor
            process={p}
            relations={p.relations}
            lib={lib}
            onCancel={() => setEditing(false)}
            onSaved={async (r) => {
              setEditing(false);
              setVersions(null);
              const removed = r.removed.relations + r.removed.links;
              setNotice(
                `Plaatversie ${r.version} opgeslagen.${removed ? ` ${removed} koppeling${removed === 1 ? '' : 'en'} bij verwijderde stappen ${removed === 1 ? 'is' : 'zijn'} opgeruimd.` : ''}${r.warnings.length ? ` Let op: ${r.warnings.join(' ')}` : ''}`,
              );
              await load();
            }}
          />
        ) : p.model && flow ? (
          <>
            <div className="row plaat-toolbar">
              <label className="row small" style={{ gap: 6 }}>
                Markeer rol
                <select className="input input-sm" value={focusActor} onChange={(e) => setFocusActor(e.target.value)}>
                  <option value="">Alle rollen</option>
                  {flow.actors
                    .filter((a) => flow.steps.some((st) => st.actorId === a.id))
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                        {roleOfActor(a.id) && roleOfActor(a.id) !== a.name ? ` (${roleOfActor(a.id)})` : ''}
                      </option>
                    ))}
                </select>
              </label>
              <div className="grow" />
              <button
                className="btn btn-sm"
                onClick={() =>
                  viewerRef.current &&
                  printDiagram(
                    viewerRef.current,
                    `${me?.code ?? ''} ${p.name}`.trim(),
                    canEdit
                      ? `Plaatversie ${p.model!.version} · ${p.status === 'vastgesteld' && p.published ? `publicatie ${p.published.number} (${formatDate(p.published.at)})` : 'werkversie'}`
                      : p.published
                        ? `Gepubliceerd ${formatDate(p.published.at)}`
                        : '',
                  ).catch((e) => setError(e.message))
                }
              >
                Afdrukken / PDF
              </button>
              {canEdit && (
                <button className="btn btn-sm btn-primary" onClick={() => (setSelected(null), setEditing(true))}>
                  Plaat bewerken
                </button>
              )}
            </div>
            <div className={`plaat-layout ${step ? 'with-panel' : ''}`}>
              <ProcessViewer
                xml={p.model.bpmnXml}
                flow={flow}
                selectedStepId={selected}
                onSelect={setSelected}
                subprocessSteps={subNames}
                objectBadges={badges}
                focusActorIds={focusActor ? [focusActor] : undefined}
                onOpenSubprocess={(sid) => router.push(`/procesbeheer/p/${p.links.subprocesses[sid]}`)}
                onViewer={(v) => (viewerRef.current = v)}
                height={620}
              />
              {step ? (
                <StepPanel
                  key={step.id}
                  canEdit={canEdit}
                  process={p}
                  stepId={step.id}
                  lib={lib}
                  flat={flat.filter((n) => n.id !== id)}
                  onClose={() => setSelected(null)}
                  onLinks={patchLinks}
                  onAddRelation={(r) => addRelation({ ...r, stepId: step.id })}
                  onRemoveRelation={removeRelation}
                  onNewObject={newObject}
                  onNewSub={(name) => addChild(name, step.id)}
                  onSaveNote={(html) => patch({ stepNote: { stepId: step.id, html } })}
                  onOpen={(pid) => router.push(`/procesbeheer/p/${pid}`)}
                />
              ) : (
                <p className="muted small" style={{ marginTop: 8 }}>
                  Klik op een stap voor rollen (RACI), systemen, documenten, risico&apos;s en subprocessen. Pictogrammen op een stap tonen wat eraan gekoppeld is; het
                  teken <b>⊞</b> opent het subproces.
                </p>
              )}
            </div>
          </>
        ) : (
          <div className="empty-big">
            <strong>Nog geen procesplaat</strong>
            {canEdit ? (
              <>
                <span className="muted">
                  Teken de plaat hier zelf, of maak het model in <Link href="/">Modelleren</Link> (uit interviews en documenten) en kies in de analyse <b>Naar procesbeheer</b>.
                </span>
                <button className="btn btn-primary" style={{ marginTop: 10 }} onClick={() => setEditing(true)}>
                  Zelf een plaat tekenen
                </button>
              </>
            ) : (
              <span className="muted">Voor dit onderdeel is (nog) geen procesplaat gepubliceerd.</span>
            )}
          </div>
        ))}

      {tab === 'raci' && flow && (
        <RaciMatrix
          process={p}
          relations={p.relations}
          lib={lib}
          canEdit={canEdit}
          onSet={async (roleId, stepId, letter, existing) => {
            if (!letter) {
              if (existing) await removeRelation(existing.id);
              return;
            }
            await addRelation({ category: 'raci', objectId: roleId, stepId, characteristic: letter });
          }}
        />
      )}

      {tab === 'relaties' && (
        <div className="stack">
          {canEdit && <ProcessRelationForm lib={lib} onAdd={(r) => addRelation(r)} onNewObject={newObject} />}
          {visibleRows.length ? (
            <table className="table">
              <thead>
                <tr>
                  <th>Relatie</th>
                  <th>Kenmerk</th>
                  <th>Naam</th>
                  <th>Bij</th>
                  <th>Bron</th>
                  {canEdit && <th />}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => (
                  <tr key={r.key}>
                    <td>{r.category}</td>
                    <td>{r.characteristic && <b className={`raci-badge raci-${r.characteristic}`}>{r.characteristic}</b>}</td>
                    <td>
                      <Link href={`/procesbeheer/bibliotheek?object=${r.object!.id}`}>{r.object!.name}</Link>
                      <span className="muted small"> · {LIBRARY_LABELS[r.object!.type].one.toLowerCase()}</span>
                    </td>
                    <td className="small">{r.step}</td>
                    <td className="small muted">{r.source}</td>
                    {canEdit && (
                      <td>
                        {r.relId && (
                          <button className="btn btn-ghost btn-sm" onClick={() => removeRelation(r.relId!)} aria-label="Relatie verwijderen" title="Verwijderen">
                            ✕
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty">Nog geen relaties. Voeg ze hierboven toe voor het hele proces, of klik op een stap in de procesplaat.</div>
          )}
        </div>
      )}

      {tab === 'sub' && (
        <div className="stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h3 style={{ margin: 0 }}>Onder dit proces</h3>
            {canEdit && (
              <button
                className="btn btn-sm"
                onClick={() => {
                  const name = prompt('Naam van het subproces');
                  if (name?.trim()) addChild(name.trim());
                }}
              >
                + Subproces
              </button>
            )}
          </div>
          {children.length ? (
            <ul className="plain-list">
              {children.map((c) => (
                <li key={c.id}>
                  <Link href={`/procesbeheer/p/${c.id}`}>
                    <span className="code">{c.code}</span> {c.name}
                  </Link>{' '}
                  {canEdit && <StatusChip p={c} />}
                  {liveSubs
                    .filter(([, pid]) => pid === c.id)
                    .map(([sid]) => (
                      <span key={sid} className="muted small">
                        {' '}
                        · uitwerking van stap &quot;{stepLabel(sid)}&quot;
                      </span>
                    ))}
                </li>
              ))}
            </ul>
          ) : (
            <div className="muted">Nog geen subprocessen.</div>
          )}
          {linkedElsewhere.length > 0 && (
            <>
              <h3>Ook gekoppeld vanuit stappen</h3>
              <ul className="plain-list">
                {linkedElsewhere.map((pid) => (
                  <li key={pid}>
                    <Link href={`/procesbeheer/p/${pid}`}>{procName(pid)}</Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {tab === 'versies' &&
        (!p.model ? (
          <div className="empty">Nog geen versies: er is nog geen procesplaat overgezet.</div>
        ) : !versions ? (
          <div className="empty">Laden…</div>
        ) : (
          <>
          <section className="panel panel-pad" style={{ marginBottom: 14 }}>
            <h3 style={{ marginTop: 0 }}>Vergelijken</h3>
            <VersionCompare process={p} versions={versions} relations={p.relations} lib={lib} />
          </section>
          <table className="table">
            <thead>
              <tr>
                <th>Plaat</th>
                <th>Overgezet</th>
                <th>Door</th>
                <th>Uit</th>
                <th>Toelichting</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {versions.map((v) => (
                <tr key={v.version}>
                  <td>
                    <b>v{v.version}</b> {v.version === p.model!.version && <span className="chip chip-ok">Huidig</span>}{' '}
                    {p.published?.model?.version === v.version && <span className="chip status-vastgesteld">Gepubliceerd</span>}
                  </td>
                  <td>{formatDate(v.at)}</td>
                  <td>{v.by}</td>
                  <td className="small">{v.source ? `${v.source.projectName} · ${v.source.analysisTitle}` : '—'}</td>
                  <td className="small">{v.note ?? ''}</td>
                  <td>
                    <button className="btn btn-sm" onClick={() => setViewVersion(v)}>
                      Bekijken
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </>
        ))}

      {tab === 'geschiedenis' &&
        (!history ? (
          <div className="empty">Laden…</div>
        ) : history.length ? (
          <ol className="history">
            {history.map((h, i) => (
              <li key={i}>
                <span className="muted small">{new Date(h.at).toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                <span>
                  <b>{h.by}</b> — {h.kind === 'relatie' ? `${h.action}: ${h.name}` : h.action}
                  {h.detail && <span className="muted"> · {h.detail}</span>}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <div className="empty">Nog geen geschiedenis.</div>
        ))}

      {tab === 'gegevens' && (
        <div className="stack" style={{ maxWidth: 760 }}>
          {canEdit ? (
            <>
              <div className="grid-2">
                <label className="field">
                  Proceseigenaar
                  <select
                    className="input"
                    value={p.owner?.id ?? ''}
                    onChange={(e) => {
                      const m = members.find((x) => x.userId === e.target.value);
                      patch({ owner: m ? { id: m.userId, name: m.name } : null });
                    }}
                  >
                    <option value="">Geen</option>
                    {members.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Opnieuw bekijken vóór
                  <input className="input" type="date" value={p.reviewDate ?? ''} onChange={(e) => patch({ reviewDate: e.target.value || null })} />
                </label>
              </div>
              <div className="field">
                Beschrijving, doel en afbakening
                <RichTextEditor key={p.id + (p.updatedAt ?? '')} value={p.description} onChange={setDesc} placeholder="Waar gaat dit proces over, waar begint en eindigt het? Voeg gerust koppen, tabellen of afbeeldingen toe." minHeight={260} />
              </div>
              <div className="row">
                <button
                  className="btn btn-primary"
                  disabled={desc === null}
                  onClick={async () => {
                    await patch({ description: desc });
                    setDesc(null);
                  }}
                >
                  Beschrijving opslaan
                </button>
                {desc !== null && <span className="muted small">Niet opgeslagen wijzigingen</span>}
                {flow?.summary && desc === null && !p.description && (
                  <button className="btn btn-sm btn-ghost" onClick={() => setDesc(`<p>${flow.summary.replace(/</g, '&lt;')}</p>`)}>
                    Samenvatting uit het model overnemen
                  </button>
                )}
              </div>
            </>
          ) : (
            <RichText html={p.description} />
          )}
        </div>
      )}

      {transfer && p.model?.source && (
        <TransferDialog
          projectId={p.model.source.projectId}
          analysisId={p.model.source.analysisId}
          onClose={() => setTransfer(false)}
          onDone={() => {
            setTransfer(false);
            setVersions(null);
            load();
          }}
        />
      )}
      {viewVersion && (
        <Modal wide title={`${p.name} · plaat v${viewVersion.version}`} onClose={() => setViewVersion(null)}>
          <div className="muted small" style={{ marginBottom: 8 }}>
            Overgezet {formatDate(viewVersion.at)} door {viewVersion.by}
            {viewVersion.note ? ` · ${viewVersion.note}` : ''}
          </div>
          <ProcessViewer xml={viewVersion.bpmnXml} flow={viewVersion.flow} height={480} />
        </Modal>
      )}
    </>
  );
}

const CATEGORY_ORDER: RelationCategory[] = ['raci', 'input', 'output', 'ondersteunt', 'risico', 'maatregel', 'kpi', 'gerelateerd'];

/** Formulier: relatie toevoegen (soort → object → kenmerk), met de mogelijkheid een nieuw object te maken. */
function RelationForm({
  lib,
  onAdd,
  onNewObject,
  compact,
}: {
  lib: LibraryObject[];
  onAdd: (r: { category: RelationCategory; objectId: string; characteristic?: string }) => Promise<void>;
  onNewObject: (type: LibraryType, name: string) => Promise<LibraryObject>;
  compact?: boolean;
}) {
  const [category, setCategory] = useState<RelationCategory>('raci');
  const [objectId, setObjectId] = useState('');
  const [letter, setLetter] = useState('A');
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const def = RELATION_CATEGORIES[category as keyof typeof RELATION_CATEGORIES];
  const types = def.types as readonly LibraryType[];
  const options = lib.filter((o) => types.includes(o.type));
  const isRaci = category === 'raci';

  async function submit() {
    setBusy(true);
    try {
      let oid = objectId;
      if (oid === '__nieuw' && newName.trim()) oid = (await onNewObject(types[0], newName.trim())).id;
      if (!oid || oid === '__nieuw') return;
      await onAdd({ category, objectId: oid, characteristic: isRaci ? letter : undefined });
      setObjectId('');
      setNewName('');
    } catch {
      /* fout wordt al getoond */
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={compact ? 'stack' : 'relation-form'} style={compact ? { gap: 6 } : undefined}>
      <select className="input input-sm" value={category} onChange={(e) => (setCategory(e.target.value as RelationCategory), setObjectId(''))} aria-label="Soort relatie">
        {CATEGORY_ORDER.map((c) => (
          <option key={c} value={c}>
            {relLabel(c)}
          </option>
        ))}
      </select>
      <select className="input input-sm" value={objectId} onChange={(e) => setObjectId(e.target.value)} aria-label="Object">
        <option value="">Kies {types.length === 1 ? LIBRARY_LABELS[types[0]].one.toLowerCase() : 'een object'}…</option>
        {types.map((t) => {
          const opts = options.filter((o) => o.type === t);
          return opts.length ? (
            <optgroup key={t} label={LIBRARY_LABELS[t].many}>
              {opts.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </optgroup>
          ) : null;
        })}
        <option value="__nieuw">+ Nieuw {LIBRARY_LABELS[types[0]].one.toLowerCase()}…</option>
      </select>
      {objectId === '__nieuw' && <input className="input input-sm" placeholder={`Naam ${LIBRARY_LABELS[types[0]].one.toLowerCase()}`} value={newName} onChange={(e) => setNewName(e.target.value)} />}
      {isRaci && (
        <select className="input input-sm" value={letter} onChange={(e) => setLetter(e.target.value)} aria-label="RACI-letter" title={RACI_LABELS[letter]}>
          {(['R', 'A', 'C', 'I'] as const).map((l) => (
            <option key={l} value={l}>
              {l}: {RACI_LABELS[l].split(': ')[1]}
            </option>
          ))}
        </select>
      )}
      <button className="btn btn-sm btn-primary" disabled={busy || !objectId || (objectId === '__nieuw' && !newName.trim())} onClick={submit}>
        Toevoegen
      </button>
    </div>
  );
}

function ProcessRelationForm(props: Parameters<typeof RelationForm>[0]) {
  return (
    <div className="panel" style={{ padding: 12 }}>
      <div className="small muted" style={{ marginBottom: 6 }}>
        Relatie voor het <b>hele proces</b> toevoegen (voor één stap: klik de stap aan in de procesplaat):
      </div>
      <RelationForm {...props} />
    </div>
  );
}

/** Zijpaneel bij een geselecteerde stap: rol, relaties en subproces. */
function StepPanel({
  canEdit,
  process,
  stepId,
  lib,
  flat,
  onClose,
  onLinks,
  onAddRelation,
  onRemoveRelation,
  onNewObject,
  onNewSub,
  onOpen,
  onSaveNote,
}: {
  canEdit: boolean;
  onSaveNote: (html: string) => Promise<void>;
  process: Detail;
  stepId: string;
  lib: LibraryObject[];
  flat: ReturnType<typeof flatten>;
  onClose: () => void;
  onLinks: (links: Partial<ProcessLinks>) => Promise<void>;
  onAddRelation: (r: { category: RelationCategory; objectId: string; characteristic?: string }) => Promise<void>;
  onRemoveRelation: (id: string) => Promise<void>;
  onNewObject: (type: LibraryType, name: string) => Promise<LibraryObject>;
  onNewSub: (name: string) => Promise<unknown>;
  onOpen: (processId: string) => void;
}) {
  const flow = process.model!.flow;
  const step = flow.steps.find((s) => s.id === stepId)!;
  const actor = flow.actors.find((a) => a.id === step.actorId);
  const role = actor ? lib.find((o) => o.id === process.links.actors[actor.id]) : undefined;
  const legacy = (process.links.stepObjects[stepId] ?? []).map((id) => lib.find((o) => o.id === id)).filter((o): o is LibraryObject => !!o);
  const rels = process.relations.filter((r) => r.stepId === stepId && lib.some((o) => o.id === r.objectId));
  const sub = process.links.subprocesses[stepId];
  const subNode = sub ? flat.find((n) => n.id === sub) : undefined;
  const [subPick, setSubPick] = useState('');
  const [busy, setBusy] = useState(false);
  const note = process.stepNotes?.[stepId];
  const [editNote, setEditNote] = useState<string | null>(null);
  const wrap = (fn: () => Promise<unknown>) => async () => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="step-panel" aria-label="Stapdetails">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <div className="muted small">{step.kind === 'gateway' ? 'Beslispunt' : step.kind === 'task' ? 'Activiteit' : step.kind === 'start' ? 'Start' : 'Einde'}</div>
          <h3 style={{ margin: '2px 0 0' }}>{step.label}</h3>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Sluiten">
          ✕
        </button>
      </div>
      {step.description && <p className="small">{step.description}</p>}
      {step.question && <p className="small">Vraag: {step.question}</p>}

      {(note || canEdit) && (
        <section>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h4>Toelichting</h4>
            {canEdit && editNote === null && (
              <button className="link-btn small" onClick={() => setEditNote(note ?? '')}>
                {note ? 'Bewerken' : '+ Toevoegen'}
              </button>
            )}
          </div>
          {editNote !== null ? (
            <>
              <RichTextEditor value={note} onChange={setEditNote} minHeight={120} placeholder="Werkinstructie, aandachtspunten, uitzonderingen…" />
              <div className="row" style={{ gap: 6, marginTop: 6 }}>
                <button className="btn btn-sm btn-primary" disabled={busy} onClick={wrap(async () => (await onSaveNote(editNote), setEditNote(null)))}>
                  Opslaan
                </button>
                <button className="btn btn-sm" onClick={() => setEditNote(null)}>
                  Annuleren
                </button>
              </div>
            </>
          ) : note ? (
            <RichText html={note} />
          ) : null}
        </section>
      )}

      {actor && (
        <section>
          <h4>Uitvoerder (lane)</h4>
          <div className="small">
            <b className="raci-badge raci-R derived">R</b> {actor.name}
            {role ? (
              <>
                {' '}
                → <Link href={`/procesbeheer/bibliotheek?object=${role.id}`}>{role.name}</Link>
              </>
            ) : (
              <span className="muted"> · niet gekoppeld aan de bibliotheek</span>
            )}
          </div>
          {canEdit && (
            <select
              className="input input-sm"
              style={{ marginTop: 6 }}
              value={process.links.actors[actor.id] ?? ''}
              aria-label="Rol in de bibliotheek"
              onChange={(e) => {
                const next = { ...process.links.actors };
                if (e.target.value) next[actor.id] = e.target.value;
                else delete next[actor.id];
                onLinks({ actors: next });
              }}
            >
              <option value="">Niet gekoppeld</option>
              {lib
                .filter((o) => o.type === 'rol' || o.type === 'extern' || o.type === 'afdeling')
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({LIBRARY_LABELS[o.type].one.toLowerCase()})
                  </option>
                ))}
            </select>
          )}
        </section>
      )}

      <section>
        <h4>Relaties</h4>
        {rels.length || legacy.length ? (
          <ul className="rel-list">
            {rels.map((r) => {
              const o = lib.find((x) => x.id === r.objectId)!;
              return (
                <li key={r.id}>
                  <span className="muted small rel-cat">{relLabel(r.category)}</span>
                  {r.characteristic && <b className={`raci-badge raci-${r.characteristic}`}>{r.characteristic}</b>}
                  <Link href={`/procesbeheer/bibliotheek?object=${o.id}`}>{o.name}</Link>
                  {canEdit && (
                    <button className="link-btn rel-x" aria-label={`${o.name} ontkoppelen`} title="Verwijderen" onClick={() => onRemoveRelation(r.id)}>
                      ×
                    </button>
                  )}
                </li>
              );
            })}
            {legacy.map((o) => (
              <li key={o.id}>
                <span className="muted small rel-cat">Gebruikt</span>
                <Link href={`/procesbeheer/bibliotheek?object=${o.id}`}>{o.name}</Link>
                <span className="muted small"> · {LIBRARY_LABELS[o.type].one.toLowerCase()}</span>
                {canEdit && (
                  <button
                    className="link-btn rel-x"
                    aria-label={`${o.name} ontkoppelen`}
                    title="Ontkoppelen"
                    onClick={() => {
                      const next = { ...process.links.stepObjects };
                      const ids = legacy.filter((x) => x.id !== o.id).map((x) => x.id);
                      if (ids.length) next[stepId] = ids;
                      else delete next[stepId];
                      onLinks({ stepObjects: next });
                    }}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div className="muted small">Nog geen relaties bij deze stap.</div>
        )}
        {canEdit && (
          <div style={{ marginTop: 8 }}>
            <RelationForm lib={lib} onAdd={onAddRelation} onNewObject={onNewObject} compact />
          </div>
        )}
      </section>

      {step.kind === 'task' && (canEdit || subNode) && (
        <section>
          <h4>Subproces</h4>
          {subNode ? (
            <div className="row" style={{ gap: 6 }}>
              <span className="grow small">
                Uitgewerkt in <b>{subNode.code} {subNode.name}</b>
              </span>
              <button className="btn btn-sm btn-primary" onClick={() => onOpen(subNode.id)}>
                Openen
              </button>
              {canEdit && (
                <button
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    const next = { ...process.links.subprocesses };
                    delete next[stepId];
                    onLinks({ subprocesses: next });
                  }}
                >
                  Ontkoppelen
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="row" style={{ gap: 6 }}>
                <select className="input input-sm grow" value={subPick} onChange={(e) => setSubPick(e.target.value)} aria-label="Bestaand proces als subproces">
                  <option value="">Kies een bestaand proces…</option>
                  {flat.map((n) => (
                    <option key={n.id} value={n.id}>
                      {' '.repeat(n.depth)}
                      {n.code} {n.name}
                    </option>
                  ))}
                </select>
                <button className="btn btn-sm" disabled={!subPick || busy} onClick={wrap(() => onLinks({ subprocesses: { ...process.links.subprocesses, [stepId]: subPick } }))}>
                  Koppelen
                </button>
              </div>
              <button className="btn btn-sm" style={{ marginTop: 6 }} disabled={busy} onClick={wrap(() => onNewSub(step.label))}>
                + Nieuw subproces &quot;{step.label}&quot;
              </button>
            </>
          )}
        </section>
      )}
    </aside>
  );
}
