import { handle, json } from '@/server/http';
import { listProcesses } from '@/server/registry';
import { requireWorkspaceEditor } from '@/server/registryAccess';
import { listAnalyses, listProjects } from '@/server/store';

/** Alle modellen uit Modelleren in deze workspace, met de plek waar ze (eventueel) al in het proceshuis staan. */
export async function GET() {
  return handle(async () => {
    const { ws } = await requireWorkspaceEditor();
    const [projects, processes] = await Promise.all([listProjects(ws), listProcesses(ws)]);
    const items = [];
    for (const project of projects) {
      for (const a of await listAnalyses(project.id).catch(() => [])) {
        if (!a.stepCount) continue;
        const proc = processes.find((p) => p.source?.analysisId === a.id);
        items.push({
          projectId: project.id,
          projectName: project.name,
          analysisId: a.id,
          title: a.title,
          stepCount: a.stepCount,
          updatedAt: a.updatedAt,
          process: proc ? { id: proc.id, name: proc.name, version: proc.version } : undefined,
          newerInModelleren: !!(proc?.source?.analysisUpdatedAt && a.updatedAt > proc.source.analysisUpdatedAt),
        });
      }
    }
    items.sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
    return json(items);
  });
}
