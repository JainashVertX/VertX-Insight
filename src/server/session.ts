import 'server-only';
import { current, requireEditor, requireUser } from './auth';
import { getProject, NotFoundError } from './store';

/** Naam van de ingelogde gebruiker voor versies en chat. */
export async function authorName(): Promise<string> {
  return (await current())?.user.name ?? 'Onbekend';
}

/** Ingelogd én het project hoort bij de huidige workspace; anders 'niet gevonden'. */
export async function requireProject(projectId: string) {
  const c = requireEditor(await requireUser()); // Modelleren is niet voor lezers
  const project = await getProject(projectId);
  if (project.workspaceId && project.workspaceId !== c.workspace.id) throw new NotFoundError();
  if (!project.workspaceId) throw new NotFoundError(); // oude projecten eerst via de projectlijst toewijzen
  return { ...c, project };
}
