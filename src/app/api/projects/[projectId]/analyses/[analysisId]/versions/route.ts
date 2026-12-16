import { diffFlows, summarizeChanges } from '@/core';
import type { VersionSummary } from '@/lib/types';
import { requireProject } from '@/server/session';
import { handle, json } from '@/server/http';
import { getAnalysis, listVersions } from '@/server/store';

type Ctx = { params: Promise<{ projectId: string; analysisId: string }> };

/** Versies, nieuwste eerst, met een korte samenvatting van wat er t.o.v. de vorige versie veranderde. */
export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, analysisId } = await params;
    await requireProject(projectId);
    await getAnalysis(projectId, analysisId);
    const versions = await listVersions(projectId, analysisId);
    const out: VersionSummary[] = versions.map((v, i) => ({
      id: v.id,
      createdAt: v.createdAt,
      author: v.author,
      note: v.note,
      changes: i === 0 ? 'Eerste versie' : summarizeChanges(diffFlows(versions[i - 1].flow, v.flow)),
    }));
    return json(out.reverse());
  });
}
