import { handle, json } from '@/server/http';
import { fullProcesses, listLibrary, listRelations } from '@/server/registry';
import { requireWorkspace } from '@/server/registryAccess';

/**
 * Gegevens voor analyses (?voor=analyse, alleen bewerkers) of het proceshandboek (?voor=handboek, met procesplaten).
 * Lezers krijgen alleen de gepubliceerde stand.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const { ws, role, workspace } = await requireWorkspace();
    const reader = role === 'lezer';
    const voor = new URL(req.url).searchParams.get('voor') === 'handboek' ? 'handboek' : 'analyse';
    const [processes, library, relations] = await Promise.all([
      fullProcesses(ws, { reader, withXml: voor === 'handboek' }),
      listLibrary(ws),
      reader ? Promise.resolve([]) : listRelations(ws),
    ]);
    return json({ orgName: workspace.name, processes, library, objectRelations: relations.filter((r) => r.category === 'beheerst') });
  });
}
