import { successors } from './normalize';
import type { ProcessFlow, Step } from './types';

/**
 * Bereidt een Flow voor op tekenen als BPMN:
 * waar meerdere pijlen in één stap uitkomen, komt een expliciete
 * samenvoeg-gateway (zonder naam) ervoor. Dat is nette BPMN-stijl,
 * maakt lussen leesbaar en voorkomt dat pijlen op elkaar liggen.
 * De Flow van de gebruiker zelf blijft ongewijzigd.
 */
export function prepareForDiagram(flow: ProcessFlow): ProcessFlow {
  const incoming = new Map<string, number>();
  for (const s of flow.steps) for (const t of successors(s)) incoming.set(t, (incoming.get(t) ?? 0) + 1);

  const ids = new Set(flow.steps.map((s) => s.id));
  const mergeFor = new Map<string, string>();
  for (const s of flow.steps) {
    if (s.kind === 'end' || s.kind === 'start') continue;
    if ((incoming.get(s.id) ?? 0) < 2) continue;
    if (s.kind === 'gateway' && (s.branches?.length ?? 0) === 1) continue; // is zelf al een samenvoeg-gateway
    let id = `samenvoegen-${s.id}`;
    let n = 2;
    while (ids.has(id)) id = `samenvoegen-${s.id}-${n++}`;
    ids.add(id);
    mergeFor.set(s.id, id);
  }
  if (mergeFor.size === 0) return flow;

  const redirect = (t: string | undefined) => (t && mergeFor.has(t) ? mergeFor.get(t)! : t);
  const steps: Step[] = [];
  for (const s of flow.steps) {
    const mergeId = mergeFor.get(s.id);
    if (mergeId) {
      steps.push({
        id: mergeId,
        kind: 'gateway',
        label: '',
        actorId: s.actorId,
        gatewayType: 'exclusive',
        branches: [{ label: '', target: s.id }],
      });
    }
    steps.push({
      ...s,
      next: redirect(s.next),
      branches: s.branches?.map((b) => ({ ...b, target: redirect(b.target)! })),
    });
  }
  return { ...flow, steps };
}
