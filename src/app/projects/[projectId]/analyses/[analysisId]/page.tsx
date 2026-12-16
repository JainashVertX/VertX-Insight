'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { buildFixInstruction, sourceCoverage, type Finding, type FindingType, type ProcessFlow } from '@/core';
import { ChatPanel, type ChatRequest } from '@/components/ChatPanel';
import { FlowEditor } from '@/components/FlowEditor';
import { TransferDialog } from '@/components/TransferDialog';
import { VersionsPanel } from '@/components/VersionsPanel';
import { api, formatDate, formatUsage } from '@/lib/api';
import type { Analysis, Project, Source } from '@/lib/types';

// bpmn-js werkt alleen in de browser
const BpmnEditor = dynamic(() => import('@/components/BpmnEditor').then((m) => m.BpmnEditor), {
  ssr: false,
  loading: () => <div className="panel empty">Editor laden…</div>,
});

type Tab = 'overzicht' | 'bronnen' | 'flow' | 'model' | 'verbeteringen';

export default function AnalysisPage() {
  const { projectId, analysisId } = useParams<{ projectId: string; analysisId: string }>();
  const router = useRouter();
  const base = `/api/projects/${projectId}/analyses/${analysisId}`;
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [tab, setTab] = useState<Tab>('overzicht');
  const [draft, setDraft] = useState<ProcessFlow | null>(null); // onopgeslagen Flow-wijzigingen
  const [highlight, setHighlight] = useState<string | null>(null);
  const [modelKey, setModelKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const [chatRequest, setChatRequest] = useState<ChatRequest | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [focusStep, setFocusStep] = useState<string | null>(null);
  const [focusFinding, setFocusFinding] = useState<string | null>(null);

  useEffect(() => {
    api<Analysis>(base).then(setAnalysis).catch((e) => setError(e.message));
    api<Project>(`/api/projects/${projectId}`).then(setProject).catch(() => {});
  }, [base, projectId]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (draft) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [draft]);

  const patch = useCallback(
    async (body: Record<string, unknown>) => {
      const updated = await api<Analysis>(base, { method: 'PATCH', json: body });
      setAnalysis(updated);
      return updated;
    },
    [base],
  );

  async function saveFlow(regenerate: boolean) {
    if (!draft) return;
    if (regenerate && !confirm('Het model wordt opnieuw berekend uit de Flow. Handmatige wijzigingen in het diagram gaan verloren. Doorgaan?')) return;
    setBusy(true);
    try {
      await patch({ flow: draft, regenerateModel: regenerate });
      setDraft(null);
      if (regenerate) setModelKey((k) => k + 1);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  async function regenerateModel() {
    if (draft) return alert('Sla eerst je wijzigingen in de Flow op.');
    if (!confirm('Het model wordt opnieuw berekend uit de Flow. Handmatige wijzigingen in het diagram gaan verloren. Doorgaan?')) return;
    try {
      await patch({ regenerateModel: true });
      setModelKey((k) => k + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function updateFinding(f: Finding, patchFields: Partial<Finding>) {
    if (!analysis) return;
    const flow = draft ?? analysis.flow;
    const next = { ...flow, findings: flow.findings.map((x) => (x.id === f.id ? { ...x, ...patchFields } : x)) };
    if (draft) setDraft(next);
    else await patch({ findings: next.findings }).catch((e) => setError(e.message));
  }

  /** Een door de AI (chat-agent) of versieherstel gewijzigde analyse overnemen. */
  function adoptAnalysis(a: Analysis) {
    setAnalysis(a);
    setDraft(null);
    setModelKey((k) => k + 1);
  }

  function fixWithAi(findings: Finding[]) {
    if (draft) return alert('Sla eerst je wijzigingen in de Flow op.');
    if (findings.length === 0) return;
    setChatRequest({ key: `${Date.now()}`, mode: 'agent', message: buildFixInstruction(findings), findingIds: findings.map((f) => f.id) });
  }

  function showInModel(stepId: string) {
    setTab('model');
    setFocusStep(null);
    setTimeout(() => setFocusStep(stepId), 50);
  }

  function showFindingsFor(stepId: string) {
    const first = (draft ?? analysis?.flow)?.findings.find((f) => f.stepId === stepId);
    setTab('verbeteringen');
    if (first) {
      setFocusFinding(first.id);
      setTimeout(() => document.getElementById(`finding-${first.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    }
  }

  function showStep(stepId: string) {
    setTab('flow');
    setHighlight(stepId);
    setTimeout(() => document.getElementById(`step-${stepId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  }

  if (error && !analysis) return <div className="error-box">{error}</div>;
  if (!analysis) return <div className="empty">Laden…</div>;

  const flow = draft ?? analysis.flow;
  const modelOutdated = analysis.flowUpdatedAt !== analysis.modelGeneratedFrom;
  const openFindings = flow.findings.filter((f) => f.status !== 'irrelevant' && f.status !== 'opgelost').length;
  const tabs: [Tab, string, number?][] = [
    ['overzicht', 'Overzicht'],
    ['bronnen', 'Bronnen'],
    ['flow', 'Flow'],
    ['model', 'Model'],
    ['verbeteringen', 'Verbeteringen', openFindings],
  ];

  return (
    <>
      <div className="breadcrumb">
        <Link href={`/projects/${projectId}`}>← {project?.name ?? 'Project'}</Link>
      </div>
      <div className="page-head">
        <div className="row" style={{ alignItems: 'flex-end', gap: 14, flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0 }}>{analysis.title}</h1>
          <div className="row" style={{ marginBottom: 6 }}>
            <span className="chip chip-accent">
              {flow.steps.filter((s) => s.kind === 'task' || s.kind === 'gateway').length} stappen · {flow.actors.length} rollen
            </span>
            <span className="chip chip-ok">Bewerkt {formatDate(analysis.updatedAt)}</span>
            {draft && <span className="chip chip-warn">Flow niet opgeslagen</span>}
          </div>
        </div>
        <div className="row">
          <button className="btn" onClick={() => setVersionsOpen(true)}>
            Versies
          </button>
          <button className="btn btn-primary" onClick={() => setTransferOpen(true)} title="Dit model als beheerd proces in het proceshuis zetten">
            Naar procesbeheer
          </button>
        </div>
      </div>
      {error && (
        <div className="error-box" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      <div className="analysis">
        <nav className="side-tabs">
          {tabs.map(([id, label, count]) => (
            <button key={id} className={`side-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
              {label}
              {count ? <span className="chip chip-warn">{count}</span> : null}
            </button>
          ))}
        </nav>

        <div style={{ minWidth: 0 }}>
          {tab === 'overzicht' && <Overview analysis={analysis} flow={flow} onShowStep={showStep} />}
          {tab === 'bronnen' && <UsedSources projectId={projectId} analysis={analysis} />}
          {tab === 'flow' && (
            <div className="stack">
              <div className="panel panel-pad row" style={{ position: 'sticky', top: 0, zIndex: 5 }}>
                <div className="grow muted small">
                  Pas de Flow aan en genereer daarna het model opnieuw. Ontbrekende verwijzingen worden bij opslaan automatisch gerepareerd.
                </div>
                <button className="btn" disabled={!draft} onClick={() => setDraft(null)}>
                  Wijzigingen verwerpen
                </button>
                <button className="btn" disabled={!draft || busy} onClick={() => saveFlow(false)}>
                  Opslaan
                </button>
                <button className="btn btn-primary" disabled={!draft || busy} onClick={() => saveFlow(true)}>
                  Opslaan en model genereren
                </button>
              </div>
              <Issues analysis={analysis} onShowStep={showStep} />
              <FlowEditor flow={flow} onChange={setDraft} highlight={highlight} />
            </div>
          )}
          {tab === 'model' && (
            <div className="stack">
              {modelOutdated && (
                <div className="warn-box row">
                  <span className="grow">De Flow is gewijzigd nadat dit model is gegenereerd.</span>
                  <button className="btn btn-sm" onClick={regenerateModel}>
                    Model opnieuw genereren
                  </button>
                </div>
              )}
              <BpmnEditor
                key={`${analysis.modelGeneratedFrom}-${modelKey}`}
                xml={analysis.bpmnXml}
                fileName={analysis.title}
                onSave={async (xml) => {
                  await patch({ bpmnXml: xml });
                }}
                onRegenerate={regenerateModel}
                flow={flow}
                focusStepId={focusStep}
                onFindingClick={showFindingsFor}
                exportMeta={{ provider: analysis.provider, updatedAt: analysis.updatedAt }}
              />
            </div>
          )}
          {tab === 'verbeteringen' && (
            <Findings
              flow={flow}
              focusId={focusFinding}
              onShowStep={showStep}
              onShowInModel={showInModel}
              onUpdate={updateFinding}
              onFix={fixWithAi}
            />
          )}
        </div>
      </div>

      <ChatPanel base={base} open={chatOpen} onOpenChange={setChatOpen} onAnalysisChanged={adoptAnalysis} request={chatRequest} />
      {transferOpen && (
        <TransferDialog projectId={projectId} analysisId={analysisId} onClose={() => setTransferOpen(false)} onDone={(id) => router.push(`/procesbeheer/p/${id}`)} />
      )}
      {versionsOpen && (
        <VersionsPanel base={base} refreshKey={analysis.updatedAt} onClose={() => setVersionsOpen(false)} onRestored={adoptAnalysis} />
      )}
    </>
  );
}

// ---------------- Overzicht ----------------

function Overview({ analysis, flow, onShowStep }: { analysis: Analysis; flow: ProcessFlow; onShowStep: (id: string) => void }) {
  return (
    <div className="stack">
      <div className="panel panel-pad">
        <h2>Overzicht</h2>
        <p style={{ marginTop: 0 }}>{flow.summary || <span className="muted">Geen samenvatting.</span>}</p>
        <SourceCoverageBar flow={flow} />
        <div className="muted small">
          Gegenereerd met {analysis.provider} · {analysis.language} · {formatDate(analysis.createdAt)}
          {analysis.instruction ? ` · Instructie: "${analysis.instruction}"` : ''}
        </div>
        {analysis.usage?.length ? (
          <div className="muted small" style={{ marginTop: 4 }} title={analysis.usage.map((u) => `${u.purpose}: ${formatUsage([u])}`).join('\n')}>
            AI-verbruik generatie: {formatUsage(analysis.usage)} ({analysis.usage.map((u) => u.purpose).join(', ')})
          </div>
        ) : null}
      </div>
      <div className="panel">
        <div className="panel-pad" style={{ paddingBottom: 0 }}>
          <h2>Rollen en verantwoordelijkheden</h2>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: '30%' }}>Rol</th>
              <th>Verantwoordelijkheden</th>
              <th style={{ width: 90 }}>Stappen</th>
            </tr>
          </thead>
          <tbody>
            {flow.actors.map((a) => (
              <tr key={a.id}>
                <td>
                  <strong>{a.name}</strong> {a.external && <span className="chip">Extern</span>}
                </td>
                <td>{a.description || <span className="muted">—</span>}</td>
                <td>{flow.steps.filter((s) => s.actorId === a.id).length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Issues analysis={analysis} onShowStep={onShowStep} />
    </div>
  );
}

function SourceCoverageBar({ flow }: { flow: ProcessFlow }) {
  const c = sourceCoverage(flow);
  if (c.total === 0) return null;
  const pct = Math.round((c.quoted / c.total) * 100);
  const checks = flow.findings.filter((f) => f.origin === 'broncontrole' && f.status !== 'irrelevant').length;
  return (
    <div className="stack" style={{ gap: 6, margin: '4px 0 12px' }}>
      <div className="row small">
        <strong>Brondekking</strong>
        <span className="muted">
          {c.quoted} van {c.total} stappen letterlijk onderbouwd met de bron ({pct}%) · {c.assumed} met een aanname · {checks} punt(en) uit de broncontrole
        </span>
      </div>
      <div className="progress" style={{ height: 6 }}>
        <div style={{ width: `${pct}%`, background: pct >= 90 ? 'var(--ok)' : pct >= 70 ? 'var(--warn)' : 'var(--danger)' }} />
      </div>
    </div>
  );
}

function Issues({ analysis, onShowStep }: { analysis: Analysis; onShowStep: (id: string) => void }) {
  if (analysis.issues.length === 0) return null;
  return (
    <div className="panel panel-pad">
      <h3>Automatische controle ({analysis.issues.length})</h3>
      <div className="muted small" style={{ marginBottom: 8 }}>
        Wat er bij het valideren van de AI-uitvoer is opgevallen of automatisch is gerepareerd.
      </div>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {analysis.issues.map((i, n) => (
          <li key={n} style={{ marginBottom: 4 }}>
            <span className={`chip ${i.level === 'error' ? 'chip-danger' : 'chip-warn'}`}>{i.level === 'error' ? 'Fout' : 'Let op'}</span> {i.message}{' '}
            {i.stepId && (
              <button className="btn btn-ghost btn-sm" onClick={() => onShowStep(i.stepId!)}>
                Toon stap
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------- Bronnen ----------------

function UsedSources({ projectId, analysis }: { projectId: string; analysis: Analysis }) {
  const [sources, setSources] = useState<Source[]>([]);
  useEffect(() => {
    api<Source[]>(`/api/projects/${projectId}/sources`).then(setSources).catch(() => {});
  }, [projectId]);
  const row = (id: string) => {
    const s = sources.find((x) => x.id === id);
    return (
      <div key={id} className="list-item" style={{ cursor: 'default' }}>
        <div className="grow">
          <div>{s?.name ?? '(verwijderde bron)'}</div>
          {s && (
            <div className="muted small">
              {s.timeDimension}
              {s.purpose ? ` · ${s.purpose}` : ''}
            </div>
          )}
        </div>
        {s && (
          <a className="btn btn-sm" href={`/api/projects/${projectId}/sources/${id}?text=1`}>
            Tekst downloaden
          </a>
        )}
      </div>
    );
  };
  return (
    <div className="panel">
      <div className="panel-pad" style={{ paddingBottom: 0 }}>
        <h2>Bronnen gebruikt in deze analyse</h2>
        <div className="muted small">Alleen-lezen</div>
      </div>
      <div className="panel-pad">
        <h3>Primaire bronnen</h3>
        <div className="list">{analysis.primarySourceIds.map(row)}</div>
        {analysis.contextSourceIds.length > 0 && (
          <>
            <h3 style={{ marginTop: 16 }}>Contextbronnen</h3>
            <div className="list">{analysis.contextSourceIds.map(row)}</div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------- Verbeteringen ----------------

const TYPE_LABEL: Record<FindingType, string> = {
  knelpunt: 'Knelpunt',
  uitzondering: 'Uitzondering',
  open_vraag: 'Open vraag',
  ontbreekt: 'Ontbreekt in model',
  niet_in_bron: 'Niet in bron',
  afwijking: 'Wijkt af van bron',
};

function Findings({
  flow,
  focusId,
  onShowStep,
  onShowInModel,
  onUpdate,
  onFix,
}: {
  flow: ProcessFlow;
  focusId: string | null;
  onShowStep: (id: string) => void;
  onShowInModel: (id: string) => void;
  onUpdate: (f: Finding, patch: Partial<Finding>) => void;
  onFix: (findings: Finding[]) => void;
}) {
  const [filter, setFilter] = useState<FindingType | 'alle'>('alle');
  const [editing, setEditing] = useState<string | null>(null);
  const [solution, setSolution] = useState('');
  const stepNum = (id?: string) => {
    const i = flow.steps.findIndex((s) => s.id === id);
    return i === -1 ? null : String(i + 1).padStart(2, '0');
  };
  const visible = flow.findings.filter((f) => filter === 'alle' || f.type === filter);
  const isCheck = (f: Finding) => f.origin === 'broncontrole';
  const active = (f: Finding) => f.status === 'open' || f.status === 'relevant' || !f.status;
  const ready = flow.findings.filter((f) => active(f) && f.solution);
  const groups: [string, string, Finding[]][] = [
    ['Klaar om door te voeren', 'Met een oplossing. Laat de AI ze doorvoeren; je ziet eerst wat er verandert.', visible.filter((f) => active(f) && f.solution)],
    ['Controle tegen de bron', 'Verschillen tussen het model en de bron.', visible.filter((f) => isCheck(f) && active(f) && !f.solution)],
    ['Controleer deze eerst', 'Afgeleid door de AI, geen bron zegt het expliciet.', visible.filter((f) => !isCheck(f) && !f.sourceQuote && active(f) && !f.solution)],
    ['Onderbouwd met een bron', 'Geciteerd uit een bron.', visible.filter((f) => !isCheck(f) && f.sourceQuote && active(f) && !f.solution)],
    ['Opgelost', 'Doorgevoerd in het model.', visible.filter((f) => f.status === 'opgelost')],
    ['Irrelevant', 'Door jou afgewezen.', visible.filter((f) => f.status === 'irrelevant')],
  ];

  if (flow.findings.length === 0) return <div className="panel empty">De AI heeft geen verbeterpunten gevonden.</div>;

  return (
    <div className="stack">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <h2 className="grow" style={{ margin: 0 }}>
          Verbeteringen <span className="muted small">{flow.findings.length} gevonden</span>
        </h2>
        <button className="btn btn-primary btn-sm" disabled={ready.length === 0} onClick={() => onFix(ready)}>
          Voer {ready.length} oplossing{ready.length === 1 ? '' : 'en'} door met AI
        </button>
      </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {(['alle', 'knelpunt', 'uitzondering', 'open_vraag', 'ontbreekt', 'niet_in_bron', 'afwijking'] as const)
          .filter((t) => t === 'alle' || flow.findings.some((f) => f.type === t))
          .map((t) => (
            <button key={t} className={`chip chip-toggle ${filter === t ? 'on' : ''}`} onClick={() => setFilter(t)}>
              {t === 'alle' ? 'Alle' : TYPE_LABEL[t]} ({t === 'alle' ? flow.findings.length : flow.findings.filter((f) => f.type === t).length})
            </button>
          ))}
      </div>
      {groups
        .filter(([, , items]) => items.length > 0)
        .map(([title, hint, items]) => (
          <div key={title} className="panel">
            <div className="panel-pad" style={{ paddingBottom: 4 }}>
              <h3 style={{ margin: 0 }}>
                {title} <span className="chip">{items.length}</span>
              </h3>
              <div className="muted small">{hint}</div>
            </div>
            {items.map((f) => (
              <div key={f.id} id={`finding-${f.id}`} className={`finding ${f.status === 'irrelevant' ? 'irrelevant' : ''} ${focusId === f.id ? 'focus' : ''}`}>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <span
                    className={`chip ${f.type === 'knelpunt' || f.type === 'niet_in_bron' ? 'chip-danger' : f.type === 'uitzondering' || f.type === 'afwijking' ? 'chip-warn' : 'chip-accent'}`}
                  >
                    {TYPE_LABEL[f.type]}
                  </span>
                  {f.impact === 'hoog' && <span className="chip chip-danger">Hoge impact</span>}
                  <strong className="grow">{f.title}</strong>
                  {stepNum(f.stepId) && (
                    <>
                      <button className="btn btn-ghost btn-sm" onClick={() => onShowStep(f.stepId!)}>
                        stap {stepNum(f.stepId)}
                      </button>
                      <button className="btn btn-ghost btn-sm" onClick={() => onShowInModel(f.stepId!)}>
                        Toon in model
                      </button>
                    </>
                  )}
                </div>
                {f.description && <div>{f.description}</div>}
                {f.sourceQuote && <div className="quote">“{f.sourceQuote}”</div>}
                {f.solution && editing !== f.id && (
                  <div className="info-box small">
                    <strong>Oplossing:</strong> {f.solution}
                  </div>
                )}
                {editing === f.id && (
                  <div className="stack" style={{ gap: 6 }}>
                    <textarea
                      className="input"
                      style={{ minHeight: 70 }}
                      autoFocus
                      placeholder="Beschrijf hoe het model moet worden aangepast, bijv. &quot;Maak van de goedkeuring een aparte stap voor de CISO&quot;."
                      value={solution}
                      onChange={(e) => setSolution(e.target.value)}
                    />
                    <div className="row">
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          onUpdate(f, { solution: solution.trim() || undefined });
                          setEditing(null);
                        }}
                      >
                        Opslaan
                      </button>
                      <button className="btn btn-sm" onClick={() => setEditing(null)}>
                        Annuleren
                      </button>
                    </div>
                  </div>
                )}
                {active(f) && editing !== f.id && (
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setEditing(f.id);
                        setSolution(f.solution ?? '');
                      }}
                    >
                      {f.solution ? 'Oplossing wijzigen' : 'Los op'}
                    </button>
                    <button className="btn btn-sm" onClick={() => onFix([f])} title="De AI-agent stelt een aanpassing voor; jij beslist">
                      Laat AI doorvoeren
                    </button>
                    <button className={`btn btn-sm ${f.status === 'relevant' ? 'btn-primary' : ''}`} onClick={() => onUpdate(f, { status: f.status === 'relevant' ? 'open' : 'relevant' })}>
                      Relevant
                    </button>
                    <button className="btn btn-sm" onClick={() => onUpdate(f, { status: 'irrelevant' })}>
                      Irrelevant
                    </button>
                  </div>
                )}
                {!active(f) && (
                  <div>
                    <button className="btn btn-sm" onClick={() => onUpdate(f, { status: 'open' })}>
                      Terugzetten naar open
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
    </div>
  );
}
