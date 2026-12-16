import { BadRequest, handle, json, requireString } from '@/server/http';
import { generateJson } from '@/server/generate';
import { describeTree, portalSystemPrompt, sanitizePage } from '@/server/portal';
import { stepStart, withJob } from '@/server/progress';
import { listLibrary, listProcesses } from '@/server/registry';
import { requireWorkspaceEditor } from '@/server/registryAccess';

const STEPS = [
  { key: 'read', label: 'Proceshuis lezen' },
  { key: 'generate', label: 'Voorpagina ontwerpen' },
  { key: 'save', label: 'Controleren' },
];

/** AI ontwerpt een nieuwe voorpagina of past de huidige aan. Wordt niet opgeslagen: de gebruiker beoordeelt eerst. */
export async function POST(req: Request) {
  return handle(async () => {
    const { ws, user, workspace } = await requireWorkspaceEditor();
    const body = await req.json();
    const instruction = typeof body.instruction === 'string' ? body.instruction.slice(0, 3000) : '';
    const mode = body.mode === 'aanpassen' ? 'aanpassen' : 'nieuw';
    if (mode === 'aanpassen' && !instruction.trim()) throw new BadRequest('Beschrijf wat er aan de pagina moet veranderen.');
    return json(
      await withJob(body.jobId, user.id, STEPS, async () => {
        stepStart('read');
        const [list, lib] = await Promise.all([listProcesses(ws), listLibrary(ws)]);
        if (!list.length) throw new BadRequest('Het proceshuis is nog leeg. Voeg eerst processen toe (of zet een model over vanuit Modelleren).');
        const counts = ['rol', 'extern', 'systeem', 'document', 'afdeling'].map((t) => `${t}: ${lib.filter((o) => o.type === t).length}`).join(', ');
        const user_ = [
          `Organisatie / omgeving: ${requireString(workspace.name, 'naam', 200)}`,
          `Bibliotheek (aantallen): ${counts}`,
          `Proceshuis:\n${describeTree(list)}`,
          mode === 'aanpassen'
            ? `HUIDIGE PAGINA (pas deze aan; behoud wat niet genoemd wordt, inclusief id's):\n${JSON.stringify(body.page ?? {}).slice(0, 60_000)}\n\nGEVRAAGDE AANPASSING:\n${instruction}`
            : `WENSEN VAN DE GEBRUIKER:\n${instruction || '(geen specifieke wensen: maak een sterke standaard-voorpagina)'}`,
        ].join('\n\n');
        stepStart('generate', undefined, 9000);
        const answer = await generateJson(portalSystemPrompt(), user_, 'voorpagina ontwerpen');
        stepStart('save');
        const ids = new Set(list.map((p) => p.id));
        const pageIds = new Set<string>((Array.isArray(body.pageIds) ? body.pageIds : []).filter((x: unknown): x is string => typeof x === 'string'));
        const page = sanitizePage({ ...(answer as object), id: (body.page as { id?: string })?.id, isHome: (body.page as { isHome?: boolean })?.isHome }, user.name, ids, pageIds);
        if (!page.blocks.length) throw new Error('De AI gaf geen bruikbare pagina terug. Probeer het opnieuw of formuleer je wens anders.');
        return { page };
      }),
    );
  });
}
