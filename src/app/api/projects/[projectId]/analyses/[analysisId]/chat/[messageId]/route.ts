import { summarizeChanges, diffFlows } from '@/core';
import { applyFlow } from '@/server/analysisOps';
import { BadRequest, handle, json } from '@/server/http';
import { authorName, requireProject } from '@/server/session';
import { getAnalysis, listChat, NotFoundError, saveAnalysis, saveChat } from '@/server/store';

type Ctx = { params: Promise<{ projectId: string; analysisId: string; messageId: string }> };

/** Body: { action: 'apply' | 'reject' } voor een voorstel van de agent. */
export async function POST(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, analysisId, messageId } = await params;
    await requireProject(projectId);
    const { action } = await req.json();
    const chat = await listChat(projectId, analysisId);
    const entry = chat.find((m) => m.id === messageId);
    if (!entry?.proposal) throw new NotFoundError();
    if (entry.proposal.status !== 'voorgesteld') throw new BadRequest('Dit voorstel is al afgehandeld.');

    let analysis = await getAnalysis(projectId, analysisId);
    if (action === 'apply') {
      const summary = summarizeChanges(diffFlows(analysis.flow, entry.proposal.flow));
      // Bevindingen van het huidige model behouden; opgeloste markeren.
      const solved = new Set(entry.proposal.findingIds ?? []);
      const findings = analysis.flow.findings.map((f) => (solved.has(f.id) ? { ...f, status: 'opgelost' as const } : f));
      analysis = await applyFlow(
        analysis,
        { ...entry.proposal.flow, findings },
        { regenerate: true, note: `AI-agent: ${summary}`, author: await authorName() },
      );
      entry.proposal.status = 'toegepast';
    } else if (action === 'reject') {
      entry.proposal.status = 'afgewezen';
      await saveAnalysis(analysis);
    } else {
      throw new BadRequest('Onbekende actie.');
    }
    await saveChat(projectId, analysisId, chat);
    return json({ analysis, chat });
  });
}
