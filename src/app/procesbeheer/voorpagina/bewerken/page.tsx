'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '@/components/Modal';
import { PortalView, type PortalSelection } from '@/components/PortalView';
import { newJobId, TaskProgress } from '@/components/TaskProgress';
import { api } from '@/lib/api';
import { Icon, ICON_NAMES, ICONS } from '@/lib/icons';
import { BLOCK_LABELS, newBlock, pageFromTree, uid } from '@/lib/portalDefaults';
import { buildTree, flatten, type TreeNode } from '@/lib/processTree';
import type { Portal, PortalBlock, PortalBlockType, PortalLink, PortalPage, PortalTheme, PortalTile, ProcessSummary } from '@/lib/types';
import { DEFAULT_THEME, LIBRARY_LABELS, LIBRARY_TYPES } from '@/lib/types';

type Data = { portal: Portal; orgName: string; canEdit: boolean };

export default function BuilderPage() {
  return (
    <Suspense fallback={<div className="empty">Laden…</div>}>
      <Builder />
    </Suspense>
  );
}

function Builder() {
  const router = useRouter();
  const params = useSearchParams();
  const [portal, setPortal] = useState<Portal | null>(null);
  const [saved, setSaved] = useState('');
  const [orgName, setOrgName] = useState('');
  const [processes, setProcesses] = useState<ProcessSummary[]>([]);
  const [pageId, setPageId] = useState<string | null>(null);
  const [sel, setSel] = useState<PortalSelection | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [modal, setModal] = useState<null | 'start' | 'ai' | 'stijl'>(null);
  const [me, setMe] = useState('');

  useEffect(() => {
    Promise.all([api<Data>('/api/procesbeheer/portal'), api<ProcessSummary[]>('/api/procesbeheer/processes'), api<{ user: { name: string } }>('/api/auth/me')])
      .then(([d, p, m]) => {
        if (!d.canEdit) return router.replace('/procesbeheer/voorpagina');
        setPortal(d.portal);
        setSaved(JSON.stringify(d.portal));
        setOrgName(d.orgName);
        setProcesses(p);
        setMe(m.user.name);
        const want = params.get('page');
        const first = d.portal.pages.find((x) => x.id === want) ?? d.portal.pages.find((x) => x.isHome) ?? d.portal.pages[0];
        setPageId(first?.id ?? null);
        if (!d.portal.pages.length || params.get('start')) setModal('start');
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dirty = !!portal && JSON.stringify(portal) !== saved;
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const tree = useMemo(() => buildTree(processes), [processes]);
  const flat = useMemo(() => flatten(tree), [tree]);

  if (error && !portal) return <div className="error-box">{error}</div>;
  if (!portal) return <div className="empty">Laden…</div>;

  const page = portal.pages.find((p) => p.id === pageId);
  const setPage = (fn: (p: PortalPage) => PortalPage) => setPortal((cur) => (cur ? { ...cur, pages: cur.pages.map((p) => (p.id === pageId ? fn(p) : p)) } : cur));
  const setBlocks = (fn: (b: PortalBlock[]) => PortalBlock[]) => setPage((p) => ({ ...p, blocks: fn(p.blocks) }));
  const updateBlock = (id: string, patch: Partial<PortalBlock>) => setBlocks((bs) => bs.map((b) => (b.id === id ? ({ ...b, ...patch } as PortalBlock) : b)));
  const addPage = (p: PortalPage) => {
    setPortal((cur) => (cur ? { ...cur, pages: [...cur.pages, { ...p, isHome: !cur.pages.length || p.isHome }].map((x) => (p.isHome ? { ...x, isHome: x.id === p.id } : x)) } : cur));
    setPageId(p.id);
    setSel(null);
  };

  async function save() {
    setSaving(true);
    setError('');
    try {
      const next = await api<Portal>('/api/procesbeheer/portal', { method: 'PUT', json: portal });
      setPortal(next);
      setSaved(JSON.stringify(next));
    } catch (e) {
      setError((e as Error).message);
    }
    setSaving(false);
  }

  const block = page && sel ? page.blocks.find((b) => b.id === sel.blockId) : undefined;
  const blockIndex = block && page ? page.blocks.indexOf(block) : -1;

  return (
    <>
      <div className="breadcrumb">
        <Link href="/procesbeheer/voorpagina">← Voorpagina</Link>
      </div>
      <div className="page-head" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Voorpagina bewerken</h1>
        <div className="row">
          {dirty && <span className="chip chip-warn">Niet opgeslagen</span>}
          <button className="btn" onClick={() => setModal('stijl')}>
            Huisstijl
          </button>
          <button className="btn" onClick={() => setModal('ai')} disabled={!page && !processes.length}>
            ✦ Ontwerp met AI
          </button>
          <button
            className="btn"
            disabled={!page}
            onClick={() => {
              if (dirty && !confirm('Er zijn niet-opgeslagen wijzigingen. Toch bekijken? (Die wijzigingen zie je dan nog niet.)')) return;
              router.push(page?.isHome ? '/procesbeheer/voorpagina' : `/procesbeheer/voorpagina/${page?.id}`);
            }}
          >
            Bekijken
          </button>
          <button className="btn btn-primary" disabled={!dirty || saving} onClick={save}>
            {saving ? 'Opslaan…' : 'Opslaan'}
          </button>
        </div>
      </div>
      {error && (
        <div className="error-box" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      <div className="builder-bar">
        <select className="input" style={{ width: 220 }} value={pageId ?? ''} onChange={(e) => (setPageId(e.target.value), setSel(null))} aria-label="Pagina">
          {portal.pages.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
              {p.isHome ? ' (startpagina)' : ''}
            </option>
          ))}
        </select>
        <button className="btn btn-sm" onClick={() => setModal('start')}>
          + Pagina
        </button>
        {page && (
          <>
            <input className="input" style={{ width: 220 }} value={page.title} onChange={(e) => setPage((p) => ({ ...p, title: e.target.value }))} aria-label="Paginanaam" />
            <label className="row small" style={{ gap: 6 }}>
              <input
                type="checkbox"
                checked={!!page.isHome}
                onChange={(e) => e.target.checked && setPortal({ ...portal, pages: portal.pages.map((p) => ({ ...p, isHome: p.id === page.id })) })}
              />
              Startpagina
            </label>
            <select className="input input-sm" value={page.menuPosition ?? 'links'} onChange={(e) => setPage((p) => ({ ...p, menuPosition: e.target.value as 'links' | 'boven' }))} aria-label="Plek van het menu">
              <option value="links">Menu links naast de inhoud</option>
              <option value="boven">Menu als balk in de inhoud</option>
            </select>
            <button
              className="btn btn-sm btn-ghost btn-danger"
              onClick={() => {
                if (!confirm(`Pagina "${page.title}" verwijderen?`)) return;
                const rest = portal.pages.filter((p) => p.id !== page.id);
                if (rest.length && !rest.some((p) => p.isHome)) rest[0] = { ...rest[0], isHome: true };
                setPortal({ ...portal, pages: rest });
                setPageId(rest[0]?.id ?? null);
                setSel(null);
              }}
            >
              Pagina verwijderen
            </button>
          </>
        )}
      </div>

      {page ? (
        <div className="builder">
          <div>
            <PortalView page={page} theme={portal.theme} processes={processes} editable selected={sel} onSelect={setSel} />
            <div className="add-block">
              <span className="muted small">Blok toevoegen:</span>
              {(Object.keys(BLOCK_LABELS) as PortalBlockType[]).map((t) => (
                <button
                  key={t}
                  className="btn btn-sm"
                  title={BLOCK_LABELS[t].hint}
                  onClick={() => {
                    const b = newBlock(t);
                    setBlocks((bs) => [...bs, b]);
                    setSel({ blockId: b.id });
                  }}
                >
                  + {BLOCK_LABELS[t].label}
                </button>
              ))}
            </div>
          </div>
          <aside className="inspector" aria-label="Instellingen">
            {!block ? (
              <Outline page={page} onSelect={setSel} onMove={(i, d) => setBlocks((bs) => move(bs, i, d))} />
            ) : (
              <BlockInspector
                key={block.id + (sel?.tileId ?? '')}
                block={block}
                tileId={sel?.tileId}
                index={blockIndex}
                count={page.blocks.length}
                flat={flat}
                pages={portal.pages}
                onChange={(patch) => updateBlock(block.id, patch)}
                onSelectTile={(tileId) => setSel({ blockId: block.id, tileId })}
                onBack={() => setSel(sel?.tileId ? { blockId: block.id } : null)}
                onMove={(d) => setBlocks((bs) => move(bs, blockIndex, d))}
                onDuplicate={() => {
                  const copy = JSON.parse(JSON.stringify(block)) as PortalBlock;
                  copy.id = uid();
                  if ('tiles' in copy) copy.tiles = copy.tiles.map((t) => ({ ...t, id: uid('t') }));
                  if (copy.type === 'menu') copy.items = copy.items.map((m) => ({ ...m, id: uid('m') }));
                  setBlocks((bs) => [...bs.slice(0, blockIndex + 1), copy, ...bs.slice(blockIndex + 1)]);
                  setSel({ blockId: copy.id });
                }}
                onDelete={() => {
                  setBlocks((bs) => bs.filter((b) => b.id !== block.id));
                  setSel(null);
                }}
              />
            )}
          </aside>
        </div>
      ) : (
        <div className="empty-big">
          <strong>Nog geen pagina</strong>
          <button className="btn btn-primary" onClick={() => setModal('start')}>
            Pagina maken
          </button>
        </div>
      )}

      {modal === 'start' && (
        <StartModal
          hasProcesses={processes.length > 0}
          onClose={() => setModal(null)}
          onTree={() => {
            addPage({ ...pageFromTree(tree, orgName, me), isHome: !portal.pages.length, title: portal.pages.length ? 'Nieuwe pagina' : 'Voorpagina' });
            setModal(null);
          }}
          onEmpty={() => {
            addPage({ id: uid('p'), title: portal.pages.length ? 'Nieuwe pagina' : 'Voorpagina', isHome: !portal.pages.length, menuPosition: 'links', blocks: [newBlock('kop')], updatedAt: '', updatedBy: me });
            setModal(null);
          }}
          onAi={() => {
            addPage({ id: uid('p'), title: portal.pages.length ? 'Nieuwe pagina' : 'Voorpagina', isHome: !portal.pages.length, menuPosition: 'links', blocks: [], updatedAt: '', updatedBy: me });
            setModal('ai');
          }}
        />
      )}
      {modal === 'ai' && page && (
        <AiModal
          page={page}
          pageIds={portal.pages.map((p) => p.id)}
          onClose={() => setModal(null)}
          onResult={(p) => {
            setPage((cur) => ({ ...cur, title: cur.blocks.length ? cur.title : p.title || cur.title, menuPosition: p.menuPosition, blocks: p.blocks }));
            setSel(null);
            setModal(null);
          }}
        />
      )}
      {modal === 'stijl' && <ThemeModal theme={portal.theme} onChange={(theme) => setPortal({ ...portal, theme })} onClose={() => setModal(null)} />}
    </>
  );
}

function move<T>(list: T[], i: number, d: -1 | 1): T[] {
  const j = i + d;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Overzicht van de blokken op de pagina (als niets geselecteerd is). */
function Outline({ page, onSelect, onMove }: { page: PortalPage; onSelect: (s: PortalSelection) => void; onMove: (i: number, d: -1 | 1) => void }) {
  return (
    <>
      <h3>Blokken op deze pagina</h3>
      <p className="muted small" style={{ margin: 0 }}>
        Klik op een blok of tegel in de pagina om het te bewerken. Een tegel kun je koppelen aan een proces, een andere pagina of de bibliotheek.
      </p>
      {page.blocks.map((b, i) => (
        <div key={b.id} className="list-row">
          <button className="link-btn grow" onClick={() => onSelect({ blockId: b.id })}>
            <b>{BLOCK_LABELS[b.type].label}</b>
            <span className="muted small"> · {('title' in b && b.title) || BLOCK_LABELS[b.type].hint}</span>
          </button>
          <button className="btn btn-ghost btn-sm" disabled={i === 0} onClick={() => onMove(i, -1)} aria-label="Omhoog">
            ↑
          </button>
          <button className="btn btn-ghost btn-sm" disabled={i === page.blocks.length - 1} onClick={() => onMove(i, 1)} aria-label="Omlaag">
            ↓
          </button>
        </div>
      ))}
      {!page.blocks.length && <div className="muted small">Nog geen blokken. Voeg er een toe onder de pagina, of laat de AI een opzet maken.</div>}
    </>
  );
}

function BlockInspector({
  block,
  tileId,
  index,
  count,
  flat,
  pages,
  onChange,
  onSelectTile,
  onBack,
  onMove,
  onDuplicate,
  onDelete,
}: {
  block: PortalBlock;
  tileId?: string;
  index: number;
  count: number;
  flat: TreeNode[];
  pages: PortalPage[];
  onChange: (patch: Partial<PortalBlock>) => void;
  onSelectTile: (id: string) => void;
  onBack: () => void;
  onMove: (d: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const tiles: PortalTile[] | undefined = 'tiles' in block ? block.tiles : undefined;
  const items = block.type === 'menu' ? block.items : undefined;

  // ----- Tegel of menu-item bewerken -----
  if (tileId && tiles) {
    const t = tiles.find((x) => x.id === tileId);
    if (!t) return null;
    const set = (patch: Partial<PortalTile>) => onChange({ tiles: tiles.map((x) => (x.id === tileId ? { ...x, ...patch } : x)) } as Partial<PortalBlock>);
    return (
      <>
        <button className="link-btn small" onClick={onBack}>
          ← {BLOCK_LABELS[block.type].label}
        </button>
        <h3>Tegel</h3>
        <label className="field">
          Titel
          <input className="input" value={t.title} onChange={(e) => set({ title: e.target.value })} />
        </label>
        <label className="field">
          Korte omschrijving
          <input className="input" value={t.subtitle ?? ''} onChange={(e) => set({ subtitle: e.target.value || undefined })} />
        </label>
        <h4>Leidt naar</h4>
        <LinkPicker
          link={t.link}
          flat={flat}
          pages={pages}
          onChange={(link) => {
            const proc = link?.kind === 'proces' ? flat.find((n) => n.id === link.id) : undefined;
            set({ link, ...(proc && (!t.title || t.title === 'Nieuwe tegel' || t.title.startsWith('Stap ')) ? { title: proc.name } : {}) });
          }}
        />
        <h4>Opsomming</h4>
        <select
          className="input"
          value={t.bullets === 'auto' ? 'auto' : Array.isArray(t.bullets) ? 'eigen' : 'geen'}
          onChange={(e) => set({ bullets: e.target.value === 'auto' ? 'auto' : e.target.value === 'eigen' ? (Array.isArray(t.bullets) ? t.bullets : ['']) : undefined })}
        >
          <option value="geen">Geen</option>
          <option value="auto" disabled={t.link?.kind !== 'proces'}>
            Subprocessen van het gekoppelde proces (blijft actueel)
          </option>
          <option value="eigen">Eigen lijst</option>
        </select>
        {Array.isArray(t.bullets) && (
          <label className="field">
            Eén punt per regel
            <textarea className="input" rows={4} value={t.bullets.join('\n')} onChange={(e) => set({ bullets: e.target.value.split('\n') })} />
          </label>
        )}
        <h4>Pictogram</h4>
        <IconPicker value={t.icon} onChange={(icon) => set({ icon })} />
        <div className="row" style={{ gap: 6, marginTop: 4 }}>
          <button className="btn btn-sm" disabled={tiles.indexOf(t) === 0} onClick={() => onChange({ tiles: move(tiles, tiles.indexOf(t), -1) } as Partial<PortalBlock>)}>
            ← Naar voren
          </button>
          <button className="btn btn-sm" disabled={tiles.indexOf(t) === tiles.length - 1} onClick={() => onChange({ tiles: move(tiles, tiles.indexOf(t), 1) } as Partial<PortalBlock>)}>
            Naar achteren →
          </button>
          <button
            className="btn btn-sm btn-ghost btn-danger"
            onClick={() => {
              onChange({ tiles: tiles.filter((x) => x.id !== tileId) } as Partial<PortalBlock>);
              onBack();
            }}
          >
            Verwijderen
          </button>
        </div>
      </>
    );
  }
  if (tileId && items) {
    const m = items.find((x) => x.id === tileId);
    if (!m) return null;
    const set = (patch: Partial<(typeof items)[number]>) => onChange({ items: items.map((x) => (x.id === tileId ? { ...x, ...patch } : x)) } as Partial<PortalBlock>);
    return (
      <>
        <button className="link-btn small" onClick={onBack}>
          ← Menu
        </button>
        <h3>Menu-item</h3>
        <label className="field">
          Tekst
          <input className="input" value={m.label} onChange={(e) => set({ label: e.target.value })} />
        </label>
        <h4>Leidt naar</h4>
        <LinkPicker link={m.link} flat={flat} pages={pages} onChange={(link) => set({ link })} />
        <h4>Pictogram</h4>
        <IconPicker value={m.icon} onChange={(icon) => set({ icon })} />
        <div className="row" style={{ gap: 6 }}>
          <button className="btn btn-sm" disabled={items.indexOf(m) === 0} onClick={() => onChange({ items: move(items, items.indexOf(m), -1) } as Partial<PortalBlock>)}>
            ↑ Omhoog
          </button>
          <button className="btn btn-sm" disabled={items.indexOf(m) === items.length - 1} onClick={() => onChange({ items: move(items, items.indexOf(m), 1) } as Partial<PortalBlock>)}>
            ↓ Omlaag
          </button>
          <button
            className="btn btn-sm btn-ghost btn-danger"
            onClick={() => {
              onChange({ items: items.filter((x) => x.id !== tileId) } as Partial<PortalBlock>);
              onBack();
            }}
          >
            Verwijderen
          </button>
        </div>
      </>
    );
  }

  // ----- Blok -----
  return (
    <>
      <button className="link-btn small" onClick={onBack}>
        ← Alle blokken
      </button>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3>{BLOCK_LABELS[block.type].label}</h3>
        <div className="row" style={{ gap: 2 }}>
          <button className="btn btn-ghost btn-sm" disabled={index === 0} onClick={() => onMove(-1)} aria-label="Blok omhoog" title="Omhoog">
            ↑
          </button>
          <button className="btn btn-ghost btn-sm" disabled={index === count - 1} onClick={() => onMove(1)} aria-label="Blok omlaag" title="Omlaag">
            ↓
          </button>
          <button className="btn btn-ghost btn-sm" onClick={onDuplicate} title="Dupliceren">
            ⧉
          </button>
          <button className="btn btn-ghost btn-sm btn-danger" onClick={onDelete} title="Verwijderen" aria-label="Blok verwijderen">
            ✕
          </button>
        </div>
      </div>
      {block.type !== 'menu' && (
        <label className="field">
          Titel
          <input className="input" value={block.title ?? ''} onChange={(e) => onChange({ title: e.target.value } as Partial<PortalBlock>)} />
        </label>
      )}
      {block.type === 'menu' && (
        <label className="field">
          Kopje
          <input className="input" value={block.title ?? ''} onChange={(e) => onChange({ title: e.target.value || undefined } as Partial<PortalBlock>)} />
        </label>
      )}
      {(block.type === 'kop' || block.type === 'tegels' || block.type === 'keten') && (
        <label className="field">
          {block.type === 'kop' ? 'Introductie' : 'Ondertitel'}
          <textarea className="input" rows={2} value={block.subtitle ?? ''} onChange={(e) => onChange({ subtitle: e.target.value || undefined } as Partial<PortalBlock>)} />
        </label>
      )}
      {block.type === 'kop' && (
        <>
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={block.showLogo !== false} onChange={(e) => onChange({ showLogo: e.target.checked } as Partial<PortalBlock>)} />
            Logo tonen (instellen via Huisstijl)
          </label>
          <label className="field">
            Uitlijning
            <select className="input" value={block.align ?? 'links'} onChange={(e) => onChange({ align: e.target.value } as Partial<PortalBlock>)}>
              <option value="links">Links</option>
              <option value="midden">Gecentreerd</option>
            </select>
          </label>
        </>
      )}
      {block.type === 'tegels' && (
        <div className="grid-2">
          <label className="field">
            Stijl
            <select className="input" value={block.variant ?? 'kaart'} onChange={(e) => onChange({ variant: e.target.value } as Partial<PortalBlock>)}>
              <option value="kaart">Kaarten</option>
              <option value="pictogram">Groot pictogram</option>
              <option value="compact">Compact</option>
            </select>
          </label>
          <label className="field">
            Kleur
            <select className="input" value={block.tone ?? 'licht'} onChange={(e) => onChange({ tone: e.target.value } as Partial<PortalBlock>)}>
              <option value="licht">Licht</option>
              <option value="kleur">Hoofdkleur</option>
            </select>
          </label>
        </div>
      )}
      {block.type === 'tekst' && (
        <label className="field">
          Tekst (lege regel = nieuwe alinea)
          <textarea className="input" rows={8} value={block.text} onChange={(e) => onChange({ text: e.target.value } as Partial<PortalBlock>)} />
        </label>
      )}
      {tiles && (
        <>
          <h4>Tegels</h4>
          {tiles.map((t) => (
            <div key={t.id} className="list-row">
              <Icon name={t.icon} size={18} />
              <button className="link-btn grow" onClick={() => onSelectTile(t.id)}>
                {t.title}
                {!t.link && <span className="muted small"> · nog niet gekoppeld</span>}
              </button>
            </div>
          ))}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              className="btn btn-sm"
              onClick={() => {
                const t: PortalTile = { id: uid('t'), title: 'Nieuwe tegel', icon: 'pijlen' };
                onChange({ tiles: [...tiles, t] } as Partial<PortalBlock>);
                onSelectTile(t.id);
              }}
            >
              + Tegel
            </button>
            <AddFromTree
              flat={flat}
              existing={tiles.map((t) => (t.link?.kind === 'proces' ? t.link.id : '')).filter(Boolean)}
              onAdd={(nodes) =>
                onChange({
                  tiles: [
                    ...tiles,
                    ...nodes.map((n) => ({ id: uid('t'), title: n.name, icon: 'pijlen', link: { kind: 'proces', id: n.id } as PortalLink, bullets: block.type === 'keten' ? ('auto' as const) : undefined })),
                  ],
                } as Partial<PortalBlock>)
              }
            />
          </div>
        </>
      )}
      {items && (
        <>
          <h4>Items</h4>
          {items.map((m) => (
            <div key={m.id} className="list-row">
              <Icon name={m.icon} size={18} />
              <button className="link-btn grow" onClick={() => onSelectTile(m.id)}>
                {m.label}
              </button>
            </div>
          ))}
          <button
            className="btn btn-sm"
            onClick={() => {
              const m = { id: uid('m'), label: 'Nieuw item', icon: 'pijlen' };
              onChange({ items: [...items, m] } as Partial<PortalBlock>);
              onSelectTile(m.id);
            }}
          >
            + Item
          </button>
        </>
      )}
    </>
  );
}

/** Meerdere processen tegelijk als tegels toevoegen. */
function AddFromTree({ flat, existing, onAdd }: { flat: TreeNode[]; existing: string[]; onAdd: (nodes: TreeNode[]) => void }) {
  const [v, setV] = useState('');
  return (
    <select
      className="input input-sm"
      style={{ maxWidth: 220 }}
      value={v}
      aria-label="Processen als tegels toevoegen"
      onChange={(e) => {
        const val = e.target.value;
        setV('');
        if (val.startsWith('kids:')) {
          const parent = flat.find((n) => n.id === val.slice(5));
          if (parent) onAdd(parent.children.filter((c) => !existing.includes(c.id)));
        } else {
          const n = flat.find((x) => x.id === val);
          if (n) onAdd([n]);
        }
      }}
    >
      <option value="">+ Uit proceshuis…</option>
      <optgroup label="Alle processen onder…">
        {flat
          .filter((n) => n.children.length)
          .map((n) => (
            <option key={'k' + n.id} value={`kids:${n.id}`}>
              {n.code} {n.name} ({n.children.length})
            </option>
          ))}
      </optgroup>
      <optgroup label="Eén proces">
        {flat.map((n) => (
          <option key={n.id} value={n.id} disabled={existing.includes(n.id)}>
            {' '.repeat(n.depth)}
            {n.code} {n.name}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

function LinkPicker({ link, flat, pages, onChange }: { link?: PortalLink; flat: TreeNode[]; pages: PortalPage[]; onChange: (l: PortalLink | undefined) => void }) {
  const kind = link?.kind ?? '';
  return (
    <div className="stack" style={{ gap: 6 }}>
      <select
        className="input"
        value={kind}
        aria-label="Soort koppeling"
        onChange={(e) => {
          const k = e.target.value;
          if (!k) onChange(undefined);
          else if (k === 'proces') onChange(flat[0] ? { kind: 'proces', id: flat[0].id } : undefined);
          else if (k === 'pagina') onChange(pages[0] ? { kind: 'pagina', id: pages[0].id } : undefined);
          else if (k === 'bibliotheek') onChange({ kind: 'bibliotheek', type: 'rol' });
          else onChange({ kind: 'url', url: 'https://' });
        }}
      >
        <option value="">Nergens (alleen tekst)</option>
        <option value="proces">Een proces</option>
        <option value="pagina">Een andere voorpagina</option>
        <option value="bibliotheek">Een deel van de bibliotheek</option>
        <option value="url">Een website</option>
      </select>
      {link?.kind === 'proces' && (
        <select className="input" value={link.id} onChange={(e) => onChange({ kind: 'proces', id: e.target.value })} aria-label="Proces">
          {flat.map((n) => (
            <option key={n.id} value={n.id}>
              {' '.repeat(n.depth)}
              {n.code} {n.name}
            </option>
          ))}
        </select>
      )}
      {link?.kind === 'pagina' && (
        <select className="input" value={link.id} onChange={(e) => onChange({ kind: 'pagina', id: e.target.value })} aria-label="Pagina">
          {pages.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      )}
      {link?.kind === 'bibliotheek' && (
        <select className="input" value={link.type} onChange={(e) => onChange({ kind: 'bibliotheek', type: e.target.value as never })} aria-label="Deel van de bibliotheek">
          {LIBRARY_TYPES.map((t) => (
            <option key={t} value={t}>
              {LIBRARY_LABELS[t].many}
            </option>
          ))}
        </select>
      )}
      {link?.kind === 'url' && <input className="input" value={link.url} onChange={(e) => onChange({ kind: 'url', url: e.target.value })} placeholder="https://…" aria-label="Webadres" />}
    </div>
  );
}

function IconPicker({ value, onChange }: { value?: string; onChange: (v: string | undefined) => void }) {
  return (
    <div className="icon-grid">
      <button className={!value ? 'on' : ''} onClick={() => onChange(undefined)} title="Geen pictogram" aria-label="Geen pictogram">
        –
      </button>
      {ICON_NAMES.map((n) => (
        <button key={n} className={value === n ? 'on' : ''} onClick={() => onChange(n)} title={ICONS[n].label} aria-label={ICONS[n].label}>
          <Icon name={n} size={20} />
        </button>
      ))}
    </div>
  );
}

function StartModal({ hasProcesses, onClose, onTree, onEmpty, onAi }: { hasProcesses: boolean; onClose: () => void; onTree: () => void; onEmpty: () => void; onAi: () => void }) {
  return (
    <Modal title="Nieuwe pagina" onClose={onClose}>
      <div className="stack">
        <button className="choice" onClick={onAi} disabled={!hasProcesses}>
          <b>✦ Laat de AI een opzet maken</b>
          <span className="muted small">Beschrijf in een paar zinnen wat je wilt; de AI kiest indeling, tegels, pictogrammen en koppelt alles aan het proceshuis.</span>
        </button>
        <button className="choice" onClick={onTree} disabled={!hasProcesses}>
          <b>Vanuit het proceshuis</b>
          <span className="muted small">Direct een complete pagina: besturende, primaire (als waardeketen) en ondersteunende processen, plus een menu.</span>
        </button>
        <button className="choice" onClick={onEmpty}>
          <b>Leeg beginnen</b>
          <span className="muted small">Alleen een kop; je bouwt zelf de blokken op.</span>
        </button>
        {!hasProcesses && <div className="muted small">Het proceshuis is nog leeg, dus de eerste twee opties zijn pas beschikbaar als er processen zijn.</div>}
      </div>
    </Modal>
  );
}

const AI_EXAMPLES = [
  'Maak een rustige, overzichtelijke voorpagina met de waardeketen centraal.',
  'Voeg per kernproces een korte omschrijving toe van wat het oplevert voor de klant.',
  'Zet de ondersteunende processen compacter en voeg een menu toe naar rollen, systemen en documenten.',
  'Maak een aparte pagina-indeling voor nieuwe medewerkers: eerst uitleg, dan de belangrijkste processen.',
];

function AiModal({ page, pageIds, onClose, onResult }: { page: PortalPage; pageIds: string[]; onClose: () => void; onResult: (p: PortalPage) => void }) {
  const canAdjust = page.blocks.length > 0;
  const [mode, setMode] = useState<'nieuw' | 'aanpassen'>(canAdjust ? 'aanpassen' : 'nieuw');
  const [text, setText] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const busy = !!jobId;
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);

  async function run() {
    const job = newJobId();
    setJobId(job);
    setError('');
    try {
      const res = await api<{ page: PortalPage }>('/api/procesbeheer/portal/ai', { method: 'POST', json: { jobId: job, mode, instruction: text, page, pageIds } });
      onResult(res.page);
    } catch (e) {
      setError((e as Error).message);
      setJobId(null);
    }
  }

  return (
    <Modal
      wide
      title="✦ Ontwerp met AI"
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            Annuleren
          </button>
          <button className="btn btn-primary" onClick={run} disabled={busy || (mode === 'aanpassen' && !text.trim())}>
            {busy ? 'Bezig…' : mode === 'aanpassen' ? 'Aanpassen' : 'Ontwerpen'}
          </button>
        </>
      }
    >
      <div className="stack">
        {canAdjust && (
          <div className="segmented">
            <button className={mode === 'aanpassen' ? 'on' : ''} onClick={() => setMode('aanpassen')} disabled={busy}>
              Deze pagina aanpassen
            </button>
            <button className={mode === 'nieuw' ? 'on' : ''} onClick={() => setMode('nieuw')} disabled={busy}>
              Opnieuw ontwerpen
            </button>
          </div>
        )}
        <label className="field">
          {mode === 'aanpassen' ? 'Wat moet er veranderen?' : 'Wat voor pagina wil je? (mag leeg: dan maakt de AI een sterke standaard)'}
          <textarea ref={ref} className="input" rows={4} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} />
        </label>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {AI_EXAMPLES.map((ex) => (
            <button key={ex} className="chip chip-toggle" onClick={() => setText(ex)} disabled={busy}>
              {ex}
            </button>
          ))}
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          De AI gebruikt alleen processen uit het proceshuis en kiest uit de vaste pictogrammen. Kleuren en logo stel je zelf in via Huisstijl. Het resultaat wordt pas bewaard als jij op Opslaan
          klikt.
        </p>
        {busy && <TaskProgress title="Voorpagina ontwerpen" serverSteps={[{ key: 'read', label: 'Proceshuis lezen' }, { key: 'generate', label: 'Voorpagina ontwerpen' }, { key: 'save', label: 'Controleren' }]} jobId={jobId} note="Dit duurt meestal 20 tot 60 seconden." />}
        {error && <div className="error-box">{error}</div>}
      </div>
    </Modal>
  );
}

const PRESETS = ['#293373', '#c00000', '#0b6e4f', '#1f5a8a', '#6b2c91', '#e36414', '#222222', '#00838f'];

function ThemeModal({ theme, onChange, onClose }: { theme: PortalTheme; onChange: (t: PortalTheme) => void; onClose: () => void }) {
  const [error, setError] = useState('');
  const set = (patch: Partial<PortalTheme>) => onChange({ ...theme, ...patch });
  return (
    <Modal title="Huisstijl van de voorpagina" onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>Klaar</button>}>
      <div className="stack">
        <p className="muted small" style={{ margin: 0 }}>
          Geldt voor alle voorpagina&apos;s van deze omgeving. De rest van de app blijft in de VertX-stijl. Vergeet niet op te slaan.
        </p>
        <h4 style={{ margin: 0 }}>Logo</h4>
        <div className="row" style={{ gap: 10 }}>
          {theme.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={theme.logo} alt="Logo" style={{ maxHeight: 56, maxWidth: 160, border: '1px solid var(--line)', borderRadius: 8, padding: 6, background: '#fff' }} />
          ) : (
            <span className="muted small">Nog geen logo</span>
          )}
          <label className="btn btn-sm">
            {theme.logo ? 'Ander logo' : 'Logo kiezen'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/svg+xml,image/webp"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                if (f.size > 300 * 1024) return setError('Het logo is te groot (max. 300 kB). Verklein het of gebruik een SVG of PNG.');
                const r = new FileReader();
                r.onload = () => (setError(''), set({ logo: String(r.result) }));
                r.readAsDataURL(f);
              }}
            />
          </label>
          {theme.logo && (
            <button className="btn btn-sm btn-ghost" onClick={() => set({ logo: undefined })}>
              Verwijderen
            </button>
          )}
        </div>
        {error && <div className="error-box small">{error}</div>}
        <div className="grid-2">
          <div className="field">
            Hoofdkleur
            <div className="color-row">
              <input type="color" value={theme.primary} onChange={(e) => set({ primary: e.target.value })} aria-label="Hoofdkleur" />
              <input className="input input-sm" style={{ width: 100 }} value={theme.primary} onChange={(e) => /^#[0-9a-f]{0,6}$/i.test(e.target.value) && set({ primary: e.target.value })} />
            </div>
            <div className="swatches">
              {PRESETS.map((c) => (
                <button key={c} style={{ background: c }} onClick={() => set({ primary: c })} aria-label={`Hoofdkleur ${c}`} />
              ))}
            </div>
          </div>
          <div className="field">
            Accentkleur
            <div className="color-row">
              <input type="color" value={theme.accent} onChange={(e) => set({ accent: e.target.value })} aria-label="Accentkleur" />
              <input className="input input-sm" style={{ width: 100 }} value={theme.accent} onChange={(e) => /^#[0-9a-f]{0,6}$/i.test(e.target.value) && set({ accent: e.target.value })} />
            </div>
          </div>
        </div>
        <div className="grid-2">
          <label className="field">
            Achtergrond
            <select className="input" value={theme.surface} onChange={(e) => set({ surface: e.target.value as PortalTheme['surface'] })}>
              <option value="wit">Wit</option>
              <option value="licht">Lichtgrijs</option>
              <option value="getint">Getint in de hoofdkleur</option>
            </select>
          </label>
          <label className="field">
            Hoeken
            <select className="input" value={theme.corners} onChange={(e) => set({ corners: e.target.value as PortalTheme['corners'] })}>
              <option value="rond">Afgerond</option>
              <option value="strak">Strak</option>
            </select>
          </label>
          <label className="field">
            Lettertype
            <select className="input" value={theme.font} onChange={(e) => set({ font: e.target.value as PortalTheme['font'] })}>
              <option value="modern">Modern</option>
              <option value="zakelijk">Zakelijk</option>
              <option value="klassiek">Klassiek</option>
            </select>
          </label>
        </div>
        <button className="link-btn small" onClick={() => onChange({ ...DEFAULT_THEME, logo: theme.logo })}>
          Terug naar standaardkleuren
        </button>
      </div>
    </Modal>
  );
}
