import { handle, json } from '@/server/http';
import { listLibrary } from '@/server/registry';
import { suggestObjects } from '@/server/registryAi';
import { requireAnalysis } from '@/server/registryAccess';

/** AI herkent systemen en documenten per stap (voor het overzetten naar procesbeheer). */
export async function POST(req: Request) {
  return handle(async () => {
    const body = await req.json();
    const { ws, analysis } = await requireAnalysis(body.projectId, body.analysisId);
    return json(await suggestObjects(analysis.flow, await listLibrary(ws)));
  });
}
