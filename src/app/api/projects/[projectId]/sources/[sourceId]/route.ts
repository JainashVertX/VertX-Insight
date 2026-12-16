import { PURPOSES, TIME_DIMENSIONS, type TimeDimension } from '@/lib/types';
import { requireProject } from '@/server/session';
import { BadRequest, handle, json } from '@/server/http';
import { deleteSource, getSource, getSourceFile, getSourceText, replaceSourceText, updateSource } from '@/server/store';

type Ctx = { params: Promise<{ projectId: string; sourceId: string }> };

/** ?download=1 → origineel bestand, ?text=1 → geëxtraheerde tekst, anders metadata + tekst. */
export async function GET(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, sourceId } = await params;
    await requireProject(projectId);
    const source = await getSource(projectId, sourceId);
    const url = new URL(req.url);
    // ?stream=1: origineel inline afspelen (audio/video), met ondersteuning voor doorspoelen (Range).
    if (url.searchParams.has('stream') && source.fileName) {
      const file = await getSourceFile(projectId, sourceId);
      const range = req.headers.get('range')?.match(/bytes=(\d*)-(\d*)/);
      const type = source.mimeType.startsWith('video/') && /webm/.test(source.mimeType) ? 'audio/webm' : source.mimeType;
      if (range) {
        const start = range[1] ? Number(range[1]) : 0;
        const end = range[2] ? Math.min(Number(range[2]), file.length - 1) : file.length - 1;
        return new Response(new Uint8Array(file.subarray(start, end + 1)), {
          status: 206,
          headers: { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${file.length}`, 'content-length': String(end - start + 1) },
        });
      }
      return new Response(new Uint8Array(file), { headers: { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': String(file.length) } });
    }
    if (url.searchParams.has('download') && source.fileName) {
      const file = await getSourceFile(projectId, sourceId);
      return new Response(new Uint8Array(file), {
        headers: {
          'content-type': source.mimeType,
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(source.fileName)}`,
        },
      });
    }
    const text = await getSourceText(projectId, sourceId);
    if (url.searchParams.has('text')) {
      return new Response(text, {
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(source.name.replace(/\.[^.]+$/, '') + '.txt')}`,
        },
      });
    }
    return json({ ...source, text });
  });
}

export async function PATCH(req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, sourceId } = await params;
    await requireProject(projectId);
    const body = await req.json();
    const patch: Parameters<typeof updateSource>[2] = {};
    if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim().slice(0, 200);
    if (TIME_DIMENSIONS.includes(body.timeDimension)) patch.timeDimension = body.timeDimension as TimeDimension;
    if (body.purpose === null || body.purpose === '') patch.purpose = undefined;
    else if ((PURPOSES as readonly string[]).includes(body.purpose)) patch.purpose = body.purpose;
    // Transcript aanpassen (sprekers hernoemen/samenvoegen in de app).
    if (typeof body.text === 'string') {
      if (!body.text.trim()) throw new BadRequest('De tekst mag niet leeg zijn.');
      if (body.text.length > 5_000_000) throw new BadRequest('De tekst is te lang.');
      await replaceSourceText(projectId, sourceId, body.text, {});
    }
    return json(await updateSource(projectId, sourceId, patch));
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const { projectId, sourceId } = await params;
    await requireProject(projectId);
    await deleteSource(projectId, sourceId);
    return json({ ok: true });
  });
}
