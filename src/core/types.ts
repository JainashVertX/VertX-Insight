// Het tussenmodel ("Flow") dat de AI genereert en dat gebruikers kunnen bewerken.
// Uit dit model wordt het BPMN-diagram berekend. Houd het model bewust simpel:
// het moet voor een taalmodel makkelijk te produceren zijn en voor mensen
// makkelijk te controleren.

export type StepKind = 'start' | 'task' | 'gateway' | 'end';
export type GatewayType = 'exclusive' | 'parallel';

/** Waar in de bron iets op gebaseerd is. */
export interface SourceRef {
  /** Letterlijk citaat uit de bron. */
  sourceQuote?: string;
  /** Wat niet letterlijk in de bron staat maar is aangenomen (bijv. de rol). Leeg = volledig uit de bron. */
  assumption?: string;
  /** Door de app gezet: is het citaat letterlijk in de bron teruggevonden? */
  quoteFound?: boolean;
}

export interface Actor extends SourceRef {
  id: string;
  name: string;
  description?: string;
  external?: boolean;
}

export interface Branch {
  label: string;
  target: string; // id van de stap waar deze tak naartoe gaat
}

export interface Step extends SourceRef {
  id: string;
  kind: StepKind;
  label: string;
  actorId?: string;
  description?: string;
  /** Alleen voor gateways. */
  gatewayType?: GatewayType;
  /** Alleen voor gateways: de beslisvraag. */
  question?: string;
  /** Voor start en task: de volgende stap. */
  next?: string;
  /** Alleen voor taken: deze activiteit stuurt een bericht naar deze (externe) actor. */
  sendsTo?: string;
  /** Alleen voor gateways. */
  branches?: Branch[];
}

export type FindingType =
  | 'knelpunt'
  | 'uitzondering'
  | 'open_vraag'
  // uit de broncontrole:
  | 'ontbreekt' // staat in de bron, niet in het model
  | 'niet_in_bron' // staat in het model, niet in de bron
  | 'afwijking'; // volgorde, rol of beslissing wijkt af van de bron

export interface Finding {
  id: string;
  type: FindingType;
  title: string;
  description: string;
  stepId?: string;
  /** Letterlijk citaat uit een bron. Leeg = door de AI afgeleid. */
  sourceQuote?: string;
  impact?: 'hoog' | 'normaal';
  status?: 'open' | 'relevant' | 'irrelevant' | 'opgelost';
  /** Door de gebruiker geschreven oplossing (om door de AI te laten doorvoeren). */
  solution?: string;
  /** analyse = bij het modelleren gevonden, broncontrole = bij de controle tegen de bron. */
  origin?: 'analyse' | 'broncontrole';
}

export interface ProcessFlow {
  title: string;
  summary: string;
  actors: Actor[];
  steps: Step[];
  findings: Finding[];
}

export interface ValidationIssue {
  level: 'error' | 'warning';
  message: string;
  stepId?: string;
}
