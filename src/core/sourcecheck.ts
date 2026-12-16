import type { ProcessFlow, ValidationIssue } from './types';

// Controleert in code (zonder AI) of de citaten bij stappen en rollen echt
// letterlijk in de bron staan. Zo vangen we verzonnen citaten af.

/** Maakt tekst vergelijkbaar: kleine letters, geen accenten, opsommingstekens en leestekens weg. */
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[“”„"'‘’`]/g, '')
    .replace(/[•·▪●◦→↓←↑–—\-_/\\|()[\]{}:;,.!?*#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Een citaat telt als gevonden als elk stuk ervan (gescheiden door "..." of "…")
 * letterlijk in de bron voorkomt, na normalisatie.
 */
export function quoteInSource(quote: string, normalizedSource: string): boolean {
  const parts = quote
    .split(/\.\.\.|…|\[\.\.\.\]/)
    .map(normalizeForMatch)
    .filter((p) => p.length > 0);
  if (parts.length === 0) return false;
  return parts.every((p) => normalizedSource.includes(p));
}

export interface SourceCoverage {
  /** Aantal activiteiten en beslispunten. */
  total: number;
  /** Met een citaat dat letterlijk in de bron staat. */
  quoted: number;
  /** Met een aanname (iets dat niet letterlijk in de bron staat). */
  assumed: number;
}

/** Zet quoteFound op stappen en rollen en geeft meldingen voor ontbrekende of onvindbare citaten. */
export function checkQuotes(flow: ProcessFlow, sourceTexts: string[]): { flow: ProcessFlow; issues: ValidationIssue[] } {
  const haystack = normalizeForMatch(sourceTexts.join('\n'));
  const issues: ValidationIssue[] = [];
  const steps = flow.steps.map((s) => {
    if (!s.sourceQuote) {
      if ((s.kind === 'task' || s.kind === 'gateway') && s.label) {
        issues.push({ level: 'warning', message: `"${s.label}" heeft geen bronverwijzing.`, stepId: s.id });
      }
      const { quoteFound: _q, ...rest } = s;
      return rest;
    }
    const found = quoteInSource(s.sourceQuote, haystack);
    if (!found) issues.push({ level: 'warning', message: `Het citaat bij "${s.label}" staat niet letterlijk in de bron.`, stepId: s.id });
    return { ...s, quoteFound: found };
  });
  const actors = flow.actors.map((a) => (a.sourceQuote ? { ...a, quoteFound: quoteInSource(a.sourceQuote, haystack) } : a));
  return { flow: { ...flow, steps, actors }, issues };
}

export function sourceCoverage(flow: ProcessFlow): SourceCoverage {
  const relevant = flow.steps.filter((s) => (s.kind === 'task' || s.kind === 'gateway') && s.label);
  return {
    total: relevant.length,
    quoted: relevant.filter((s) => s.sourceQuote && s.quoteFound).length,
    assumed: relevant.filter((s) => s.assumption).length,
  };
}
