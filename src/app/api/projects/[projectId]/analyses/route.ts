import { runAnalysis } from '@/server/generate';
import { BadRequest, handle, json } from '@/server/http';
import { listAnalyses } from '@/server/store';
import { withJob } from '@/server/progress';
import { requireProject } from '@/server/session';

const ANALYSIS_STEPS = [
  { key: 'read', label: 'Bronnen lezen' },
  { key: 'generate', label: 'Proces modelleren' },
  { key: 'verify', label: 'Model controleren tegen de bron' },
  { key: 'save', label: 'Procesplaat tekenen en opslaan' },
];

type Ctx = { params: Promise<{ projectId: string }> };

export const maxDuration = 300; // AI-generatie kan enkele minuten duren

export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId } = await params;
    await requireProject(projectId);
    return json(await listAnalyses(projectId));
  });
}

export async function POST(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId } = await params;
    const { user } = await requireProject(projectId);
    const body = await req.json();
    const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    const primarySourceIds = ids(body.primarySourceIds);
    if (primarySourceIds.length === 0) throw new BadRequest('Kies minstens één primaire bron.');
    if (primarySourceIds.length > 5) throw new BadRequest('Kies maximaal vijf primaire bronnen.');
    const analysis = await withJob(body.jobId, user.id, ANALYSIS_STEPS, () => runAnalysis({
      projectId,
      primarySourceIds,
      contextSourceIds: ids(body.contextSourceIds).filter((id) => !primarySourceIds.includes(id)),
      language: typeof body.language === 'string' ? body.language : 'Nederlands',
      instruction: typeof body.instruction === 'string' ? body.instruction.slice(0, 2000) : undefined,
      title: typeof body.title === 'string' ? body.title.slice(0, 200) : undefined,
    }));
    return json({ id: analysis.id }, 201);
  });
}
