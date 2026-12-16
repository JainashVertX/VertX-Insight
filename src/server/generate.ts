import 'server-only';
import {
  buildSourcesContext,
  buildSystemPrompt,
  buildTaskPrompt,
  buildVerifySystemPrompt,
  buildVerifyTaskPrompt,
  checkQuotes,
  extractJson,
  flowToBpmnXml,
  mockFlow,
  normalizeFlow,
  type Finding,
  type ProcessFlow,
  type PromptSource,
  type ValidationIssue,
} from '@/core';
import type { Analysis } from '@/lib/types';
import { recordVersion } from './analysisOps';
import { currentProvider, generateMessages, providerLabel, trackUsage, type SystemInput } from './llm';
import { stepSkip, stepStart } from './progress';
import { authorName } from './session';
import { getSource, getSourceText, newId, saveAnalysis } from './store';

export interface GenerateInput {
  projectId: string;
  primarySourceIds: string[];
  contextSourceIds: string[];
  language: string;
  instruction?: string;
  title?: string;
}

/** Bron(nen) → AI → Flow → validatie → layout → BPMN. Slaat het resultaat op. */
export async function runAnalysis(input: GenerateInput): Promise<Analysis> {
  stepStart('read');
  const sources: PromptSource[] = [];
  for (const [ids, role] of [
    [input.primarySourceIds, 'primair'],
    [input.contextSourceIds, 'context'],
  ] as const) {
    for (const id of ids) {
      const meta = await getSource(input.projectId, id);
      const text = await getSourceText(input.projectId, id);
      if (!text.trim()) continue;
      sources.push({ name: meta.name, role, timeDimension: meta.timeDimension, purpose: meta.purpose, text });
    }
  }
  if (!sources.some((s) => s.role === 'primair')) {
    throw new Error('De gekozen primaire bronnen bevatten geen leesbare tekst.');
  }

  const useAi = currentProvider() !== 'mock';
  // Bronnen als eerste, gecachet systeemblok: de broncontrole (en een eventuele herhaalpoging)
  // leest ze daarna tegen een fractie van de prijs.
  const sourcesContext = buildSourcesContext(sources);
  const { result, usage } = await trackUsage(() => generateAndVerify(input, sources, sourcesContext, useAi));
  const { flow, issues } = result;
  stepStart('save', 'Procesplaat tekenen en opslaan');
  const now = new Date().toISOString();
  const analysis: Analysis = {
    id: newId(),
    projectId: input.projectId,
    title: input.title?.trim() || flow.title,
    status: 'done',
    createdAt: now,
    updatedAt: now,
    language: input.language,
    instruction: input.instruction,
    provider: providerLabel(),
    primarySourceIds: input.primarySourceIds,
    contextSourceIds: input.contextSourceIds,
    flow,
    issues,
    bpmnXml: flowToBpmnXml(flow),
    flowUpdatedAt: now,
    modelGeneratedFrom: now,
    usage,
  };
  await saveAnalysis(analysis);
  await recordVersion(analysis, 'Eerste generatie', await authorName());
  return analysis;
}

async function generateAndVerify(input: GenerateInput, sources: PromptSource[], sourcesContext: string, useAi: boolean) {
  // Verwachte lengte van het antwoord (JSON van het model): grofweg evenredig met de bronnen, binnen redelijke grenzen.
  stepStart('generate', undefined, Math.max(25_000, Math.min(90_000, Math.round(sourcesContext.length * 0.8))));
  const raw = useAi
    ? await generateJson([{ text: sourcesContext, cache: true }, { text: buildSystemPrompt(input.language), cache: true }], buildTaskPrompt(input.instruction), 'generatie')
    : mockFlow(sources);

  // 1. Structuur valideren en repareren.
  const normalized = normalizeFlow(raw);
  // 2. Citaten controleren tegen de echte brontekst.
  const primaryTexts = sources.filter((s) => s.role === 'primair').map((s) => s.text);
  const quoted = checkQuotes(normalized.flow, primaryTexts);
  let flow: ProcessFlow = quoted.flow;
  const issues: ValidationIssue[] = [...normalized.issues, ...quoted.issues];
  // 3. Tweede AI-ronde: model naast de bron leggen.
  if (useAi && process.env.LLM_VERIFY !== 'false') {
    stepStart('verify', undefined, 12_000);
    try {
      const review = await verifyAgainstSource(flow, sourcesContext, input.language);
      flow = normalizeFlow({ ...flow, findings: [...flow.findings, ...review] }).flow;
      flow = checkQuotes(flow, primaryTexts).flow;
    } catch (e) {
      issues.push({ level: 'warning', message: `De controle tegen de bron is mislukt: ${(e as Error).message}` });
    }
  } else stepSkip('verify');
  return { flow, issues };
}

async function verifyAgainstSource(flow: ProcessFlow, sourcesContext: string, language: string): Promise<Finding[]> {
  const system: SystemInput = [
    { text: sourcesContext, cache: true },
    { text: buildVerifySystemPrompt(language), cache: false },
  ];
  const answer = (await generateJson(system, buildVerifyTaskPrompt(flow), 'broncontrole')) as {
    findings?: unknown[];
  };
  const list = Array.isArray(answer.findings) ? answer.findings : [];
  return list
    .filter((f): f is Record<string, unknown> => typeof f === 'object' && f !== null)
    .map((f, i) => ({ ...(f as object), id: `broncontrole-${i + 1}`, origin: 'broncontrole' }) as unknown as Finding);
}

/**
 * Vraagt JSON aan het taalmodel. Is het antwoord (ook na automatisch repareren) geen geldige JSON,
 * dan krijgt het model één keer de foutmelding terug met het verzoek het opnieuw te geven.
 */
export async function generateJson(system: SystemInput, user: string, purpose = 'json'): Promise<unknown> {
  const first = await generateMessages(system, [{ role: 'user', content: user }], true, { purpose });
  try {
    return extractJson(first);
  } catch (e) {
    await saveDebug('ai-antwoord-ongeldig-1.txt', first);
    const retry = await generateMessages(
      system,
      [
        { role: 'user', content: user },
        { role: 'assistant', content: first },
        {
          role: 'user',
          content: `Je antwoord is geen geldige JSON: ${(e as Error).message}. Geef het volledige antwoord opnieuw als geldige JSON, zonder toelichting. Let op: aanhalingstekens binnen een tekst (bijvoorbeeld in sourceQuote) schrijf je als \\" of vervang je door enkele aanhalingstekens.`,
        },
      ],
      true,
      { purpose: `${purpose} (herhaling)` },
    );
    try {
      return extractJson(retry);
    } catch (e2) {
      await saveDebug('ai-antwoord-ongeldig-2.txt', retry);
      throw e2;
    }
  }
}

/** Bewaart een onleesbaar AI-antwoord lokaal in data/debug om de oorzaak te kunnen zien. */
async function saveDebug(name: string, content: string) {
  try {
    const { mkdir, writeFile } = await import('node:fs/promises');
    const path = await import('node:path');
    const dirPath = path.join(path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), 'data')), 'debug');
    await mkdir(dirPath, { recursive: true });
    await writeFile(path.join(dirPath, name), content, 'utf8');
  } catch {
    /* niet kritiek */
  }
}
