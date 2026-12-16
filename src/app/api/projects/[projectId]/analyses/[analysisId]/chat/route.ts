import { buildChatSystemPrompt, diffFlows, extractJson, normalizeFlow, type ChatMode } from '@/core';
import type { ChatEntry } from '@/lib/types';
import { BadRequest, handle, json } from '@/server/http';
import { buildSourcesContext } from '@/core';
import { currentProvider, generateMessages, trackUsage } from '@/server/llm';
import { authorName, requireProject } from '@/server/session';
import { getAnalysis, getSource, getSourceText, listChat, newId, saveChat } from '@/server/store';

type Ctx = { params: Promise<{ projectId: string; analysisId: string }> };

export const maxDuration = 300;

export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, analysisId } = await params;
    await requireProject(projectId);
    await getAnalysis(projectId, analysisId);
    return json(await listChat(projectId, analysisId));
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, analysisId } = await params;
    await requireProject(projectId);
    await saveChat(projectId, analysisId, []);
    return json([]);
  });
}

/** Body: { mode: 'vraag' | 'challenger' | 'agent', message: string, findingIds?: string[] } */
export async function POST(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, analysisId } = await params;
    await requireProject(projectId);
    const body = await req.json();
    const mode: ChatMode = ['vraag', 'challenger', 'agent'].includes(body.mode) ? body.mode : 'vraag';
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 8000) : '';
    if (!message) throw new BadRequest('Lege vraag.');

    const analysis = await getAnalysis(projectId, analysisId);
    const chat = await listChat(projectId, analysisId);
    const now = () => new Date().toISOString();
    const userEntry: ChatEntry = { id: newId(), role: 'user', mode, content: message, createdAt: now(), author: await authorName() };
    chat.push(userEntry);

    let reply: ChatEntry;
    if (currentProvider() === 'mock') {
      reply = {
        id: newId(),
        role: 'assistant',
        mode,
        content: 'De chat werkt alleen met een AI-aanbieder. Zet LLM_PROVIDER en een API-sleutel in .env.local.',
        createdAt: now(),
      };
    } else {
      // Bronnen als vast, gecachet blok; daarna de instructies met het huidige model; daarna het gesprek.
      const sources = [];
      for (const [ids, role] of [
        [analysis.primarySourceIds, 'primair'],
        [analysis.contextSourceIds ?? [], 'context'],
      ] as const) {
        for (const id of ids) {
          const meta = await getSource(projectId, id).catch(() => null);
          const text = await getSourceText(projectId, id).catch(() => '');
          if (meta && text.trim()) sources.push({ name: meta.name, role, timeDimension: meta.timeDimension, purpose: meta.purpose, text });
        }
      }
      const system = [
        { text: buildSourcesContext(sources, 120_000), cache: true },
        { text: buildChatSystemPrompt(mode, analysis.language, analysis.flow, null), cache: true },
      ];
      // Laatste beurten als context (zonder de grote voorstellen).
      const history = chat.slice(-12).map((m) => ({ role: m.role, content: m.content }));
      while (history.length && history[0].role !== 'user') history.shift(); // gesprek moet met de gebruiker beginnen
      const { result: answer, usage } = await trackUsage(() =>
        generateMessages(system, history, mode === 'agent', { purpose: `chat (${mode})`, cacheHistory: true }),
      );
      if (mode === 'agent') {
        const parsed = extractJson(answer) as { reply?: string; flow?: unknown };
        reply = { id: newId(), role: 'assistant', mode, content: parsed.reply?.trim() || 'Voorstel hieronder.', createdAt: now(), usage };
        if (parsed.flow) {
          const proposed = normalizeFlow(parsed.flow).flow;
          const changes = diffFlows(analysis.flow, proposed);
          if (changes.length) {
            reply.proposal = {
              flow: proposed,
              changes: changes.map(({ kind, what, label, details }) => ({ kind, what, label, details })),
              status: 'voorgesteld',
              findingIds: Array.isArray(body.findingIds) ? body.findingIds.filter((x: unknown) => typeof x === 'string') : undefined,
            };
          } else {
            reply.content += '\n\n(Het voorstel bevat geen wijzigingen aan het model.)';
          }
        }
      } else {
        reply = { id: newId(), role: 'assistant', mode, content: answer.trim(), createdAt: now(), usage };
      }
    }
    chat.push(reply);
    await saveChat(projectId, analysisId, chat);
    return json(chat);
  });
}
