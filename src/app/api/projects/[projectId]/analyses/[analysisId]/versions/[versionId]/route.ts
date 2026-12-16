import { diffFlows } from '@/core';
import { restoreVersion } from '@/server/analysisOps';
import { handle, json } from '@/server/http';
import { authorName, requireProject } from '@/server/session';
import { getAnalysis, listVersions, NotFoundError } from '@/server/store';

type Ctx = { params: Promise<{ projectId: string; analysisId: string; versionId: string }> };

/** Eén versie, met de wijzigingen ten opzichte van de huidige stand. */
export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, analysisId, versionId } = await params;
    await requireProject(projectId);
    const analysis = await getAnalysis(projectId, analysisId);
    const v = (await listVersions(projectId, analysisId)).find((x) => x.id === versionId);
    if (!v) throw new NotFoundError();
    return json({ ...v, changesToCurrent: diffFlows(v.flow, analysis.flow) });
  });
}

/** Terugzetten naar deze versie (dat wordt zelf weer een nieuwe versie). */
export async function POST(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, analysisId, versionId } = await params;
    await requireProject(projectId);
    const analysis = await getAnalysis(projectId, analysisId);
    return json(await restoreVersion(analysis, versionId, await authorName()));
  });
}
