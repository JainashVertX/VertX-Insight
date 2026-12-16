import 'server-only';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Veilig lezen en schrijven van JSON-bestanden, ook op Windows.
// Op Windows mislukt het vervangen van een bestand (rename) met EPERM/EBUSY/EACCES zolang een ander proces het
// even open heeft: een tweede verzoek dat tegelijk schrijft, een virusscanner, OneDrive-synchronisatie van het
// bureaublad, enz. Daarom: schrijfacties per bestand na elkaar, en bij zo'n tijdelijke fout kort wachten en opnieuw.

const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES', 'EMFILE', 'ENFILE']);
const isTransient = (e: unknown) => TRANSIENT.has((e as NodeJS.ErrnoException)?.code ?? '');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function retry<T>(fn: () => Promise<T>, attempts = 12): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!isTransient(e) || i >= attempts) throw e;
      await sleep(Math.min(50 * i * i, 1000)); // 50, 200, 450 … ms, samen ruim 6 s
    }
  }
}

const queues = new Map<string, Promise<unknown>>();

/** Schrijft JSON atomisch (eerst naar een tijdelijk bestand) en per bestand één tegelijk. */
export function writeJsonFile(file: string, data: unknown): Promise<void> {
  const prev = queues.get(file) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(() => writeNow(file, JSON.stringify(data, null, 2)));
  queues.set(file, run);
  run.finally(() => queues.get(file) === run && queues.delete(file)).catch(() => undefined);
  return run;
}

async function writeNow(file: string, json: string) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, json, 'utf8');
  try {
    await retry(() => rename(tmp, file));
  } catch (e) {
    // Lukt vervangen echt niet, dan direct overschrijven in plaats van de wijziging kwijt te raken.
    await unlink(tmp).catch(() => undefined);
    if (!isTransient(e)) throw e;
    await retry(() => writeFile(file, json, 'utf8'));
  }
}

/**
 * Leest JSON. Bestaat het bestand niet, dan `undefined`. Een tijdelijke leesfout wordt opnieuw geprobeerd en
 * daarna doorgegeven — nooit stilletjes als "leeg" behandeld, want dan zou de volgende schrijfactie alles wissen.
 */
export async function readJsonFile<T>(file: string): Promise<T | undefined> {
  for (let i = 1; ; i++) {
    let text: string;
    try {
      text = await retry(() => readFile(file, 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw e;
    }
    try {
      return JSON.parse(text) as T;
    } catch (e) {
      // Halverwege een directe overschrijving gelezen: even wachten en opnieuw.
      if (i >= 5) throw e;
      await sleep(100 * i);
    }
  }
}
