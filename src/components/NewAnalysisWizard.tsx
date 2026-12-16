'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { newJobId, TaskProgress } from '@/components/TaskProgress';

const ANALYSIS_STEPS = [
  { key: 'read', label: 'Bronnen lezen' },
  { key: 'generate', label: 'Proces modelleren' },
  { key: 'verify', label: 'Model controleren tegen de bron' },
  { key: 'save', label: 'Procesplaat tekenen en opslaan' },
];
import type { Source } from '@/lib/types';
import { Modal } from './Modal';

const LANGUAGES = ['Nederlands', 'Engels', 'Duits', 'Frans'];
const MAX_PRIMARY = 5;

export function NewAnalysisWizard({
  projectId,
  sources,
  onClose,
  onCreated,
}: {
  projectId: string;
  sources: Source[];
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const usable = sources.filter((s) => s.status === 'ok' && s.textLength > 0);
  const [step, setStep] = useState(0);
  const [primary, setPrimary] = useState<string[]>([]);
  const [context, setContext] = useState<string[]>([]);
  const [language, setLanguage] = useState('Nederlands');
  const [instruction, setInstruction] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const toggle = (list: string[], set: (v: string[]) => void, id: string, max = Infinity) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : list.length < max ? [...list, id] : list);

  async function start() {
    setBusy(true);
    setError('');
    const job = newJobId();
    setJobId(job);
    try {
      const { id } = await api<{ id: string }>(`/api/projects/${projectId}/analyses`, {
        method: 'POST',
        json: { jobId: job, primarySourceIds: primary, contextSourceIds: context, language, instruction: instruction || undefined, title: title || undefined },
      });
      onCreated(id);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setJobId(null);
    }
  }

  const steps = ['Primaire bronnen', 'Contextbronnen', 'Instellingen'];
  const list = (selected: string[], onToggle: (id: string) => void, exclude: string[] = []) => (
    <div className="panel list" style={{ maxHeight: 380, overflow: 'auto' }}>
      {usable
        .filter((s) => !exclude.includes(s.id))
        .map((s) => (
          <label key={s.id} className={`list-item ${selected.includes(s.id) ? 'selected' : ''}`}>
            <input type="checkbox" checked={selected.includes(s.id)} onChange={() => onToggle(s.id)} />
            <div className="grow">
              <div>{s.name}</div>
              <div className="muted small">
                {s.timeDimension}
                {s.purpose ? ` · ${s.purpose}` : ''} · {Math.round(s.textLength / 1000)}k tekens
              </div>
            </div>
          </label>
        ))}
      {usable.length === 0 && <div className="empty">Upload eerst een bron met leesbare tekst.</div>}
    </div>
  );

  return (
    <Modal
      title={steps[step]}
      onClose={busy ? () => {} : onClose}
      wide
      footer={
        <>
          {step > 0 && (
            <button className="btn" onClick={() => setStep(step - 1)} disabled={busy}>
              Vorige
            </button>
          )}
          {step < 2 ? (
            <button className="btn btn-primary" onClick={() => setStep(step + 1)} disabled={step === 0 && primary.length === 0}>
              Doorgaan
            </button>
          ) : (
            <button className="btn btn-primary" onClick={start} disabled={busy}>
              {busy ? 'Bezig met analyseren…' : 'Analyse starten'}
            </button>
          )}
        </>
      }
    >
      <div className="progress" style={{ marginBottom: 16 }}>
        <div style={{ width: `${((step + 1) / steps.length) * 100}%` }} />
      </div>
      {step === 0 && (
        <div className="stack">
          <div className="muted">
            Kies de bronnen die het proces beschrijven ({primary.length} van {MAX_PRIMARY} geselecteerd).
          </div>
          {list(primary, (id) => toggle(primary, setPrimary, id, MAX_PRIMARY))}
        </div>
      )}
      {step === 1 && (
        <div className="stack">
          <div className="muted">Optioneel: bronnen die alleen als achtergrond dienen, zoals normen of een referentieframework.</div>
          {list(context, (id) => toggle(context, setContext, id), primary)}
        </div>
      )}
      {step === 2 && (
        <div className="stack">
          <label className="field">
            Sjabloon
            <select className="input" disabled>
              <option>BPMN 2.0 — Business Process Model and Notation</option>
            </select>
          </label>
          <label className="field">
            Uitvoertaal
            <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
              {LANGUAGES.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Naam van de analyse <span className="muted small">(optioneel, anders kiest de AI)</span>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field">
            Extra instructie <span className="muted small">(optioneel)</span>
            <textarea
              className="input"
              style={{ minHeight: 80 }}
              placeholder='Bijv. "Modelleer alleen de gewenste situatie (SOLL)" of "Gebruik maximaal 4 swimlanes".'
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
            />
          </label>
          {busy && (
            <TaskProgress
              title="Analyse maken"
              serverSteps={ANALYSIS_STEPS}
              jobId={jobId}
              note="De AI leest de bronnen en bouwt het model; dit duurt meestal een paar minuten. Het model opent vanzelf als het klaar is."
            />
          )}
          {error && <div className="error-box">{error}</div>}
        </div>
      )}
    </Modal>
  );
}
