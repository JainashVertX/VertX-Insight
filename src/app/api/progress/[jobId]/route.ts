import { handle, json } from '@/server/http';
import { getJob } from '@/server/progress';
import { requireUser } from '@/server/auth';

type Ctx = { params: Promise<{ jobId: string }> };

/** Voortgang van een lopende taak (uitschrijven of modelleren) van de ingelogde gebruiker. */
export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { jobId } = await params;
    const { user } = await requireUser();
    return json(getJob(jobId, user.id) ?? null);
  });
}
