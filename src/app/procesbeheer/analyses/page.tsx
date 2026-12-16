'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { formatCount, objectImpact, objectMatrix, ordered, processImpact, qualityIssues, riskOverview, roleMatrix, type FullProcess } from '@/lib/analysis';
import { exportHandbook, exportSheets } from '@/lib/handbookExport';
import type { LibraryObject, LibraryType, Relation } from '@/lib/types';
import { LIBRARY_LABELS, LIBRARY_TYPES } from '@/lib/types';
import { useMe } from '@/lib/useMe';

type Data = { orgName: string; processes: FullProcess[]; library: LibraryObject[]; objectRelations: Relation[] };
type Tab = 'kwaliteit' | 'rollen' | 'objecten' | 'risicos' | 'impact' | 'handboek';

export default function AnalysesPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('kwaliteit');
  const me = useMe();
  useEffect(() => {
    api<Data>('/api/procesbeheer/export?voor=analyse').then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="error-box">{error}</div>;
  if (!data) return <div className="empty">Laden…</div>;
  const reader = me?.role === 'lezer';

  const tabs: [Tab, string][] = reader
    ? [['handboek', 'Proceshandboek']]
    : [
        ['kwaliteit', 'Kwaliteitscontrole'],
        ['rollen', 'Rollen & RACI'],
        ['objecten', 'Systemen & documenten'],
        ['risicos', 'Risico’s'],
        ['impact', 'Impactanalyse'],
        ['handboek', 'Proceshandboek'],
      ];
  const active = reader ? 'handboek' : tab;

  return (
    <>
      <div className="page-head">
        <h1 style={{ margin: 0 }}>Analyses</h1>
        <span className="muted">
          {data.processes.length} processen · {data.library.length} objecten in de bibliotheek
        </span>
      </div>
      <div className="tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={active === k} className={`tab ${active === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      {active === 'kwaliteit' && <Quality data={data} />}
      {active === 'rollen' && <Roles data={data} />}
      {active === 'objecten' && <Objects data={data} />}
      {active === 'risicos' && <Risks data={data} />}
      {active === 'impact' && <Impact data={data} />}
      {active === 'handboek' && <HandbookPanel data={data} reader={reader} />}
    </>
  );
}

function ExcelButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="btn btn-sm" onClick={onClick}>
      Exporteren naar Excel
    </button>
  );
}

function Quality({ data }: { data: Data }) {
  const issues = useMemo(() => qualityIssues(data.processes, data.library, data.objectRelations), [data]);
  const [filter, setFilter] = useState('');
  const kinds = [...new Set(issues.map((i) => i.kind))];
  const shown = issues.filter((i) => !filter || i.kind === filter);
  const count = (s: string) => issues.filter((i) => i.severity === s).length;
  return (
    <div className="stack">
      <div className="stat-bar">
        <div className="stat">
          <b className="sev-hoog">{count('hoog')}</b> hoog
        </div>
        <div className="stat">
          <b className="sev-middel">{count('middel')}</b> middel
        </div>
        <div className="stat">
          <b className="sev-laag">{count('laag')}</b> laag
        </div>
        <div className="grow" />
        <select className="input input-sm" style={{ width: 240 }} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Soort bevinding">
          <option value="">Alle soorten ({issues.length})</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {k} ({issues.filter((i) => i.kind === k).length})
            </option>
          ))}
        </select>
        <ExcelButton
          onClick={() =>
            exportSheets(`Kwaliteitscontrole ${data.orgName}`, [
              {
                name: 'Kwaliteitscontrole',
                columns: [
                  { title: 'Ernst', width: 9 },
                  { title: 'Soort', width: 24 },
                  { title: 'Proces / object', width: 40 },
                  { title: 'Toelichting', width: 80 },
                ],
                rows: shown.map((i) => [i.severity, i.kind, i.subject, i.message]),
              },
            ])
          }
        />
      </div>
      {shown.length ? (
        <table className="table">
          <thead>
            <tr>
              <th>Ernst</th>
              <th>Soort</th>
              <th>Proces / object</th>
              <th>Toelichting</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((i, n) => (
              <tr key={n}>
                <td>
                  <span className={`chip sev-chip-${i.severity}`}>{i.severity}</span>
                </td>
                <td>{i.kind}</td>
                <td>
                  {i.processId ? (
                    <Link href={`/procesbeheer/p/${i.processId}`}>{i.subject}</Link>
                  ) : i.objectId ? (
                    <Link href={`/procesbeheer/bibliotheek?object=${i.objectId}`}>{i.subject}</Link>
                  ) : (
                    i.subject
                  )}
                </td>
                <td className="small">{i.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="empty">Geen bevindingen. Netjes!</div>
      )}
    </div>
  );
}

function Roles({ data }: { data: Data }) {
  const m = useMemo(() => roleMatrix(data.processes, data.library), [data]);
  if (!m.roles.length) return <div className="empty">Nog geen rollen gekoppeld aan processen. Koppel lanes aan rollen of vul de RACI in.</div>;
  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="muted small">Per rol en proces: aantal activiteiten met R, A, C of I. Klik op een rol voor het rolhandboek.</span>
        <ExcelButton
          onClick={() =>
            exportSheets(`Rollen en RACI ${data.orgName}`, [
              {
                name: 'Rollen × processen',
                columns: [{ title: 'Rol', width: 28 }, ...m.processes.map((p) => ({ title: `${p.code} ${p.name}`, width: 16 })), { title: 'Totaal', width: 14 }],
                rows: m.roles.map((r) => {
                  const tot = { R: 0, A: 0, C: 0, I: 0 } as Record<string, number>;
                  m.processes.forEach((p) => Object.entries(m.cell(r.id, p.id) ?? {}).forEach(([k, v]) => (tot[k] += v)));
                  return [r.name, ...m.processes.map((p) => formatCount(m.cell(r.id, p.id))), formatCount(tot)];
                }),
              },
            ])
          }
        />
      </div>
      <div className="matrix-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th className="matrix-first">Rol</th>
              {m.processes.map((p) => (
                <th key={p.id} className="matrix-col">
                  <Link href={`/procesbeheer/p/${p.id}`} title={p.name}>
                    <span className="code">{p.code}</span> {p.name}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {m.roles.map((r) => (
              <tr key={r.id}>
                <td className="matrix-first">
                  <Link href={`/procesbeheer/bibliotheek?object=${r.id}`}>{r.name}</Link>
                </td>
                {m.processes.map((p) => {
                  const c = m.cell(r.id, p.id);
                  return (
                    <td key={p.id} className="matrix-cell">
                      {c &&
                        (['R', 'A', 'C', 'I'] as const)
                          .filter((l) => c[l])
                          .map((l) => (
                            <b key={l} className={`raci-badge raci-${l}`} title={`${c[l]}× ${l}`}>
                              {l}
                              {c[l] > 1 ? <sub>{c[l]}</sub> : null}
                            </b>
                          ))}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Objects({ data }: { data: Data }) {
  const [types, setTypes] = useState<LibraryType[]>(['systeem']);
  const m = useMemo(() => objectMatrix(data.processes, data.library, types), [data, types]);
  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {LIBRARY_TYPES.map((t) => (
            <button key={t} className={`chip chip-toggle ${types.includes(t) ? 'on' : ''}`} onClick={() => setTypes(types.includes(t) ? types.filter((x) => x !== t) : [...types, t])}>
              {LIBRARY_LABELS[t].many}
            </button>
          ))}
        </div>
        <ExcelButton
          onClick={() =>
            exportSheets(`Objecten per proces ${data.orgName}`, [
              {
                name: 'Objecten × processen',
                columns: [{ title: 'Object', width: 28 }, { title: 'Soort', width: 14 }, ...m.processes.map((p) => ({ title: `${p.code} ${p.name}`, width: 18 }))],
                rows: m.objects.map((o) => [
                  o.name,
                  LIBRARY_LABELS[o.type].one,
                  ...m.processes.map((p) => {
                    const c = m.cell(o.id, p.id);
                    return c ? `${c.steps.size ? `${c.steps.size} stap(pen)` : 'proces'} · ${[...c.how].join(', ')}` : '';
                  }),
                ]),
              },
            ])
          }
        />
      </div>
      {m.objects.length ? (
        <div className="matrix-wrap">
          <table className="matrix">
            <thead>
              <tr>
                <th className="matrix-first">Object</th>
                {m.processes.map((p) => (
                  <th key={p.id} className="matrix-col">
                    <Link href={`/procesbeheer/p/${p.id}`} title={p.name}>
                      <span className="code">{p.code}</span> {p.name}
                    </Link>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {m.objects.map((o) => (
                <tr key={o.id}>
                  <td className="matrix-first">
                    <Link href={`/procesbeheer/bibliotheek?object=${o.id}`}>{o.name}</Link>
                    <span className="muted small"> · {LIBRARY_LABELS[o.type].one.toLowerCase()}</span>
                  </td>
                  {m.processes.map((p) => {
                    const c = m.cell(o.id, p.id);
                    return (
                      <td key={p.id} className="matrix-cell" title={c ? [...c.how].join(', ') : ''}>
                        {c && <span className="matrix-dot">{c.steps.size || '●'}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty">Geen gekoppelde objecten van deze soort.</div>
      )}
      {m.unused.length > 0 && (
        <p className="muted small" style={{ margin: 0 }}>
          Niet gebruikt: {m.unused.map((o) => o.name).join(', ')}
        </p>
      )}
    </div>
  );
}

function Risks({ data }: { data: Data }) {
  const rows = useMemo(() => riskOverview(data.processes, data.library, data.objectRelations), [data]);
  if (!rows.length) return <div className="empty">Nog geen risico’s in de bibliotheek. Voeg ze toe als relatie bij een proces of stap (soort “Risico”).</div>;
  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="muted small">
          {rows.filter((r) => !r.covered).length} van {rows.length} risico’s zonder beheersmaatregel.
        </span>
        <ExcelButton
          onClick={() =>
            exportSheets(`Risico’s ${data.orgName}`, [
              {
                name: 'Risico’s',
                columns: [
                  { title: 'Risico', width: 32 },
                  { title: 'Beheerst', width: 10 },
                  { title: 'Maatregelen', width: 40 },
                  { title: 'Waar', width: 70 },
                ],
                rows: rows.map((r) => [r.risk.name, r.covered ? 'ja' : 'nee', r.controls.map((c) => c.name).join('\n'), r.where.map((w) => `${w.process} · ${w.step}`).join('\n')]),
              },
            ])
          }
        />
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Risico</th>
            <th>Beheersmaatregelen</th>
            <th>Waar</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.risk.id}>
              <td>
                <Link href={`/procesbeheer/bibliotheek?object=${r.risk.id}`}>{r.risk.name}</Link>
              </td>
              <td>
                {r.controls.length ? (
                  r.controls.map((c) => (
                    <div key={c.id}>
                      <Link href={`/procesbeheer/bibliotheek?object=${c.id}`}>{c.name}</Link>
                    </div>
                  ))
                ) : (
                  <span className="chip sev-chip-hoog">geen maatregel</span>
                )}
              </td>
              <td className="small">
                {r.where.length
                  ? r.where.map((w, i) => (
                      <div key={i}>
                        <Link href={`/procesbeheer/p/${w.processId}`}>{w.process}</Link> · {w.step}
                      </div>
                    ))
                  : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Impact({ data }: { data: Data }) {
  const [kind, setKind] = useState<'object' | 'proces'>('object');
  const [id, setId] = useState('');
  const { list, code } = useMemo(() => ordered(data.processes), [data]);
  const objectRows = useMemo(() => (kind === 'object' && id ? objectImpact(data.processes, id) : []), [data, kind, id]);
  const proc = useMemo(() => (kind === 'proces' && id ? processImpact(data.processes, id) : null), [data, kind, id]);
  const procSelf = kind === 'proces' && id ? data.processes.find((p) => p.id === id) : undefined;
  const lib = data.library;
  return (
    <div className="stack">
      <p className="muted small" style={{ margin: 0 }}>
        Wat raakt een wijziging? Kies een rol, systeem, document of ander object, of een proces.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <div className="segmented">
          <button className={kind === 'object' ? 'on' : ''} onClick={() => (setKind('object'), setId(''))}>
            Object
          </button>
          <button className={kind === 'proces' ? 'on' : ''} onClick={() => (setKind('proces'), setId(''))}>
            Proces
          </button>
        </div>
        <select className="input" style={{ maxWidth: 420 }} value={id} onChange={(e) => setId(e.target.value)} aria-label="Kies">
          <option value="">Kies {kind === 'object' ? 'een object' : 'een proces'}…</option>
          {kind === 'object'
            ? LIBRARY_TYPES.map((t) => {
                const opts = lib.filter((o) => o.type === t);
                return opts.length ? (
                  <optgroup key={t} label={LIBRARY_LABELS[t].many}>
                    {opts.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })
            : list.map((p) => (
                <option key={p.id} value={p.id}>
                  {code(p.id)} {p.name}
                </option>
              ))}
        </select>
      </div>
      {kind === 'object' && id && (
        <>
          <div className="stat-bar">
            <div className="stat">
              <b>{objectRows.length}</b> processen
            </div>
            <div className="stat">
              <b>{objectRows.reduce((t, r) => t + r.lines.length, 0)}</b> plekken
            </div>
            <div className="stat">
              <b>{new Set(objectRows.map((r) => r.owner).filter(Boolean)).size}</b> proceseigenaren te informeren
            </div>
          </div>
          {objectRows.length ? (
            <table className="table">
              <thead>
                <tr>
                  <th>Proces</th>
                  <th>Eigenaar</th>
                  <th>Hoe</th>
                  <th>Waar</th>
                </tr>
              </thead>
              <tbody>
                {objectRows.flatMap((r) =>
                  r.lines.map((l, i) => (
                    <tr key={`${r.processId}-${i}`}>
                      <td>{i === 0 ? <Link href={`/procesbeheer/p/${r.processId}`}>{r.process}</Link> : ''}</td>
                      <td className="small">{i === 0 ? (r.owner ?? '—') : ''}</td>
                      <td className="small">{l.how}</td>
                      <td className="small">{l.step}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          ) : (
            <div className="empty">Dit object wordt nergens gebruikt: aanpassen of verwijderen heeft geen gevolgen voor processen.</div>
          )}
        </>
      )}
      {kind === 'proces' && proc && procSelf && (
        <div className="grid-2">
          <section className="panel panel-pad">
            <h3 style={{ marginTop: 0 }}>Wordt aangeroepen vanuit</h3>
            {proc.referencedBy.length ? (
              <ul className="plain-list">
                {proc.referencedBy.map((r, i) => (
                  <li key={i}>
                    <Link href={`/procesbeheer/p/${r.processId}`}>{r.process}</Link> <span className="muted small">· stap “{r.step}”</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="muted small">Geen andere processen klikken naar dit proces door.</div>
            )}
          </section>
          <section className="panel panel-pad">
            <h3 style={{ marginTop: 0 }}>Onderliggende processen</h3>
            {proc.below.length ? (
              <ul className="plain-list">
                {proc.below.map((b) => (
                  <li key={b.id}>
                    <Link href={`/procesbeheer/p/${b.id}`}>{b.name}</Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="muted small">Geen subprocessen.</div>
            )}
          </section>
          <section className="panel panel-pad">
            <h3 style={{ marginTop: 0 }}>Gebruikt</h3>
            {(() => {
              const ids = new Set([...Object.values(procSelf.links.actors), ...Object.values(procSelf.links.stepObjects).flat(), ...procSelf.relations.map((r) => r.objectId)]);
              const objs = lib.filter((o) => ids.has(o.id));
              return objs.length ? (
                <ul className="plain-list">
                  {objs.map((o) => (
                    <li key={o.id}>
                      <Link href={`/procesbeheer/bibliotheek?object=${o.id}`}>{o.name}</Link> <span className="muted small">· {LIBRARY_LABELS[o.type].one.toLowerCase()}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="muted small">Geen gekoppelde objecten.</div>
              );
            })()}
          </section>
        </div>
      )}
    </div>
  );
}

function HandbookPanel({ data, reader }: { data: Data; reader: boolean }) {
  const { list, code } = useMemo(() => ordered(data.processes), [data]);
  const [root, setRoot] = useState('');
  const [diagrams, setDiagrams] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <p style={{ margin: 0 }}>
        Een Word-document met inhoudsopgave en per proces: beschrijving, procesplaat, activiteiten met uitvoerder en toelichting, RACI, systemen, documenten en risico’s, en een bijlage met
        begrippen uit de bibliotheek.
        {reader ? ' Je krijgt de gepubliceerde versies.' : ' Bevat de huidige (werk)versies; lezers krijgen de gepubliceerde.'}
      </p>
      <label className="field">
        Voor
        <select className="input" value={root} onChange={(e) => setRoot(e.target.value)}>
          <option value="">Het hele proceshuis</option>
          {list.map((p) => (
            <option key={p.id} value={p.id}>
              {code(p.id)} {p.name} (met alles eronder)
            </option>
          ))}
        </select>
      </label>
      <label className="row small" style={{ gap: 6 }}>
        <input type="checkbox" checked={diagrams} onChange={(e) => setDiagrams(e.target.checked)} />
        Procesplaten opnemen (elk op een liggende pagina)
      </label>
      <div className="row">
        <button
          className="btn btn-primary"
          disabled={!!busy}
          onClick={async () => {
            setError('');
            try {
              await exportHandbook({ rootId: root || undefined, diagrams, reader, onProgress: setBusy });
            } catch (e) {
              setError((e as Error).message);
            }
            setBusy('');
          }}
        >
          {busy || 'Handboek maken (Word)'}
        </button>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Word vraagt bij openen of velden bijgewerkt mogen worden: kies <b>Ja</b> om de inhoudsopgave te vullen.
      </p>
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}
