'use client';

import { useEffect, useRef, useState } from 'react';
import type { JobProgress, JobStep } from '@/lib/types';

// Voortgangsscherm voor lange taken (uitschrijven, modelleren).
// Combineert stappen in de browser (audio inlezen, opdelen, uploaden) met stappen op de server, die elke seconde
// worden opgevraagd via /api/progress/<jobId>.

export interface LocalStep {
  key: string;
  label: string;
  state: JobStep['state'];
  /** 0–1 binnen deze stap (bijv. uploadpercentage). */
  fraction?: number;
  detail?: string;
}

/** Relatief gewicht per stap voor de totale balk: het uitschrijven en modelleren zelf duren verreweg het langst. */
const WEIGHT: Record<string, number> = {
  decode: 1,
  split: 1,
  upload: 2,
  transcribe: 20,
  speakers: 3,
  read: 1,
  generate: 20,
  verify: 6,
  save: 1,
};

export const newJobId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `job-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

/** Vraagt elke seconde de voortgang op zolang `jobId` gezet is. */
export function useJobProgress(jobId: string | null) {
  const [progress, setProgress] = useState<JobProgress | null>(null);
  useEffect(() => {
    setProgress(null);
    if (!jobId) return;
    let stop = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/progress/${jobId}`, { cache: 'no-store' });
        if (res.ok && !stop) {
          const data = (await res.json()) as JobProgress | null;
          if (data) setProgress(data);
        }
      } catch {
        /* volgende keer opnieuw */
      }
    };
    poll();
    const t = setInterval(poll, 1000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [jobId]);
  return progress;
}

export function TaskProgress({
  title,
  local = [],
  serverSteps,
  jobId,
  note,
}: {
  title: string;
  local?: LocalStep[];
  /** Stappen die de server gaat doen; worden getoond als "wachtend" tot de server ze meldt. */
  serverSteps: { key: string; label: string }[];
  jobId: string | null;
  note?: string;
}) {
  const progress = useJobProgress(jobId);
  const started = useRef(Date.now());
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const serverActive = !!progress;
  const steps: LocalStep[] = [
    ...local.map((s) => (serverActive && s.state !== 'skipped' ? { ...s, state: 'done' as const } : s)),
    ...serverSteps.map((s) => {
      const p = progress?.steps.find((x) => x.key === s.key);
      return {
        key: s.key,
        label: p?.label ?? s.label,
        state: p?.state ?? 'pending',
        fraction: p?.state === 'active' ? progress?.fraction : undefined,
        detail: p?.state === 'active' ? progress?.detail : undefined,
      };
    }),
  ];
  // Wachten de lokale stappen al en is er nog niets van de server: eerste serverstap als actief tonen.
  if (!serverActive && local.length && local.every((s) => s.state === 'done' || s.state === 'skipped')) {
    const first = steps.find((s) => s.state === 'pending');
    if (first) first.state = 'active';
  }

  const total = steps.reduce((t, s) => t + (s.state === 'skipped' ? 0 : WEIGHT[s.key] ?? 1), 0) || 1;
  const done = steps.reduce((t, s) => {
    const w = WEIGHT[s.key] ?? 1;
    if (s.state === 'done') return t + w;
    if (s.state === 'active') return t + w * (s.fraction ?? 0.05);
    return t;
  }, 0);
  const pct = Math.max(2, Math.min(100, Math.round((done / total) * 100)));
  const secs = Math.round((Date.now() - started.current) / 1000);
  const elapsed = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const active = steps.find((s) => s.state === 'active');

  return (
    <div className="task-progress" role="status" aria-live="polite">
      <div className="task-progress-head">
        <span className="task-progress-title">{title}</span>
        <span className="muted small">
          {pct}% · {elapsed}
        </span>
      </div>
      <div className="task-progress-bar">
        <div style={{ width: `${pct}%` }} />
      </div>
      <ol className="task-steps">
        {steps.map((s) => (
          <li key={s.key} className={`task-step ${s.state}`}>
            <span className="task-step-icon" aria-hidden>
              {s.state === 'done' ? '✓' : s.state === 'skipped' ? '–' : s.state === 'active' ? <span className="spinner" /> : ''}
            </span>
            <span className="grow">
              {s.label}
              {s.state === 'active' && s.detail && <span className="muted small"> — {s.detail}</span>}
              {s.state === 'skipped' && <span className="muted small"> (overgeslagen)</span>}
            </span>
            {s.state === 'active' && s.fraction !== undefined && <span className="muted small">{Math.round(s.fraction * 100)}%</span>}
          </li>
        ))}
      </ol>
      {(note || active) && <div className="muted small">{note ?? 'Je kunt dit venster open laten; het resultaat verschijnt vanzelf.'}</div>}
    </div>
  );
}

/** POST met FormData en uploadvoortgang (fetch kan geen uploadvoortgang geven). Geeft de JSON terug zoals api(). */
export function postForm<T>(url: string, form: FormData, onUpload?: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onUpload?.(e.loaded / e.total);
    xhr.upload.onload = () => onUpload?.(1);
    xhr.onerror = () => reject(new Error('De verbinding met de server werd verbroken.'));
    xhr.onload = () => {
      if (xhr.status === 401 && !location.pathname.startsWith('/login')) location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
      let data: { error?: string } | null = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        /* geen JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else reject(new Error(data?.error ?? `Fout ${xhr.status}`));
    };
    xhr.send(form);
  });
}
