import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import { streamed } from './progress';
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

// Eén functie om tekst te genereren, met verwisselbare aanbieders.
// Kies in .env met LLM_PROVIDER: anthropic | openai | azure | mistral | mock

export type Provider = 'anthropic' | 'openai' | 'azure' | 'mistral' | 'mock';

export function currentProvider(): Provider {
  const p = (process.env.LLM_PROVIDER ?? 'mock').toLowerCase();
  if (p === 'anthropic' || p === 'openai' || p === 'azure' || p === 'mistral') return p;
  return 'mock';
}

export function providerLabel(): string {
  const p = currentProvider();
  if (p === 'mock') return 'Testmodus (geen AI)';
  return `${p} · ${modelFor(p)}`;
}

function modelFor(p: Provider): string {
  if (process.env.LLM_MODEL) return process.env.LLM_MODEL;
  switch (p) {
    case 'anthropic':
      return 'claude-sonnet-5-5';
    case 'openai':
      return 'gpt-4.1';
    case 'mistral':
      return 'mistral-large-latest';
    case 'azure':
      return process.env.AZURE_OPENAI_DEPLOYMENT ?? '';
    default:
      return '';
  }
}

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Omgevingsvariabele ${name} ontbreekt. Zet hem in .env.local.`);
  return v;
}

/** Systeeminstructie: tekst, of blokken waarvan sommige gecachet mogen worden (Anthropic prompt caching). */
export type SystemInput = string | { text: string; cache?: boolean }[];

export interface UsageEntry {
  at: string;
  purpose: string;
  model: string;
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  /** Geschatte kosten in USD (zie prijzen in .env.local / standaardprijzen). */
  costUsd?: number;
}

const usageStore = new AsyncLocalStorage<UsageEntry[]>();

/** Voert fn uit en verzamelt het AI-verbruik van alle aanroepen daarbinnen. */
export async function trackUsage<T>(fn: () => Promise<T>): Promise<{ result: T; usage: UsageEntry[] }> {
  const usage: UsageEntry[] = [];
  const result = await usageStore.run(usage, fn);
  return { result, usage };
}

/** Prijzen per miljoen tokens (USD). Overschrijfbaar via LLM_PRICE_INPUT/OUTPUT/CACHE_WRITE/CACHE_READ. */
function prices(model: string) {
  // Lijstprijzen Anthropic (nov 2026). Voor andere modellen: zet de prijzen in .env.local.
  const known: Record<string, [number, number]> = { 'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20] };
  const env = (k: string) => (process.env[k] ? Number(process.env[k]) : undefined);
  const base = known[model];
  const input = env('LLM_PRICE_INPUT') ?? base?.[0];
  const output = env('LLM_PRICE_OUTPUT') ?? base?.[1];
  if (input === undefined || output === undefined) return undefined;
  return { input, output, cacheWrite: env('LLM_PRICE_CACHE_WRITE') ?? input * 1.25, cacheRead: env('LLM_PRICE_CACHE_READ') ?? input * 0.1 };
}

function recordUsage(purpose: string, model: string, u: { input: number; output: number; cacheWrite: number; cacheRead: number }) {
  const p = prices(model);
  const entry: UsageEntry = {
    at: new Date().toISOString(),
    purpose,
    model,
    ...u,
    costUsd: p ? (u.input * p.input + u.output * p.output + u.cacheWrite * p.cacheWrite + u.cacheRead * p.cacheRead) / 1e6 : undefined,
  };
  usageStore.getStore()?.push(entry);
  // Ook in een logbestand, zodat mislukte pogingen en chatvragen meetellen in het totaaloverzicht.
  const dir = path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), 'data'));
  mkdir(dir, { recursive: true })
    .then(() => appendFile(path.join(dir, 'usage.jsonl'), JSON.stringify(entry) + '\n', 'utf8'))
    .catch(() => {});
  const cost = entry.costUsd !== undefined ? ` ≈ $${entry.costUsd.toFixed(4)}` : '';
  console.log(`[AI] ${purpose}: in ${u.input} · uit ${u.output} · cache schrijven ${u.cacheWrite} · cache lezen ${u.cacheRead}${cost}`);
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export async function generateText(system: SystemInput, user: string, purpose = 'generatie'): Promise<string> {
  return generateMessages(system, [{ role: 'user', content: user }], true, { purpose });
}

const systemText = (system: SystemInput) => (typeof system === 'string' ? system : system.map((b) => b.text).join('\n\n'));

/** Gesprek met meerdere beurten. json=true vraagt (waar mogelijk) om JSON-uitvoer. */
export async function generateMessages(
  system: SystemInput,
  messages: ChatMessage[],
  json = false,
  opts: { purpose?: string; cacheHistory?: boolean } = {},
): Promise<string> {
  const purpose = opts.purpose ?? (json ? 'json' : 'tekst');
  const provider = currentProvider();
  const model = modelFor(provider);
  // Ruime standaard voor Anthropic: lange bronnen (zoals interviews) geven grote modellen.
  // Je betaalt alleen voor wat er echt wordt geschreven, niet voor de limiet.
  let maxTokens = Number(process.env.LLM_MAX_TOKENS ?? (provider === 'anthropic' ? 64000 : 16000));

  if (provider === 'anthropic') {
    const url = `${(process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com').replace(/\/$/, '')}/v1/messages`;
    const headers = { 'x-api-key': requireEnv('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01' };
    // Prompt caching: blokken met cache=true (bronnen, vaste instructies) en eventueel het gesprek tot nu toe.
    const blocks = typeof system === 'string' ? [{ text: system, cache: false }] : [...system];
    if (json) blocks.push({ text: 'Geef je antwoord altijd via de tool "antwoord", als één JSON-object.', cache: false });
    const sys = blocks.filter((b) => b.text).map((b) => ({ type: 'text', text: b.text, ...(b.cache ? { cache_control: { type: 'ephemeral' } } : {}) }));
    const msgs = messages.map((m, i) =>
      opts.cacheHistory && i === messages.length - 1
        ? { role: m.role, content: [{ type: 'text', text: m.content, cache_control: { type: 'ephemeral' } }] }
        : m,
    );
    const body: Record<string, unknown> = { model, max_tokens: maxTokens, system: sys, messages: msgs };
    if (json) {
      // JSON via een "tool": Anthropic levert de invoer dan als geldig, geparsed JSON-object.
      // Niet elk model staat een verplichte tool toe, daarom tool_choice 'auto' plus de instructie hierboven;
      // geeft het model toch gewone tekst, dan lezen we die als JSON (met reparatie).
      body.tools = [{ name: 'antwoord', description: 'Geef je volledige antwoord als JSON-object volgens de gevraagde structuur.', input_schema: { type: 'object' } }];
      body.tool_choice = { type: 'auto' };
    }
    let res: Record<string, unknown>;
    try {
      res = await postAnthropic(url, { headers, body });
    } catch (e) {
      const msg = (e as Error).message;
      if (/max_tokens/i.test(msg) && maxTokens > 32000) {
        // Model staat deze limiet niet toe → met een lagere limiet opnieuw
        maxTokens = 32000;
        res = await postAnthropic(url, { headers, body: { ...body, max_tokens: maxTokens } });
      } else if (json && /tool/i.test(msg)) {
        // Model ondersteunt geen tools → zonder tools opnieuw
        res = await postAnthropic(url, { headers, body: { model, max_tokens: maxTokens, system: sys, messages: msgs } });
      } else throw e;
    }
    const u = (res.usage ?? {}) as Record<string, number>;
    recordUsage(purpose, model, {
      input: u.input_tokens ?? 0,
      output: u.output_tokens ?? 0,
      cacheWrite: u.cache_creation_input_tokens ?? 0,
      cacheRead: u.cache_read_input_tokens ?? 0,
    });
    if (res.stop_reason === 'max_tokens')
      throw new Error(`Het AI-antwoord werd afgebroken omdat het te lang werd (limiet ${maxTokens} tokens). Probeer de analyse te beperken met een instructie (bijv. "alleen het hoofdproces"), splits de bron, of verhoog LLM_MAX_TOKENS in .env.local.`);
    const content = res.content as { type: string; text?: string; input?: unknown }[];
    const tool = content.find((c) => c.type === 'tool_use');
    if (json && tool && tool.input !== undefined) return JSON.stringify(tool.input);
    return content
      .filter((c) => c.type === 'text' || (c.type === 'tool_use' && c.input === undefined))
      .map((c) => c.text)
      .join('');
  }

  if (provider === 'openai' || provider === 'mistral' || provider === 'azure') {
    const { url, headers } = openAiCompatible(provider, '/chat/completions');
    const body: Record<string, unknown> = { messages: [{ role: 'system', content: systemText(system) }, ...messages] };
    if (json) body.response_format = { type: 'json_object' };
    if (provider !== 'azure') body.model = model;
    const res = await post(url, { headers, body });
    const u = (res.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
    const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
    recordUsage(purpose, model, { input: (u.prompt_tokens ?? 0) - cached, output: u.completion_tokens ?? 0, cacheWrite: 0, cacheRead: cached });
    const choices = res.choices as { message: { content: string } }[];
    return choices?.[0]?.message?.content ?? '';
  }

  throw new Error('Geen AI-aanbieder ingesteld (testmodus).');
}

function openAiCompatible(provider: 'openai' | 'mistral' | 'azure', path: string): { url: string; headers: Record<string, string> } {
  if (provider === 'azure') {
    const endpoint = requireEnv('AZURE_OPENAI_ENDPOINT').replace(/\/$/, '');
    const deployment = requireEnv('AZURE_OPENAI_DEPLOYMENT');
    const version = process.env.AZURE_OPENAI_API_VERSION ?? '2024-10-21';
    return { url: `${endpoint}/openai/deployments/${deployment}${path}?api-version=${version}`, headers: { 'api-key': requireEnv('AZURE_OPENAI_API_KEY') } };
  }
  if (provider === 'mistral') {
    return {
      url: `${(process.env.MISTRAL_BASE_URL ?? 'https://api.mistral.ai/v1').replace(/\/$/, '')}${path}`,
      headers: { authorization: `Bearer ${requireEnv('MISTRAL_API_KEY')}` },
    };
  }
  return {
    url: `${(process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, '')}${path}`,
    headers: { authorization: `Bearer ${requireEnv('OPENAI_API_KEY')}` },
  };
}

async function post(url: string, opts: { headers: Record<string, string>; body: unknown }) {
  // Lange antwoorden (tienduizenden tokens) kunnen enkele minuten duren.
  const timeoutMs = Number(process.env.LLM_TIMEOUT_MS ?? 900_000);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...opts.headers },
    body: JSON.stringify(opts.body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`AI-aanbieder gaf fout ${res.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text) as Record<string, unknown>;
}

/**
 * Anthropic met streaming: nodig voor lange antwoorden (anders kan de verbinding na ~10 minuten wegvallen).
 * Bouwt hetzelfde resultaat op als een gewone aanroep: { content, usage, stop_reason }.
 */
async function postAnthropic(url: string, opts: { headers: Record<string, string>; body: Record<string, unknown> }) {
  const timeoutMs = Number(process.env.LLM_TIMEOUT_MS ?? 900_000);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...opts.headers },
    body: JSON.stringify({ ...opts.body, stream: true }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok || !res.body) throw new Error(`AI-aanbieder gaf fout ${res.status}: ${(await res.text()).slice(0, 500)}`);
  const content: { type: string; text?: string; input?: unknown; json?: string; name?: string }[] = [];
  const usage: Record<string, number> = {};
  let stopReason: string | undefined;
  const decoder = new TextDecoder();
  let buf = '';
  let received = 0;
  const handle = (ev: Record<string, any>) => {
    switch (ev.type) {
      case 'message_start':
        Object.assign(usage, ev.message?.usage ?? {});
        break;
      case 'content_block_start':
        content[ev.index] = { ...ev.content_block, json: '' };
        if (content[ev.index].type === 'text') content[ev.index].text = ev.content_block.text ?? '';
        break;
      case 'content_block_delta': {
        const b = content[ev.index];
        if (!b) break;
        if (ev.delta?.type === 'text_delta') b.text = (b.text ?? '') + ev.delta.text;
        else if (ev.delta?.type === 'input_json_delta') b.json = (b.json ?? '') + ev.delta.partial_json;
        received += String(ev.delta?.text ?? ev.delta?.partial_json ?? '').length;
        streamed(received);
        break;
      }
      case 'content_block_stop': {
        const b = content[ev.index];
        if (b?.type === 'tool_use') {
          try {
            b.input = b.json ? JSON.parse(b.json) : {};
          } catch {
            b.input = undefined; // onvolledig (bijv. afgebroken)
            b.text = b.json;
          }
        }
        break;
      }
      case 'message_delta':
        if (ev.delta?.stop_reason) stopReason = ev.delta.stop_reason;
        Object.assign(usage, ev.usage ?? {});
        break;
      case 'error':
        throw new Error(`AI-aanbieder gaf een fout tijdens het antwoord: ${ev.error?.message ?? 'onbekend'}`);
    }
  };
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) !== -1) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = raw
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('');
      if (data) handle(JSON.parse(data));
    }
  }
  return { content: content.filter(Boolean), usage, stop_reason: stopReason } as Record<string, unknown>;
}

/** Alle geregistreerde AI-aanroepen (uit data/usage.jsonl). */
export async function readUsageLog(): Promise<UsageEntry[]> {
  const { readFile } = await import('node:fs/promises');
  try {
    const text = await readFile(path.join(path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), 'data')), 'usage.jsonl'), 'utf8');
    return text
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l) as UsageEntry;
        } catch {
          return null;
        }
      })
      .filter((x): x is UsageEntry => x !== null);
  } catch {
    return [];
  }
}

const TRANSCRIBE_PROMPT = [
  'Schrijf alle tekst in dit document of deze afbeelding letterlijk over, in de oorspronkelijke volgorde en taal.',
  'Bevat het een schema, stroomschema of procesplaat: beschrijf dan daarna onder "## Schema" elke vorm (met tekst) en elke pijl als "A → B" (met het label van de pijl), en welke vormen in welke baan/kolom/rol staan.',
  'Vat niets samen en voeg niets toe dat er niet staat. Onleesbare stukken markeer je als [onleesbaar].',
  'Geef alleen de overgeschreven tekst terug, zonder inleiding.',
].join('\n');

/** Tekst uit een afbeelding of gescande PDF halen met een taalmodel dat beelden kan lezen. */
export async function transcribeVisual(kind: 'image' | 'pdf', mimeType: string, data: Buffer): Promise<string> {
  const provider = currentProvider();
  const model = modelFor(provider);
  const b64 = data.toString('base64');
  if (provider === 'anthropic') {
    const block =
      kind === 'pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } }
        : { type: 'image', source: { type: 'base64', media_type: mimeType, data: b64 } };
    const res = await post(`${(process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com').replace(/\/$/, '')}/v1/messages`, {
      headers: { 'x-api-key': requireEnv('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01' },
      body: { model, max_tokens: Number(process.env.LLM_MAX_TOKENS ?? 16000), messages: [{ role: 'user', content: [block, { type: 'text', text: TRANSCRIBE_PROMPT }] }] },
    });
    const u = (res.usage ?? {}) as Record<string, number>;
    recordUsage('bron uitlezen', model, { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0 });
    return (res.content as { type: string; text?: string }[])
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('');
  }
  if ((provider === 'openai' || provider === 'azure' || provider === 'mistral') && kind === 'image') {
    const { url, headers } = openAiCompatible(provider, '/chat/completions');
    const body: Record<string, unknown> = {
      messages: [{ role: 'user', content: [{ type: 'text', text: TRANSCRIBE_PROMPT }, { type: 'image_url', image_url: { url: `data:${mimeType};base64,${b64}` } }] }],
    };
    if (provider !== 'azure') body.model = model;
    const res = await post(url, { headers, body });
    const u = (res.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number };
    recordUsage('bron uitlezen', model, { input: u.prompt_tokens ?? 0, output: u.completion_tokens ?? 0, cacheWrite: 0, cacheRead: 0 });
    return (res.choices as { message: { content: string } }[])?.[0]?.message?.content ?? '';
  }
  if (provider === 'mock') throw new Error('Afbeeldingen en scans uitlezen kan alleen met een AI-aanbieder (zet LLM_PROVIDER in .env.local).');
  throw new Error(`Gescande PDF's uitlezen wordt bij ${provider} nog niet ondersteund. Gebruik Anthropic, of sla de pagina's op als afbeelding.`);
}

