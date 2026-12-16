'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LabelFields } from '@/components/LabelFields';
import { Modal } from '@/components/Modal';
import { NewAnalysisWizard } from '@/components/NewAnalysisWizard';
import { api, formatDate, formatSize, formatUsd } from '@/lib/api';
import type { AnalysisSummary, Project, Source, TimeDimension } from '@/lib/types';
import { AudioRecorder } from '@/components/AudioRecorder';
import { isAudio, splitAudio, SPLIT_ABOVE_BYTES } from '@/lib/audioSplit';
import { TranscriptView } from '@/components/TranscriptView';
import { newJobId, postForm, TaskProgress, type LocalStep } from '@/components/TaskProgress';

type Labels = { timeDimension: TimeDimension; purpose?: string };

type Task = { title: string; local: LocalStep[]; jobId: string | null };

const TRANSCRIBE_SERVER_STEPS = [
  { key: 'transcribe', label: 'Uitschrijven' },
  { key: 'speakers', label: 'Sprekers samenvoegen en rollen bepalen' },
  { key: 'save', label: 'Opslaan' },
];

/**
 * Opname in de browser opdelen, uploaden en laten uitschrijven, met voortgang per stap.
 * `buildForm` krijgt de delen en vult de rest van het formulier aan. Geeft null als de browser de audio niet kan lezen.
 */
async function transcribeWithProgress<T>(
  file: File,
  title: string,
  setTask: (t: Task | null) => void,
  buildForm: (parts: File[]) => FormData,
  url: string,
  before: LocalStep[] = [],
): Promise<T | null> {
  const jobId = newJobId();
  const local: LocalStep[] = [
    ...before,
    { key: 'decode', label: 'Audio inlezen', state: 'active' },
    { key: 'split', label: 'Opdelen in stukken van 5 minuten', state: 'pending' },
    { key: 'upload', label: 'Uploaden naar de server', state: 'pending' },
  ];
  const step = (key: string) => local.find((s) => s.key === key)!;
  const show = (withJob = false) => setTask({ title, local: local.map((s) => ({ ...s })), jobId: withJob ? jobId : null });
  show();
  let parts: File[];
  try {
    parts = await splitAudio(file, (msg) => {
      const m = msg.match(/\((\d+)\/(\d+)\)/);
      if (m) {
        step('decode').state = 'done';
        step('split').state = 'active';
        step('split').fraction = Number(m[1]) / Number(m[2]);
        step('split').detail = `${m[1]} van ${m[2]}`;
      }
      show();
    });
  } catch (e) {
    if (file.size > SPLIT_ABOVE_BYTES) throw e;
    return null;
  }
  step('decode').state = 'done';
  step('split').state = 'done';
  step('split').detail = undefined;
  step('upload').state = 'active';
  show();
  const form = buildForm(parts);
  form.append('jobId', jobId);
  const mb = (Array.from(form.values()).reduce((t, v) => t + (v instanceof File ? v.size : 0), 0) / 1024 / 1024).toFixed(1);
  // Zodra de upload binnen is, neemt de voortgang van de server het over.
  const result = postForm<T>(url, form, (f) => {
    step('upload').fraction = f;
    step('upload').detail = `${mb} MB`;
    if (f >= 1) step('upload').state = 'done';
    show(f >= 1);
  });
  return result;
}


export default function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const router = useRouter();
  const [project, setProject] = useState<Project | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [analyses, setAnalyses] = useState<AnalysisSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [wizard, setWizard] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, s, a] = await Promise.all([
        api<Project>(`/api/projects/${projectId}`),
        api<Source[]>(`/api/projects/${projectId}/sources`),
        api<AnalysisSummary[]>(`/api/projects/${projectId}/analyses`),
      ]);
      setProject(p);
      setSources(s);
      setAnalyses(a);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  if (error && !project) return <div className="error-box">{error}</div>;
  if (!project) return <div className="empty">Laden…</div>;

  const okSources = sources.filter((s) => s.status === 'ok').length;
  const openFindings = analyses.reduce((t, a) => t + a.findingCount, 0);
  const steps = [
    { nr: 1, title: 'Bronnen verzamelen', text: `${sources.length} bron${sources.length === 1 ? '' : 'nen'} toegevoegd`, done: okSources > 0, target: 'bronnen' },
    { nr: 2, title: 'Proces analyseren', text: `${analyses.length} analyse${analyses.length === 1 ? '' : 's'}`, done: analyses.length > 0, target: 'analyses' },
    { nr: 3, title: 'Verbeteren en delen', text: analyses.length ? `${openFindings} bevinding${openFindings === 1 ? '' : 'en'} om te bekijken` : 'Na de eerste analyse', done: false, target: 'analyses' },
  ];

  return (
    <>
      <section className="project-hero">
        <div className="project-hero-text">
          <Link href="/" className="hero-back">
            ← Alle projecten
          </Link>
          <h1>{project.name}</h1>
          <div className="hero-meta">
            Aangemaakt {formatDate(project.createdAt)} · Laatst bijgewerkt {formatDate(project.updatedAt)}
          </div>
        </div>
        <button className="btn btn-cta btn-lg" onClick={() => setWizard(true)} disabled={okSources === 0} title={okSources === 0 ? 'Voeg eerst een bron toe' : undefined}>
          + Nieuwe analyse
        </button>
        <div className="hero-stripe" aria-hidden="true" />
        <div className="hero-stripe green" aria-hidden="true" />
      </section>

      <ol className="flow-steps" aria-label="Werkwijze">
        {steps.map((st) => (
          <li key={st.nr}>
            <a href={`#${st.target}`} className={`flow-step ${st.done ? 'done' : ''}`}>
              <span className="flow-step-nr" aria-hidden="true">{st.done ? '✓' : st.nr}</span>
              <span>
                <span className="flow-step-title">{st.title}</span>
                <span className="flow-step-text">{st.text}</span>
              </span>
            </a>
          </li>
        ))}
      </ol>

      {error && <div className="error-box" style={{ marginBottom: 12 }}>{error}</div>}

      <SourcesTab projectId={projectId} sources={sources} selected={selected} onSelect={setSelected} onChanged={load} onError={setError} />
      <AnalysesTab projectId={projectId} analyses={analyses} onChanged={load} onNew={okSources ? () => setWizard(true) : undefined} />

      {wizard && (
        <NewAnalysisWizard
          projectId={projectId}
          sources={sources}
          onClose={() => setWizard(false)}
          onCreated={(id) => router.push(`/projects/${projectId}/analyses/${id}`)}
        />
      )}
    </>
  );
}

// ---------------- Bestanden ----------------

function SourcesTab({
  projectId,
  sources,
  selected,
  onSelect,
  onChanged,
  onError,
}: {
  projectId: string;
  sources: Source[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChanged: () => void;
  onError: (msg: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [pending, setPending] = useState<File[] | null>(null);
  const [labels, setLabels] = useState<Labels>({ timeDimension: 'Huidig', purpose: 'Procesbeschrijving' });
  const [paste, setPaste] = useState<{ name: string; text: string } | null>(null);
  const [speakerCount, setSpeakerCount] = useState('');
  const [task, setTask] = useState<Task | null>(null);
  const [editing, setEditing] = useState<Source | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const current = sources.find((s) => s.id === selected) ?? null;

  async function upload() {
    if (!pending) return;
    setBusy(true);
    const created: Source[] = [];
    try {
      // Audio eerst in de browser opdelen in stukken van 5 minuten: zo blijft elk deel onder de 25 MB-grens en is
      // elk deel snel genoeg klaar bij de transcriptiedienst (een kleine webm kan toch een uur audio bevatten).
      const normal = pending.filter((f) => !isAudio(f));
      const audios = pending.filter(isAudio);
      for (const [n, f] of audios.entries()) {
        const title = `${f.name}${audios.length > 1 ? ` (${n + 1} van ${audios.length})` : ''}`;
        const result = await transcribeWithProgress<Source[]>(
          f,
          title,
          setTask,
          (parts) => {
            const form = labelledForm();
            for (const p of parts) form.append('files', p);
            form.append('combineAs', f.name);
            if (speakerCount) form.append('speakerCount', speakerCount);
            form.append('originalSize', String(f.size));
            form.append('original', f);
            return form;
          },
          `/api/projects/${projectId}/sources`,
        );
        if (result) created.push(...result);
        else normal.push(f); // niet in te lezen in de browser, maar klein genoeg om in één keer te sturen
      }
      setTask(null);
      if (normal.length) {
        setProgress(`${normal.length} bestand${normal.length > 1 ? 'en' : ''} verwerken…`);
        const form = labelledForm();
        for (const f of normal) form.append('files', f);
        created.push(...(await api<Source[]>(`/api/projects/${projectId}/sources`, { method: 'POST', body: form })));
      }
      setPending(null);
      onSelect(created[0]?.id ?? null);
      onChanged();
    } catch (e) {
      onError((e as Error).message);
      if (created.length) onChanged();
    }
    setProgress('');
    setTask(null);
    setBusy(false);
  }

  function labelledForm() {
    const form = new FormData();
    form.append('timeDimension', labels.timeDimension);
    if (labels.purpose) form.append('purpose', labels.purpose);
    return form;
  }

  async function savePaste() {
    if (!paste) return;
    setBusy(true);
    try {
      const created = await api<Source[]>(`/api/projects/${projectId}/sources`, { method: 'POST', json: { ...paste, ...labels } });
      setPaste(null);
      onSelect(created[0]?.id ?? null);
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    }
    setBusy(false);
  }

  async function saveLabels() {
    if (!editing) return;
    await api(`/api/projects/${projectId}/sources/${editing.id}`, {
      method: 'PATCH',
      json: { name: editing.name, timeDimension: editing.timeDimension, purpose: editing.purpose ?? null },
    }).catch((e) => onError(e.message));
    setEditing(null);
    onChanged();
  }

  async function remove(s: Source) {
    if (!confirm(`Bron "${s.name}" verwijderen?`)) return;
    await api(`/api/projects/${projectId}/sources/${s.id}`, { method: 'DELETE' }).catch((e) => onError(e.message));
    if (selected === s.id) onSelect(null);
    onChanged();
  }

  const ext = (s: Source) => (s.fileName ?? s.name).split('.').pop()?.toUpperCase().slice(0, 4) || 'TXT';
  const drop = {
    onDragOver: (e: { preventDefault(): void }) => (e.preventDefault(), setOver(true)),
    onDragLeave: () => setOver(false),
    onDrop: (e: { preventDefault(): void; dataTransfer: DataTransfer }) => {
      e.preventDefault();
      setOver(false);
      if (e.dataTransfer.files.length) setPending([...e.dataTransfer.files]);
    },
  };

  return (
    <section id="bronnen" className={`project-section ${over ? 'drop-over' : ''}`} {...drop}>
      <div className="section-head">
        <div>
          <h2>
            Bronnen <span className="section-count">{sources.length}</span>
          </h2>
          <div className="muted">Documenten, presentaties, schema’s, scans en opnames waaruit het proces wordt opgebouwd.</div>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => fileInput.current?.click()}>
            Bestand kiezen
          </button>
          <button className="btn" onClick={() => setPaste({ name: '', text: '' })}>
            Tekst plakken
          </button>
          <AudioRecorder onDone={(f) => setPending([f])} />
        </div>
      </div>

      <div className="tile-grid">
        {sources.map((s) => (
          <button key={s.id} className={`source-tile ${selected === s.id ? 'selected' : ''}`} onClick={() => onSelect(s.id)}>
            <span className={`file-badge ${s.status === 'error' ? 'error' : ''}`}>{ext(s)}</span>
            <span className="source-tile-name">{s.name}</span>
            <span className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              {s.status === 'error' && <span className="chip chip-danger">Fout</span>}
              <span className="chip chip-accent">{s.timeDimension}</span>
              {s.purpose && <span className="chip">{s.purpose}</span>}
            </span>
            <span className="muted small">
              {formatSize(s.size)} · {formatDate(s.createdAt)}
            </span>
          </button>
        ))}
        <button className="source-tile drop-tile" onClick={() => fileInput.current?.click()}>
          <span className="drop-plus" aria-hidden="true">+</span>
          <span className="source-tile-name">Sleep bestanden hierheen</span>
          <span className="muted small">PDF (ook scans), Word, PowerPoint, Excel, Visio, BPMN, tekst, afbeeldingen en audio</span>
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        accept=".pdf,.docx,.pptx,.xlsx,.vsdx,.bpmn,.txt,.md,.csv,.json,.xml,.png,.jpg,.jpeg,.gif,.webp,.mp3,.m4a,.wav,.webm,.ogg,.mp4"
        onChange={(e) => {
          if (e.target.files?.length) setPending([...e.target.files]);
          e.target.value = '';
        }}
      />
      <div className="muted small" style={{ marginTop: 12 }}>
        Upload geen bijzondere persoonsgegevens (zoals medische gegevens) of BSN&apos;s.
      </div>

      {current && (
        <div className="drawer-backdrop" onClick={() => onSelect(null)}>
          <aside className="drawer" role="dialog" aria-label={current.name} onClick={(e) => e.stopPropagation()}>
            <button className="btn btn-ghost drawer-close" onClick={() => onSelect(null)} aria-label="Sluiten">
              ✕
            </button>
            <SourcePreview projectId={projectId} source={current} onEdit={() => setEditing({ ...current })} onDelete={() => remove(current)} onChanged={onChanged} />
          </aside>
        </div>
      )}

      {pending && (
        <Modal
          title={`${pending.length} bestand${pending.length > 1 ? 'en' : ''} toevoegen`}
          onClose={() => setPending(null)}
          footer={
            <>
              <button className="btn" onClick={() => setPending(null)}>
                Annuleren
              </button>
              <button className="btn btn-primary" onClick={upload} disabled={busy}>
                {busy ? 'Bezig…' : 'Uploaden'}
              </button>
            </>
          }
        >
          <div className="stack">
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {pending.map((f) => (
                <li key={f.name}>
                  {f.name} <span className="muted small">({formatSize(f.size)})</span>
                </li>
              ))}
            </ul>
            {pending.some(isAudio) && (
              <>
                <div className="info-box small">Opnames worden in je browser opgedeeld in stukken van 5 minuten en daarna als één bron uitgeschreven, met sprekerherkenning.</div>
                <label className="field">
                  Aantal sprekers in het gesprek (optioneel)
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={20}
                    style={{ maxWidth: 120 }}
                    value={speakerCount}
                    onChange={(e) => setSpeakerCount(e.target.value)}
                    placeholder="bijv. 3"
                  />
                  <span className="muted small">Helpt om stemmen die de herkenning opsplitst weer samen te voegen.</span>
                </label>
              </>
            )}
            {task && <TaskProgress key={task.title} title={`Opname uitschrijven: ${task.title}`} local={task.local} serverSteps={TRANSCRIBE_SERVER_STEPS} jobId={task.jobId} />}
            {progress && !task && <div className="info-box small">{progress}</div>}
            <LabelFields {...labels} onChange={setLabels} />
          </div>
        </Modal>
      )}

      {paste && (
        <Modal
          title="Plak tekst"
          onClose={() => setPaste(null)}
          wide
          footer={
            <>
              <button className="btn" onClick={() => setPaste(null)}>
                Annuleren
              </button>
              <button className="btn btn-primary" onClick={savePaste} disabled={busy || !paste.name.trim() || !paste.text.trim()}>
                Opslaan als bron
              </button>
            </>
          }
        >
          <div className="stack">
            <label className="field">
              Naam
              <input className="input" value={paste.name} onChange={(e) => setPaste({ ...paste, name: e.target.value })} />
            </label>
            <label className="field">
              Tekst
              <textarea className="input" style={{ minHeight: 220 }} value={paste.text} onChange={(e) => setPaste({ ...paste, text: e.target.value })} />
            </label>
            <LabelFields {...labels} onChange={setLabels} />
          </div>
        </Modal>
      )}

      {editing && (
        <Modal
          title="Broninformatie bewerken"
          onClose={() => setEditing(null)}
          footer={
            <>
              <button className="btn" onClick={() => setEditing(null)}>
                Annuleren
              </button>
              <button className="btn btn-primary" onClick={saveLabels}>
                Opslaan
              </button>
            </>
          }
        >
          <div className="stack">
            <label className="field">
              Naam
              <input className="input" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </label>
            <LabelFields
              timeDimension={editing.timeDimension}
              purpose={editing.purpose}
              onChange={(v) => setEditing({ ...editing, ...v })}
            />
          </div>
        </Modal>
      )}
    </section>
  );
}

function SourcePreview({
  projectId,
  source,
  onEdit,
  onDelete,
  onChanged,
}: {
  projectId: string;
  source: Source;
  onEdit: () => void;
  onDelete: () => void;
  onChanged?: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [redo, setRedo] = useState<Task | null>(null);
  const [redoError, setRedoError] = useState('');
  const load = useCallback(() => {
    setText(null);
    api<{ text: string }>(`/api/projects/${projectId}/sources/${source.id}`)
      .then((r) => setText(r.text))
      .catch(() => setText(''));
  }, [projectId, source.id]);
  useEffect(load, [load]);

  const base = `/api/projects/${projectId}/sources/${source.id}`;
  const isAudioSource = !!source.fileName && (source.mimeType.startsWith('audio/') || source.mimeType.startsWith('video/') || /\.(webm|mp3|m4a|wav|ogg|mp4)$/i.test(source.fileName));

  /** Origineel opnieuw uitschrijven (bijv. om sprekers te herkennen); vervangt de tekst van deze bron. */
  async function retranscribe() {
    const count = prompt(
      'De opname opnieuw uitschrijven? De huidige tekst van deze bron wordt vervangen; bestaande analyses blijven ongewijzigd.\n\nHoeveel personen spreken er in het gesprek? (leeg laten als je het niet weet)',
      '',
    );
    if (count === null) return;
    setRedoError('');
    const fetchStep: LocalStep = { key: 'fetch', label: 'Opname ophalen', state: 'active' };
    setRedo({ title: source.name, local: [fetchStep], jobId: null });
    try {
      const blob = await fetch(`${base}?download=1`).then((r) => {
        if (!r.ok) throw new Error('Het originele bestand kon niet worden opgehaald.');
        return r.blob();
      });
      const file = new File([blob], source.fileName!, { type: source.mimeType });
      const result = await transcribeWithProgress(
        file,
        source.name,
        setRedo,
        (parts) => {
          const form = new FormData();
          for (const p of parts) form.append('files', p);
          form.append('combineAs', source.name);
          form.append('replaceId', source.id);
          if (/^\d{1,2}$/.test(count.trim())) form.append('speakerCount', count.trim());
          return form;
        },
        `/api/projects/${projectId}/sources`,
        [{ ...fetchStep, state: 'done' }],
      );
      if (result === null) throw new Error(`${source.fileName} kon niet worden ingelezen. Sla de opname op als mp3 of wav en upload hem opnieuw.`);
      load();
      onChanged?.();
    } catch (e) {
      setRedoError((e as Error).message);
    }
    setRedo(null);
  }
  return (
    <div className="stack">
      <div className="drawer-head">
        <h2>{source.name}</h2>
      </div>
      <div className="drawer-actions">
        <button className="btn btn-sm" onClick={onEdit}>
          Labels bewerken
        </button>
        {isAudioSource && (
          <button className="btn btn-sm" onClick={retranscribe} disabled={!!redo}>
            Opnieuw uitschrijven
          </button>
        )}
        {source.fileName && (
          <a className="btn btn-sm" href={`${base}?download=1`}>
            Origineel downloaden
          </a>
        )}
        <button className="btn btn-sm btn-danger" onClick={onDelete}>
          Verwijderen
        </button>
      </div>
      {source.error && <div className={source.status === 'error' ? 'error-box' : 'warn-box'}>{source.error}</div>}
      {source.method && <div className="info-box small">{source.method}</div>}
      {redo && <TaskProgress key={redo.title} title={`Opnieuw uitschrijven: ${redo.title}`} local={redo.local} serverSteps={TRANSCRIBE_SERVER_STEPS} jobId={redo.jobId} />}
      {redoError && <div className="error-box small">{redoError}</div>}
      <dl className="meta">
        <dt>Status</dt>
        <dd>{source.status === 'ok' ? <span className="chip chip-ok">Verwerkt</span> : <span className="chip chip-danger">Fout</span>}</dd>
        <dt>Type</dt>
        <dd>{source.mimeType}</dd>
        <dt>Grootte</dt>
        <dd>
          {formatSize(source.size)} · {source.textLength.toLocaleString('nl-NL')} tekens tekst
        </dd>
        <dt>Toegevoegd</dt>
        <dd>{formatDate(source.createdAt)}</dd>
        <dt>Tijdsdimensie</dt>
        <dd>{source.timeDimension}</dd>
        <dt>Doel</dt>
        <dd>{source.purpose ?? '—'}</dd>
      </dl>
      <div>
        <h3>{isAudioSource ? 'Transcript' : 'Uitgelezen tekst'}</h3>
        {text === null ? <div className="muted">Laden…</div> : <TranscriptView
            text={text}
            audioUrl={isAudioSource ? `${base}?stream=1` : undefined}
            onSave={async (t) => {
              await api(base, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: t }) });
              setText(t);
              onChanged?.();
            }}
          />}
      </div>
    </div>
  );
}

// ---------------- Analyses ----------------

function AnalysesTab({ projectId, analyses, onChanged, onNew }: { projectId: string; analyses: AnalysisSummary[]; onChanged: () => void; onNew?: () => void }) {
  const router = useRouter();
  async function rename(a: AnalysisSummary) {
    const title = prompt('Nieuwe naam', a.title);
    if (!title?.trim()) return;
    await api(`/api/projects/${projectId}/analyses/${a.id}`, { method: 'PATCH', json: { title } });
    onChanged();
  }
  async function remove(a: AnalysisSummary) {
    if (!confirm(`Analyse "${a.title}" verwijderen?`)) return;
    await api(`/api/projects/${projectId}/analyses/${a.id}`, { method: 'DELETE' });
    onChanged();
  }
  return (
    <section id="analyses" className="project-section">
      <div className="section-head">
        <div>
          <h2>
            Analyses <span className="section-count">{analyses.length}</span>
          </h2>
          <div className="muted">Procesmodellen die uit je bronnen zijn opgebouwd.</div>
        </div>
        {onNew && (
          <button className="btn btn-primary" onClick={onNew}>
            + Nieuwe analyse
          </button>
        )}
      </div>
      {analyses.length === 0 ? (
        <div className="empty-big">
          <strong>Nog geen analyses</strong>
          <span className="muted">Voeg bronnen toe en start een analyse. De AI bouwt dan het procesmodel en controleert het tegen je bronnen.</span>
        </div>
      ) : (
        <div className="tile-grid wide">
          {analyses.map((a) => (
            <article key={a.id} className="analysis-tile">
              <a href={`/projects/${projectId}/analyses/${a.id}`} className="analysis-tile-title" onClick={(e) => (e.preventDefault(), router.push(`/projects/${projectId}/analyses/${a.id}`))}>
                {a.title}
              </a>
              <div className="muted small">
                {formatDate(a.createdAt)} · {a.primarySourceIds.length + a.contextSourceIds.length} bron(nen)
              </div>
              <dl className="stat-row">
                <div>
                  <dt>Stappen</dt>
                  <dd>{a.stepCount}</dd>
                </div>
                <div>
                  <dt>Rollen</dt>
                  <dd>{a.actorCount}</dd>
                </div>
                <div className={a.findingCount ? 'warn' : ''}>
                  <dt>Bevindingen</dt>
                  <dd>{a.findingCount}</dd>
                </div>
                {a.costUsd !== undefined && (
                  <div>
                    <dt>AI-kosten</dt>
                    <dd>≈ {formatUsd(a.costUsd)}</dd>
                  </div>
                )}
              </dl>
              <div className="row">
                <button className="btn btn-primary" onClick={() => router.push(`/projects/${projectId}/analyses/${a.id}`)}>
                  Openen
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => rename(a)}>
                  Hernoemen
                </button>
                <button className="btn btn-ghost btn-sm btn-danger" onClick={() => remove(a)}>
                  Verwijderen
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
