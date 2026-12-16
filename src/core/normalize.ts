import type {
  Actor,
  Branch,
  Finding,
  FindingType,
  ProcessFlow,
  Step,
  StepKind,
  ValidationIssue,
} from './types';

/**
 * Maakt van (mogelijk rommelige) AI-output een geldig ProcessFlow-object en
 * repareert wat automatisch te repareren is. Alles wat gerepareerd of verdacht
 * is, komt terug als issue zodat de gebruiker het kan controleren.
 *
 * De functie is idempotent: een al geldige flow komt ongewijzigd terug.
 */
export function normalizeFlow(raw: unknown): { flow: ProcessFlow; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  const obj = isRecord(raw) ? raw : {};

  const title = str(obj.title) || 'Naamloos proces';
  const summary = str(obj.summary);

  // ---- Actoren ----
  const actors: Actor[] = [];
  const actorIds = new Set<string>();
  for (const a of arr(obj.actors)) {
    if (!isRecord(a)) continue;
    const name = str(a.name) || str(a.id);
    if (!name) continue;
    const id = uniqueId(slug(str(a.id) || name, 'actor'), actorIds);
    actors.push({
      id,
      name,
      description: str(a.description) || undefined,
      external: a.external === true || undefined,
      ...sourceRef(a),
    });
  }
  // Ook naar actoren verwijzen op naam toestaan (taalmodellen doen dat graag).
  const actorByName = new Map(actors.map((a) => [a.name.toLowerCase(), a.id]));
  const resolveActor = (ref: string): string | undefined => {
    if (!ref) return undefined;
    if (actorIds.has(ref)) return ref;
    return actorByName.get(ref.toLowerCase()) ?? (actorIds.has(slug(ref, '')) ? slug(ref, '') : undefined);
  };

  // ---- Stappen: eerst id's vastleggen ----
  const rawSteps = arr(obj.steps).filter(isRecord);
  const stepIds = new Set<string>();
  const idMap = new Map<string, string>(); // origineel id -> genormaliseerd id
  const steps: Step[] = rawSteps.map((s, i) => {
    const original = str(s.id) || `stap-${i + 1}`;
    const id = uniqueId(slug(original, 'stap'), stepIds);
    if (!idMap.has(original)) idMap.set(original, id);
    return {
      id,
      kind: toKind(s.kind ?? s.type),
      label: str(s.label) || str(s.name) || str(s.question) || (toKind(s.kind ?? s.type) === 'gateway' ? '' : 'Naamloze stap'),
      actorId: undefined,
      description: str(s.description) || undefined,
      gatewayType:
        s.gatewayType === 'parallel' || str(s.kind ?? s.type).toLowerCase() === 'parallelgateway' ? 'parallel' : undefined,
      question: str(s.question) || undefined,
      ...sourceRef(s),
      next: str(s.next) || undefined,
      branches: arr(s.branches)
        .filter(isRecord)
        .map((b): Branch => ({ label: str(b.label), target: str(b.target) })),
      // tijdelijk bewaren voor actorresolutie
      ...({ _actor: str(s.actorId) || str(s.actor), _sendsTo: str(s.sendsTo) } as object),
    } as Step;
  });

  const resolveStep = (ref: string | undefined): string | undefined => {
    if (!ref) return undefined;
    if (stepIds.has(ref)) return ref;
    return idMap.get(ref) ?? (stepIds.has(slug(ref, '')) ? slug(ref, '') : undefined);
  };

  // ---- Actoren aan stappen koppelen ----
  for (const step of steps) {
    const ref = (step as unknown as { _actor?: string })._actor ?? '';
    delete (step as unknown as { _actor?: string })._actor;
    const sendsRef = (step as unknown as { _sendsTo?: string })._sendsTo ?? '';
    delete (step as unknown as { _sendsTo?: string })._sendsTo;
    if (sendsRef && step.kind === 'task') {
      let target = resolveActor(sendsRef);
      if (!target) {
        target = uniqueId(slug(sendsRef, 'actor'), actorIds);
        actors.push({ id: target, name: sendsRef, external: true });
        actorByName.set(sendsRef.toLowerCase(), target);
      }
      step.sendsTo = target;
    }
    let actorId = resolveActor(ref);
    if (!actorId && ref && (step.kind === 'task' || step.kind === 'gateway')) {
      // Onbekende actor: maak hem aan in plaats van informatie weg te gooien.
      actorId = uniqueId(slug(ref, 'actor'), actorIds);
      actors.push({ id: actorId, name: ref });
      actorByName.set(ref.toLowerCase(), actorId);
      issues.push({ level: 'warning', message: `Actor "${ref}" stond niet in de actorenlijst en is toegevoegd.`, stepId: step.id });
    }
    step.actorId = actorId;
  }
  if (actors.length === 0) {
    const id = uniqueId('actor', actorIds);
    actors.push({ id, name: 'Medewerker' });
    issues.push({ level: 'warning', message: 'Er waren geen actoren; standaardactor "Medewerker" toegevoegd.' });
  }
  const defaultActor = actors.find((a) => !a.external) ?? actors[0];
  for (const step of steps) {
    if (step.kind === 'task' && !step.actorId) {
      step.actorId = defaultActor.id;
      issues.push({ level: 'warning', message: `Stap "${step.label}" had geen actor; toegewezen aan ${defaultActor.name}.`, stepId: step.id });
    }
  }

  // ---- Een eindstap die we kunnen gebruiken om losse eindjes aan te koppelen ----
  let fallbackEnd: Step | undefined;
  const getFallbackEnd = (): Step => {
    if (!fallbackEnd) {
      fallbackEnd = { id: uniqueId('einde', stepIds), kind: 'end', label: 'Proces beëindigd' };
      steps.push(fallbackEnd);
    }
    return fallbackEnd;
  };

  // ---- Verbindingen controleren en repareren ----
  const snapshot = [...steps];
  snapshot.forEach((step, index) => {
    const following = snapshot[index + 1];
    if (step.kind === 'end') {
      step.next = undefined;
      step.branches = undefined;
      step.gatewayType = undefined;
      return;
    }
    if (step.kind === 'gateway') {
      step.next = undefined;
      step.gatewayType = step.gatewayType ?? 'exclusive';
      const branches: Branch[] = [];
      for (const b of step.branches ?? []) {
        const target = resolveStep(b.target);
        if (!target) {
          issues.push({ level: 'warning', message: `Tak "${b.label || '(zonder label)'}" van "${step.label}" verwijst naar onbekende stap "${b.target}"; gekoppeld aan een eindstap.`, stepId: step.id });
          branches.push({ label: b.label, target: getFallbackEnd().id });
        } else if (target === step.id) {
          issues.push({ level: 'warning', message: `Tak van "${step.label}" verwees naar zichzelf en is verwijderd.`, stepId: step.id });
        } else {
          branches.push({ label: b.label, target });
        }
      }
      // Takken naar dezelfde stap samenvoegen ("A / B"); bij een exclusieve keuze zijn dat geen echte alternatieven.
      if (step.gatewayType !== 'parallel') {
        for (let i = branches.length - 1; i > 0; i--) {
          const j = branches.findIndex((x, k) => k < i && x.target === branches[i].target);
          if (j === -1) continue;
          const labels = [branches[j].label, branches[i].label].filter(Boolean);
          branches[j] = { label: labels.join(' / '), target: branches[j].target };
          branches.splice(i, 1);
          issues.push({ level: 'warning', message: `Beslispunt "${step.label || step.id}": takken naar dezelfde stap samengevoegd (${labels.join(' / ')}).`, stepId: step.id });
        }
      }
      if (branches.length === 0) {
        const target = following?.id ?? getFallbackEnd().id;
        branches.push({ label: '', target });
        issues.push({ level: 'error', message: `Beslispunt "${step.label}" had geen uitgaande takken.`, stepId: step.id });
      }
      if (branches.length === 1) {
        issues.push({ level: 'warning', message: `Beslispunt "${step.label}" heeft maar één tak.`, stepId: step.id });
      }
      step.branches = branches;
      return;
    }
    // start of task
    step.branches = undefined;
    step.gatewayType = undefined;
    const resolved = resolveStep(step.next);
    if (step.next && !resolved) {
      issues.push({ level: 'warning', message: `Stap "${step.label}" verwijst naar onbekende stap "${step.next}".`, stepId: step.id });
    }
    if (resolved && resolved !== step.id) {
      step.next = resolved;
    } else if (following && following.kind !== 'start') {
      step.next = following.id;
    } else {
      step.next = getFallbackEnd().id;
    }
  });

  // ---- Minstens één start ----
  if (!steps.some((s) => s.kind === 'start')) {
    const first = steps.find((s) => s.kind !== 'end');
    const start: Step = { id: uniqueId('start', stepIds), kind: 'start', label: 'Start', next: first?.id ?? getFallbackEnd().id };
    steps.unshift(start);
    issues.push({ level: 'warning', message: 'Er was geen startgebeurtenis; "Start" toegevoegd.' });
  }
  if (!steps.some((s) => s.kind === 'end')) getFallbackEnd();

  // ---- Bereikbaarheid ----
  const reachable = new Set<string>();
  const byId = new Map(steps.map((s) => [s.id, s]));
  const queue = steps.filter((s) => s.kind === 'start').map((s) => s.id);
  while (queue.length) {
    const id = queue.shift()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const t of successors(byId.get(id)!)) queue.push(t);
  }
  for (const s of steps) {
    if (!reachable.has(s.id)) {
      issues.push({ level: 'warning', message: `Stap "${s.label}" is vanaf geen enkele start bereikbaar.`, stepId: s.id });
    }
  }

  // ---- Bevindingen ----
  const findingIds = new Set<string>();
  const findings: Finding[] = arr(obj.findings)
    .filter(isRecord)
    .map((f, i): Finding => ({
      id: uniqueId(slug(str(f.id) || `bevinding-${i + 1}`, 'bevinding'), findingIds),
      type: toFindingType(f.type),
      title: str(f.title) || 'Bevinding',
      description: str(f.description),
      stepId: resolveStep(str(f.stepId)) ?? undefined,
      sourceQuote: str(f.sourceQuote) || undefined,
      impact: f.impact === 'hoog' || f.impact === 'high' ? 'hoog' : 'normaal',
      status: f.status === 'relevant' || f.status === 'irrelevant' || f.status === 'opgelost' ? f.status : 'open',
      solution: str(f.solution) || undefined,
      origin: f.origin === 'broncontrole' ? 'broncontrole' : 'analyse',
    }));

  // Beslispunten zonder opgegeven rol (bijv. een parallelle splitsing) horen in de lane van de stap ervoor.
  // Anders kwamen ze bij de eerste actor terecht, soms een externe partij, die dan ten onrechte een lane werd.
  const isExternal = (id?: string) => !id || actors.find((a) => a.id === id)?.external === true;
  for (let round = 0; round < 3; round++) {
    for (const step of steps) {
      if (step.kind !== 'gateway' || step.actorId) continue;
      const pred = steps.find((p) => p.actorId && !isExternal(p.actorId) && successors(p).includes(step.id));
      const succ = steps.find((n) => n.actorId && !isExternal(n.actorId) && successors(step).includes(n.id));
      if (pred?.actorId ?? succ?.actorId) step.actorId = pred?.actorId ?? succ?.actorId;
    }
  }
  for (const step of steps) if (step.kind === 'gateway' && !step.actorId) step.actorId = defaultActor.id;

  return { flow: { title, summary, actors, steps: steps.map(clean), findings }, issues };
}

export function successors(step: Step): string[] {
  if (step.kind === 'gateway') return (step.branches ?? []).map((b) => b.target);
  return step.next ? [step.next] : [];
}

// ---------- hulpfuncties ----------

function clean(step: Step): Step {
  const out: Step = { id: step.id, kind: step.kind, label: step.label };
  if (step.actorId) out.actorId = step.actorId;
  if (step.description) out.description = step.description;
  if (step.sourceQuote) out.sourceQuote = step.sourceQuote;
  if (step.assumption) out.assumption = step.assumption;
  if (step.quoteFound !== undefined) out.quoteFound = step.quoteFound;
  if (step.kind === 'gateway') {
    out.gatewayType = step.gatewayType ?? 'exclusive';
    if (step.question) out.question = step.question;
    out.branches = step.branches ?? [];
  } else if (step.kind !== 'end' && step.next) {
    out.next = step.next;
  }
  if (step.kind === 'task' && step.sendsTo && step.sendsTo !== step.actorId) out.sendsTo = step.sendsTo;
  return out;
}

function sourceRef(o: Record<string, unknown>) {
  const out: { sourceQuote?: string; assumption?: string; quoteFound?: boolean } = {};
  const q = str(o.sourceQuote);
  const a = str(o.assumption);
  if (q) out.sourceQuote = q.slice(0, 600);
  if (a) out.assumption = a.slice(0, 600);
  if (typeof o.quoteFound === 'boolean') out.quoteFound = o.quoteFound;
  return out;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function str(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  return '';
}

export function slug(input: string, fallback: string): string {
  const s = input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || fallback;
}

function uniqueId(base: string, used: Set<string>): string {
  let id = base;
  let n = 2;
  while (used.has(id)) id = `${base}-${n++}`;
  used.add(id);
  return id;
}

function toKind(v: unknown): StepKind {
  const s = str(v).toLowerCase();
  if (['start', 'startevent', 'trigger', 'begin'].includes(s)) return 'start';
  if (['end', 'endevent', 'einde', 'eind'].includes(s)) return 'end';
  if (['gateway', 'decision', 'beslissing', 'beslispunt', 'exclusivegateway', 'parallelgateway'].includes(s)) return 'gateway';
  return 'task';
}

function toFindingType(v: unknown): FindingType {
  const s = str(v).toLowerCase().replace(/[\s-]+/g, '_');
  if (['ontbreekt', 'missing', 'ontbrekend'].includes(s)) return 'ontbreekt';
  if (['niet_in_bron', 'not_in_source', 'extra'].includes(s)) return 'niet_in_bron';
  if (['afwijking', 'deviation', 'afwijkend'].includes(s)) return 'afwijking';
  if (['knelpunt', 'bottleneck', 'pain_point'].includes(s)) return 'knelpunt';
  if (['uitzondering', 'exception'].includes(s)) return 'uitzondering';
  return 'open_vraag';
}
