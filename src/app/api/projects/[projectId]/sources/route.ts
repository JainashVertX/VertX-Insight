import { PURPOSES, TIME_DIMENSIONS, type TimeDimension } from '@/lib/types';
import { extractText } from '@/server/extract';
import { transcribeParts } from '@/server/transcribe';
import { BadRequest, handle, json, requireString } from '@/server/http';
import { createSource, getSource, listSources, replaceSourceText } from '@/server/store';
import { stepStart, withJob } from '@/server/progress';
import { requireProject } from '@/server/session';

const TRANSCRIBE_STEPS = [
  { key: 'transcribe', label: 'Uitschrijven' },
  { key: 'speakers', label: 'Sprekers samenvoegen en rollen bepalen' },
  { key: 'save', label: 'Opslaan' },
];

type Ctx = { params: Promise<{ projectId: string }> };

/** Maximale grootte per bestand (standaard 500 MB; aan te passen met MAX_UPLOAD_MB). */
const MAX_MB = Number(process.env.MAX_UPLOAD_MB ?? 500);
const MAX_BYTES = MAX_MB * 1024 * 1024;

// Uitlezen van scans, afbeeldingen en audio door AI kan even duren.
export const maxDuration = 300;

export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId } = await params;
    await requireProject(projectId);
    return json(await listSources(projectId));
  });
}

/**
 * Twee varianten:
 * - multipart/form-data met één of meer "files" + timeDimension + purpose
 * - JSON { name, text, timeDimension, purpose } voor geplakte tekst
 */
export async function POST(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId } = await params;
    const { user } = await requireProject(projectId);
    const contentType = req.headers.get('content-type') ?? '';

    if (contentType.includes('application/json')) {
      const body = await req.json();
      const text = requireString(body.text, 'text', 2_000_000);
      const source = await createSource(
        projectId,
        {
          name: requireString(body.name, 'name', 200),
          mimeType: 'text/plain',
          size: Buffer.byteLength(text),
          timeDimension: timeDimension(body.timeDimension),
          purpose: purpose(body.purpose),
          status: 'ok',
        },
        text,
      );
      return json([source], 201);
    }

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      throw new BadRequest(`Het bestand kon niet worden ontvangen. Is het groter dan ${MAX_MB} MB?`);
    }
    const files = form.getAll('files').filter((f): f is File => f instanceof File);
    if (files.length === 0) throw new BadRequest('Geen bestanden ontvangen.');

    // Een lange opname die in de browser is opgedeeld: alle delen uitschrijven en samenvoegen tot één bron.
    const combineAs = form.get('combineAs');
    if (typeof combineAs === 'string' && combineAs.trim()) return withJob(form.get('jobId'), user.id, TRANSCRIBE_STEPS, async () => {
      stepStart('transcribe');
      let text = '';
      let note = '';
      let error: string | undefined;
      try {
        const parts = await Promise.all(files.map(async (f) => ({ name: f.name, type: f.type, data: Buffer.from(await f.arrayBuffer()) })));
        const count = Number(form.get('speakerCount'));
        ({ text, note } = await transcribeParts(parts, { speakerCount: count >= 1 && count <= 20 ? Math.round(count) : undefined }));
      } catch (e) {
        error = (e as Error).message;
      }
      stepStart('save', 'Transcript opslaan');
      const method = `Audio uitgeschreven in ${files.length} ${files.length === 1 ? 'deel' : 'delen'}, ${note} — controleer de tekst`;
      // Opnieuw uitschrijven van een bestaande bron: alleen de tekst vervangen.
      const replaceId = form.get('replaceId');
      if (typeof replaceId === 'string' && replaceId) {
        await getSource(projectId, replaceId);
        if (!text.trim()) throw new BadRequest(error ?? 'Er is geen tekst uit de opname gekomen.');
        return json([await replaceSourceText(projectId, replaceId, text, { method, error: undefined, status: 'ok' })], 200);
      }
      // Het originele opnamebestand bewaren (om af te spelen en later opnieuw uit te schrijven).
      const original = form.get('original');
      const originalFile = original instanceof File ? original : undefined;
      const source = await createSource(
        projectId,
        {
          name: combineAs.slice(0, 200),
          fileName: originalFile?.name,
          mimeType: originalFile?.type || 'audio/wav',
          size: originalFile?.size ?? (Number(form.get('originalSize')) || files.reduce((t, f) => t + f.size, 0)),
          timeDimension: timeDimension(form.get('timeDimension')),
          purpose: purpose(form.get('purpose')),
          status: text.trim() ? 'ok' : 'error',
          error,
          method,
        },
        text,
        originalFile ? Buffer.from(await originalFile.arrayBuffer()) : undefined,
      );
      return json([source], 201);
    });

    const created = [];
    for (const file of files) {
      if (file.size > MAX_BYTES) throw new BadRequest(`${file.name} is groter dan ${MAX_MB} MB.`);
      const buffer = Buffer.from(await file.arrayBuffer());
      const { text, error, method } = await extractText(file.name, file.type, buffer);
      created.push(
        await createSource(
          projectId,
          {
            name: file.name,
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
            timeDimension: timeDimension(form.get('timeDimension')),
            purpose: purpose(form.get('purpose')),
            status: error && !text.trim() ? 'error' : 'ok',
            error,
            method,
          },
          text,
          buffer,
        ),
      );
    }
    return json(created, 201);
  });
}

function timeDimension(v: unknown): TimeDimension {
  return TIME_DIMENSIONS.includes(v as TimeDimension) ? (v as TimeDimension) : 'Huidig';
}
function purpose(v: unknown): string | undefined {
  return typeof v === 'string' && (PURPOSES as readonly string[]).includes(v) ? v : undefined;
}
