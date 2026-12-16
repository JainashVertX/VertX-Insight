import type { ProcessFlow } from '@/core';

const TYPE: Record<string, string> = {
  knelpunt: 'Knelpunt',
  uitzondering: 'Uitzondering',
  open_vraag: 'Open vraag',
  ontbreekt: 'Ontbreekt in model',
  niet_in_bron: 'Niet in bron',
  afwijking: 'Wijkt af van bron',
};

/** Processamenvatting als Markdown (te openen in Word, Notion, Confluence…). */
export function flowToMarkdown(flow: ProcessFlow): string {
  const num = (id?: string) => {
    const i = flow.steps.findIndex((s) => s.id === id);
    return i === -1 ? '?' : String(i + 1).padStart(2, '0');
  };
  const actor = (id?: string) => flow.actors.find((a) => a.id === id)?.name ?? '';
  const lines: string[] = [`# ${flow.title}`, '', flow.summary, '', '## Rollen en verantwoordelijkheden', '', '| Rol | Verantwoordelijkheden |', '| --- | --- |'];
  for (const a of flow.actors) lines.push(`| ${a.name}${a.external ? ' (extern)' : ''} | ${a.description ?? ''} |`);
  lines.push('', '## Processtappen', '');
  flow.steps.forEach((s, i) => {
    const n = String(i + 1).padStart(2, '0');
    if (s.kind === 'start') lines.push(`${n}. **Start:** ${s.label} → ${num(s.next)}`);
    else if (s.kind === 'end') lines.push(`${n}. **Einde:** ${s.label}`);
    else if (s.kind === 'task') lines.push(`${n}. ${s.label} _(${actor(s.actorId)})_ → ${num(s.next)}`);
    else {
      lines.push(`${n}. **Beslispunt${s.gatewayType === 'parallel' ? ' (parallel)' : ''}:** ${s.question || s.label} _(${actor(s.actorId)})_`);
      for (const b of s.branches ?? []) lines.push(`    - ${b.label || '(geen label)'} → ${num(b.target)}`);
    }
    if ((s.kind === 'task' || s.kind === 'gateway') && s.sourceQuote) lines.push(`    > Bron: ${s.sourceQuote}`);
    if (s.assumption) lines.push(`    > Aanname: ${s.assumption}`);
  });
  if (flow.findings.length) {
    lines.push('', '## Verbeteringen', '');
    for (const f of flow.findings.filter((x) => x.status !== 'irrelevant')) {
      lines.push(`- **${TYPE[f.type]}${f.impact === 'hoog' ? ', hoge impact' : ''}: ${f.title}**${f.stepId ? ` (stap ${num(f.stepId)})` : ''}  `);
      if (f.description) lines.push(`  ${f.description}`);
      if (f.sourceQuote) lines.push(`  > ${f.sourceQuote}`);
    }
  }
  return lines.join('\n') + '\n';
}
