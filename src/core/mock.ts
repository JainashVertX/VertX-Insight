import type { PromptSource } from './prompt';

/**
 * Eenvoudige generator zonder AI, zodat de app te testen is zonder API-sleutel.
 * Herkent genummerde/opsommingsregels als stappen, regels met een "?" als
 * beslispunt en "Actor: activiteit" als swimlane.
 */
export function mockFlow(sources: PromptSource[]): unknown {
  const primary = sources.filter((s) => s.role === 'primair');
  const text = (primary.length ? primary : sources).map((s) => s.text).join('\n');
  const title = primary[0]?.name.replace(/\.[a-z0-9]+$/i, '') || 'Proces';

  let lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^(\d+[.)]|[-*•])\s+/.test(l))
    .map((l) => l.replace(/^(\d+[.)]|[-*•])\s+/, ''));
  if (lines.length < 2) {
    lines = text
      .split(/(?<=[.?!])\s+/)
      .map((l) => l.trim())
      .filter((l) => l.length > 8);
  }
  lines = lines.filter((l) => l.length >= 4 && l.length <= 200).slice(0, 30);

  const actors = new Map<string, string>();
  let currentActor = 'Medewerker';
  const steps: Record<string, unknown>[] = [];
  lines.forEach((line, i) => {
    const m = line.match(/^([A-ZÀ-Ý][\p{L} /-]{1,30}):\s*(.+)$/u);
    let label = line;
    if (m) {
      currentActor = m[1].trim();
      label = m[2].trim();
    }
    actors.set(currentActor.toLowerCase(), currentActor);
    const id = `s${i + 1}`;
    const nextId = i + 1 < lines.length ? `s${i + 2}` : 'einde';
    if (label.endsWith('?')) {
      steps.push({
        id,
        kind: 'gateway',
        label,
        question: label,
        actorId: currentActor,
        sourceQuote: line,
        branches: [
          { label: 'Ja', target: nextId },
          { label: 'Nee', target: `einde-${id}` },
        ],
      });
      steps.push({ id: `einde-${id}`, kind: 'end', label: 'Afgebroken' });
    } else {
      steps.push({ id, kind: 'task', label: shorten(label), description: label, actorId: currentActor, sourceQuote: line, next: nextId });
    }
  });

  return {
    title,
    summary: `Automatisch opgebouwd zonder AI uit ${lines.length} regels van "${title}". Zet een AI-aanbieder in .env voor een echte analyse.`,
    actors: [...actors.values()].map((name) => ({ id: name, name })),
    steps: [
      { id: 'start', kind: 'start', label: 'Start', next: steps[0]?.id ?? 'einde' },
      ...steps,
      { id: 'einde', kind: 'end', label: 'Proces afgerond' },
    ],
    findings: [
      {
        type: 'open_vraag',
        title: 'Gegenereerd zonder AI',
        description: 'Dit model is met de testmodus gemaakt. Rollen, beslispunten en bevindingen zijn daarom zeer beperkt.',
      },
    ],
  };
}

function shorten(s: string) {
  const clean = s.replace(/[.;:]+$/, '');
  return clean.length > 60 ? `${clean.slice(0, 57)}…` : clean;
}
