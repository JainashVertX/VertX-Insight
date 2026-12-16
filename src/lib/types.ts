import type { ProcessFlow, ValidationIssue } from '@/core';

export const TIME_DIMENSIONS = ['Huidig', 'Gewenst', 'Andere'] as const;
export type TimeDimension = (typeof TIME_DIMENSIONS)[number];

export const PURPOSES = [
  'Procesbeschrijving',
  'Proces interview/gesprek',
  'Process mining rapport',
  'Systeem/technische context',
  'Referentieframework',
  'Norm / standaard',
  'Achtergrond bron',
  'Andere classificatie',
] as const;

export interface Project {
  id: string;
  name: string;
  workspaceId?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Source {
  id: string;
  projectId: string;
  name: string;
  fileName?: string; // origineel bestand, leeg bij geplakte tekst
  mimeType: string;
  size: number;
  timeDimension: TimeDimension;
  purpose?: string;
  status: 'ok' | 'error';
  error?: string;
  /** Hoe de tekst verkregen is, bijv. "Afbeelding uitgelezen door AI". */
  method?: string;
  textLength: number;
  createdAt: string;
}

export interface Analysis {
  id: string;
  projectId: string;
  title: string;
  status: 'done' | 'error';
  error?: string;
  createdAt: string;
  updatedAt: string;
  language: string;
  instruction?: string;
  provider: string;
  primarySourceIds: string[];
  contextSourceIds: string[];
  flow: ProcessFlow;
  issues: ValidationIssue[];
  bpmnXml: string;
  /** Wanneer de Flow voor het laatst gewijzigd is. */
  flowUpdatedAt: string;
  /** Uit welke Flow-versie het huidige model gegenereerd is. */
  modelGeneratedFrom: string;
  /** AI-verbruik van de generatie (en broncontrole). */
  usage?: UsageEntry[];
}

export interface UsageEntry {
  at: string;
  purpose: string;
  model: string;
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  costUsd?: number;
}

export type AnalysisSummary = Omit<Analysis, 'flow' | 'issues' | 'bpmnXml' | 'usage'> & {
  costUsd?: number;
  stepCount: number;
  actorCount: number;
  findingCount: number;
};

export interface AnalysisVersion {
  id: string;
  createdAt: string;
  author: string;
  note: string;
  flow: ProcessFlow;
  bpmnXml: string;
}

export type VersionSummary = Omit<AnalysisVersion, 'flow' | 'bpmnXml'> & { changes: string };

export interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  mode: 'vraag' | 'challenger' | 'agent';
  content: string;
  createdAt: string;
  author?: string;
  /** AI-verbruik van dit antwoord. */
  usage?: UsageEntry[];
  /** Alleen bij de agent: voorgestelde wijziging van de Flow. */
  proposal?: {
    flow: ProcessFlow;
    changes: { kind: string; what: string; label: string; details?: string[] }[];
    status: 'voorgesteld' | 'toegepast' | 'afgewezen';
    findingIds?: string[];
  };
}

// ---------- Voortgang van lange taken ----------

export interface JobStep {
  key: string;
  label: string;
  state: 'pending' | 'active' | 'done' | 'skipped';
  startedAt?: number;
}

export interface JobProgress {
  steps: JobStep[];
  /** Voortgang binnen de actieve stap (0–1), als die te bepalen is. */
  fraction?: number;
  detail?: string;
  startedAt: number;
  updatedAt: number;
  finished: boolean;
  error?: string;
}

// ---------- Procesbeheer (proceshuis en bibliotheek) ----------

export const LIBRARY_TYPES = ['rol', 'extern', 'afdeling', 'systeem', 'document', 'risico', 'maatregel', 'kpi'] as const;
export type LibraryType = (typeof LIBRARY_TYPES)[number];
export const LIBRARY_LABELS: Record<LibraryType, { one: string; many: string }> = {
  rol: { one: 'Rol', many: 'Rollen' },
  extern: { one: 'Externe partij', many: 'Externe partijen' },
  afdeling: { one: 'Afdeling', many: 'Afdelingen' },
  systeem: { one: 'Systeem', many: 'Systemen' },
  document: { one: 'Document', many: 'Documenten' },
  risico: { one: 'Risico', many: 'Risico’s' },
  maatregel: { one: 'Beheersmaatregel', many: 'Beheersmaatregelen' },
  kpi: { one: 'KPI', many: 'KPI’s' },
};

/** Een object in de centrale bibliotheek, hergebruikt in alle processen. */
export interface LibraryObject {
  id: string;
  type: LibraryType;
  name: string;
  description?: string;
  /** Andere namen waaronder dit object in modellen voorkomt (voor automatisch koppelen). */
  aliases?: string[];
  createdAt: string;
  updatedAt: string;
}

export const PROCESS_CATEGORIES = ['besturend', 'primair', 'ondersteunend'] as const;
export type ProcessCategory = (typeof PROCESS_CATEGORIES)[number];

/** Koppelingen van een procesplaat met de bibliotheek en met subprocessen. */
export interface ProcessLinks {
  /** Lane (actor-id in de flow) → bibliotheekobject (rol, externe partij of afdeling). */
  actors: Record<string, string>;
  /** Stap-id → gekoppelde bibliotheekobjecten (systemen, documenten …). */
  stepObjects: Record<string, string[]>;
  /** Stap-id → proces in het proceshuis dat deze stap uitwerkt (doorklikken). */
  subprocesses: Record<string, string>;
}

export interface ProcessModel {
  flow: ProcessFlow;
  bpmnXml: string;
  version: number;
  transferredAt: string;
  transferredBy: string;
  note?: string;
  source?: { projectId: string; analysisId: string; projectName: string; analysisTitle: string; analysisUpdatedAt: string };
  /** De plaat is na het overzetten in procesbeheer zelf bewerkt. */
  editedHere?: boolean;
}

/** Een proces (of procesgroep) in het proceshuis. */
export interface ManagedProcess {
  id: string;
  parentId: string | null;
  order: number;
  name: string;
  description?: string;
  /** Alleen op het bovenste niveau: plek in het proceshuis. */
  category?: ProcessCategory;
  model?: ProcessModel;
  links: ProcessLinks;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  /** Levenscyclus: concept → review → vastgesteld (gepubliceerd). Ontbreekt = concept. */
  status?: ProcessStatus;
  owner?: { id: string; name: string };
  /** Datum (JJJJ-MM-DD) waarop het proces opnieuw bekeken moet worden. */
  reviewDate?: string;
  review?: { requestedBy: string; requestedById: string; requestedAt: string; reviewer?: { id: string; name: string }; note?: string };
  lastDecision?: { decision: 'goedgekeurd' | 'afgekeurd' | 'ingetrokken'; by: string; at: string; note?: string };
  /** Wat lezers zien: de laatst vastgestelde versie. */
  published?: PublishedProcess;
  /** Er zijn wijzigingen ten opzichte van de gepubliceerde versie. */
  changedSincePublish?: boolean;
  /** Toelichting per stap (opgemaakte tekst). */
  stepNotes?: Record<string, string>;
}

export type ProcessStatus = 'concept' | 'review' | 'vastgesteld';

export interface PublishedProcess {
  number: number;
  at: string;
  by: string;
  name: string;
  description?: string;
  model?: ProcessModel;
  links: ProcessLinks;
  relations: Relation[];
  stepNotes?: Record<string, string>;
}

export type ProcessSummary = Omit<ManagedProcess, 'model' | 'links' | 'published' | 'review' | 'stepNotes'> & {
  published?: { number: number; at: string; by: string };
  review?: ManagedProcess['review'];
  hasModel: boolean;
  version?: number;
  source?: ProcessModel['source'];
  stepCount?: number;
  diagramEditedHere?: boolean;
};

export interface ProcessVersion {
  version: number;
  at: string;
  by: string;
  note?: string;
  flow: ProcessFlow;
  bpmnXml: string;
  links: ProcessLinks;
  source?: ProcessModel['source'];
}

/** Waar een bibliotheekobject gebruikt wordt. */
export interface ObjectUsage {
  processId: string;
  processName: string;
  as: 'lane' | 'stap';
  steps: { id: string; label: string }[];
  relations?: { category: RelationCategory; characteristic?: string; stepId?: string }[];
}

// ---------- Voorpagina's (portaal per klantomgeving) ----------

/** Waar een tegel of menu-item naartoe leidt. */
export type PortalLink =
  | { kind: 'proces'; id: string }
  | { kind: 'pagina'; id: string }
  | { kind: 'bibliotheek'; type: LibraryType }
  | { kind: 'url'; url: string };

export interface PortalTile {
  id: string;
  title: string;
  subtitle?: string;
  icon?: string;
  /** 'auto' = de subprocessen van het gekoppelde proces (blijft actueel); of een eigen lijst. */
  bullets?: 'auto' | string[];
  link?: PortalLink;
}

export type PortalBlock =
  | { id: string; type: 'kop'; title: string; subtitle?: string; showLogo?: boolean; align?: 'links' | 'midden' }
  | { id: string; type: 'tegels'; title?: string; subtitle?: string; variant?: 'kaart' | 'pictogram' | 'compact'; tone?: 'licht' | 'kleur'; tiles: PortalTile[] }
  | { id: string; type: 'keten'; title?: string; subtitle?: string; tiles: PortalTile[] }
  | { id: string; type: 'menu'; title?: string; items: { id: string; label: string; icon?: string; link?: PortalLink }[] }
  | { id: string; type: 'tekst'; title?: string; text: string };

export type PortalBlockType = PortalBlock['type'];

export interface PortalPage {
  id: string;
  title: string;
  isHome?: boolean;
  /** Menu-blokken links naast de inhoud (zoals een zijmenu) of als balk erboven. */
  menuPosition?: 'links' | 'boven';
  blocks: PortalBlock[];
  updatedAt: string;
  updatedBy: string;
}

export interface PortalTheme {
  /** Logo als data-URL (png/jpg/svg), max. ~300 kB. */
  logo?: string;
  primary: string;
  accent: string;
  /** Achtergrond van de pagina. */
  surface: 'wit' | 'licht' | 'getint';
  corners: 'rond' | 'strak';
  font: 'modern' | 'klassiek' | 'zakelijk';
}

export interface Portal {
  theme: PortalTheme;
  pages: PortalPage[];
}

export const DEFAULT_THEME: PortalTheme = { primary: '#293373', accent: '#4dd43d', surface: 'licht', corners: 'rond', font: 'modern' };

// ---------- Relaties ----------

export const RELATION_CATEGORIES = {
  raci: { label: 'RACI', types: ['rol', 'afdeling', 'extern'], characteristics: ['R', 'A', 'C', 'I'] },
  input: { label: 'Input', types: ['document', 'systeem'] },
  output: { label: 'Output', types: ['document'] },
  ondersteunt: { label: 'Ondersteund door', types: ['systeem'] },
  risico: { label: 'Risico', types: ['risico'] },
  maatregel: { label: 'Beheersmaatregel', types: ['maatregel'] },
  kpi: { label: 'KPI', types: ['kpi'] },
  gerelateerd: { label: 'Gerelateerd', types: ['rol', 'extern', 'afdeling', 'systeem', 'document', 'risico', 'maatregel', 'kpi'] },
} as const satisfies Record<string, { label: string; types: readonly LibraryType[]; characteristics?: readonly string[] }>;
export type RelationCategory = keyof typeof RELATION_CATEGORIES | 'beheerst';

export const RACI_LABELS: Record<string, string> = {
  R: 'Responsible: voert uit',
  A: 'Accountable: eindverantwoordelijk',
  C: 'Consulted: wordt geraadpleegd',
  I: 'Informed: wordt geïnformeerd',
};

/**
 * Een relatie tussen een bibliotheekobject en een proces (eventueel één stap daarin), of tussen twee objecten
 * (bijv. risico "beheerst door" maatregel).
 */
export interface Relation {
  id: string;
  category: RelationCategory;
  objectId: string;
  processId?: string;
  stepId?: string;
  otherObjectId?: string;
  /** Bijv. R, A, C of I bij RACI. */
  characteristic?: string;
  note?: string;
  createdAt: string;
  createdBy: string;
}

// ---------- Geschiedenis en prullenbak ----------

export interface HistoryEntry {
  at: string;
  by: string;
  action: string;
  kind: 'proces' | 'object' | 'relatie' | 'voorpagina';
  id: string;
  name: string;
  /** Proces waar het bij hoort (voor de geschiedenis per proces). */
  processId?: string;
  detail?: string;
}

export interface TrashItem {
  id: string;
  kind: 'proces' | 'object';
  name: string;
  deletedAt: string;
  deletedBy: string;
}
