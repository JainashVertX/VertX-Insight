import 'server-only';
import { checkQuotes, flowToBpmnXml, normalizeFlow, type ProcessFlow } from '@/core';
import type { Analysis, AnalysisVersion } from '@/lib/types';
import { getSourceText, listVersions, newId, saveAnalysis, saveVersions } from './store';

// Alle wijzigingen aan een analyse lopen hierlangs, zodat er altijd een versie
// wordt vastgelegd en citaten opnieuw worden gecontroleerd.

const MERGE_WINDOW_MS = 10 * 60 * 1000; // handmatige diagramwijzigingen binnen 10 min = één versie

export async function recordVersion(analysis: Analysis, note: string, author: string, opts: { mergeSameNote?: boolean } = {}) {
  const versions = await listVersions(analysis.projectId, analysis.id);
  const now = new Date();
  const last = versions[versions.length - 1];
  const entry: AnalysisVersion = {
    id: newId(),
    createdAt: now.toISOString(),
    author,
    note,
    flow: analysis.flow,
    bpmnXml: analysis.bpmnXml,
  };
  if (opts.mergeSameNote && last && last.note === note && last.author === author && now.getTime() - Date.parse(last.createdAt) < MERGE_WINDOW_MS) {
    versions[versions.length - 1] = { ...entry, id: last.id };
  } else {
    versions.push(entry);
  }
  await saveVersions(analysis.projectId, analysis.id, versions);
}

/** Nieuwe Flow doorvoeren: valideren, citaten controleren, eventueel model opnieuw berekenen, versie vastleggen. */
export async function applyFlow(
  analysis: Analysis,
  rawFlow: unknown,
  opts: { regenerate: boolean; note: string; author: string },
): Promise<Analysis> {
  const { flow, issues } = normalizeFlow(rawFlow);
  const texts = await Promise.all(analysis.primarySourceIds.map((id) => getSourceText(analysis.projectId, id).catch(() => '')));
  const checked = checkQuotes(flow, texts.filter(Boolean));
  const now = new Date().toISOString();
  analysis.flow = checked.flow;
  analysis.issues = [...issues, ...checked.issues];
  analysis.flowUpdatedAt = now;
  if (opts.regenerate) {
    analysis.bpmnXml = flowToBpmnXml(analysis.flow);
    analysis.modelGeneratedFrom = now;
  }
  analysis.updatedAt = now;
  await saveAnalysis(analysis);
  await recordVersion(analysis, opts.note, opts.author);
  return analysis;
}

export async function applyModelXml(analysis: Analysis, xml: string, author: string) {
  analysis.bpmnXml = xml;
  analysis.updatedAt = new Date().toISOString();
  await saveAnalysis(analysis);
  await recordVersion(analysis, 'Diagram handmatig aangepast', author, { mergeSameNote: true });
  return analysis;
}

export async function regenerateModel(analysis: Analysis, author: string) {
  analysis.bpmnXml = flowToBpmnXml(analysis.flow);
  analysis.modelGeneratedFrom = analysis.flowUpdatedAt;
  analysis.updatedAt = new Date().toISOString();
  await saveAnalysis(analysis);
  await recordVersion(analysis, 'Model opnieuw gegenereerd', author);
  return analysis;
}

export async function restoreVersion(analysis: Analysis, versionId: string, author: string) {
  const versions = await listVersions(analysis.projectId, analysis.id);
  const v = versions.find((x) => x.id === versionId);
  if (!v) throw new Error('Versie niet gevonden');
  const now = new Date().toISOString();
  analysis.flow = v.flow as ProcessFlow;
  analysis.bpmnXml = v.bpmnXml;
  analysis.flowUpdatedAt = now;
  analysis.modelGeneratedFrom = now;
  analysis.updatedAt = now;
  await saveAnalysis(analysis);
  const when = new Date(v.createdAt).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' });
  await recordVersion(analysis, `Teruggezet naar versie van ${when} ("${v.note}")`, author);
  return analysis;
}
