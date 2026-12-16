import type { ProcessFlow } from './types';

// Eén neutrale weergave van een analyse, gebruikt door de Word-, PowerPoint- en Excel-export.

export const FINDING_LABEL: Record<string, string> = {
  knelpunt: 'Knelpunt',
  uitzondering: 'Uitzondering',
  open_vraag: 'Open vraag',
  ontbreekt: 'Ontbreekt in model',
  niet_in_bron: 'Niet in bron',
  afwijking: 'Wijkt af van bron',
};

export interface ReportStep {
  nr: string;
  kind: 'Start' | 'Activiteit' | 'Beslispunt' | 'Parallel' | 'Einde';
  label: string;
  role: string;
  description: string;
  /** Vervolg, bijv. "03 Aanvraag toetsen" of per tak "Ja → 04 …". */
  next: string[];
  sourceQuote: string;
  quoteFound?: boolean;
  assumption: string;
}

export interface ReportFinding {
  type: string;
  title: string;
  description: string;
  step: string;
  status: string;
  impact: string;
  solution: string;
  origin: string;
}

export interface Report {
  title: string;
  summary: string;
  meta: string;
  actors: { name: string; description: string; external: boolean; steps: number }[];
  steps: ReportStep[];
  findings: ReportFinding[];
}

export function buildReport(flow: ProcessFlow, meta = ''): Report {
  const nr = (id?: string) => {
    const i = flow.steps.findIndex((s) => s.id === id);
    return i === -1 ? '?' : String(i + 1).padStart(2, '0');
  };
  const ref = (id?: string) => {
    const s = flow.steps.find((x) => x.id === id);
    return s ? `${nr(id)} ${s.kind === 'end' ? `Einde: ${s.label}` : s.label || s.question || ''}`.trim() : '?';
  };
  const actor = (id?: string) => flow.actors.find((a) => a.id === id)?.name ?? '';
  return {
    title: flow.title,
    summary: flow.summary,
    meta,
    actors: flow.actors.map((a) => ({
      name: a.name,
      description: a.description ?? '',
      external: !!a.external,
      steps: flow.steps.filter((s) => s.actorId === a.id && (s.kind === 'task' || s.kind === 'gateway')).length,
    })),
    steps: flow.steps.map((s, i) => ({
      nr: String(i + 1).padStart(2, '0'),
      kind: s.kind === 'start' ? 'Start' : s.kind === 'end' ? 'Einde' : s.kind === 'task' ? 'Activiteit' : s.gatewayType === 'parallel' ? 'Parallel' : 'Beslispunt',
      label: s.kind === 'gateway' ? s.question || s.label : s.label,
      role: actor(s.actorId),
      description: s.description ?? '',
      next: s.kind === 'gateway' ? (s.branches ?? []).map((b) => `${b.label || '(geen label)'} → ${ref(b.target)}`) : s.next ? [ref(s.next)] : [],
      sourceQuote: s.sourceQuote ?? '',
      quoteFound: s.quoteFound,
      assumption: s.assumption ?? '',
    })),
    findings: flow.findings
      .filter((f) => f.status !== 'irrelevant')
      .map((f) => ({
        type: FINDING_LABEL[f.type] ?? f.type,
        title: f.title,
        description: f.description,
        step: f.stepId ? ref(f.stepId) : '',
        status: f.status ?? 'open',
        impact: f.impact ?? 'normaal',
        solution: f.solution ?? '',
        origin: f.origin === 'broncontrole' ? 'Broncontrole' : 'Analyse',
      })),
  };
}

export function xmlEscape(s: string): string {
  // ook tekens die in XML 1.0 niet zijn toegestaan weghalen
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Afbeelding voor in de export: PNG-bytes plus afmetingen in pixels. */
export interface ReportImage {
  png: Uint8Array;
  width: number;
  height: number;
}
