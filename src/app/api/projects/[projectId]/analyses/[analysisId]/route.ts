import { normalizeFlow } from '@/core';
import { applyFlow, applyModelXml, regenerateModel } from '@/server/analysisOps';
import { BadRequest, handle, json } from '@/server/http';
import { authorName, requireProject } from '@/server/session';
import { deleteAnalysis, getAnalysis, saveAnalysis } from '@/server/store';

type Ctx = { params: Promise<{ projectId: string; analysisId: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, analysisId } = await params;
    await requireProject(projectId);
    return json(await getAnalysis(projectId, analysisId));
  });
}

/**
 * Body (één van):
 * - title: nieuwe naam
 * - flow (+ regenerateModel): bewerkte Flow; wordt gevalideerd, citaten gecontroleerd, versie vastgelegd
 * - regenerateModel: true → BPMN opnieuw berekenen uit de huidige Flow
 * - bpmnXml: handmatig bewerkt model uit de editor
 * - findings: alleen bevindingen bijwerken (status, oplossing); telt niet als Flow-wijziging
 */
export async function PATCH(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, analysisId } = await params;
    await requireProject(projectId);
    const body = await req.json();
    let analysis = await getAnalysis(projectId, analysisId);
    const author = await authorName();

    if (typeof body.title === 'string' && body.title.trim()) {
      analysis.title = body.title.trim().slice(0, 200);
      analysis.updatedAt = new Date().toISOString();
      await saveAnalysis(analysis);
    }
    if (body.flow !== undefined) {
      analysis = await applyFlow(analysis, body.flow, {
        regenerate: body.regenerateModel === true,
        note: body.regenerateModel === true ? 'Flow aangepast en model opnieuw gegenereerd' : 'Flow aangepast',
        author,
      });
    } else if (body.regenerateModel === true) {
      analysis = await regenerateModel(analysis, author);
    } else if (typeof body.bpmnXml === 'string') {
      if (!body.bpmnXml.includes('definitions')) throw new BadRequest('Dit lijkt geen BPMN-XML.');
      analysis = await applyModelXml(analysis, body.bpmnXml, author);
    }
    if (Array.isArray(body.findings) && body.flow === undefined) {
      analysis.flow.findings = normalizeFlow({ ...analysis.flow, findings: body.findings }).flow.findings;
      analysis.updatedAt = new Date().toISOString();
      await saveAnalysis(analysis);
    }
    return json(analysis);
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, analysisId } = await params;
    await requireProject(projectId);
    await deleteAnalysis(projectId, analysisId);
    return json({ ok: true });
  });
}
