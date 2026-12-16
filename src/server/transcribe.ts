import 'server-only';
import { generateJson } from './generate';
import { stepProgress, stepStart } from './progress';
import { alignTextToSpeakers, type Segment, type TextSeg } from './transcriptAlign';

export { alignTextToSpeakers };

// Audio uitschrijven mét sprekerherkenning (diarisatie).
// - Model: gpt-4o-transcribe-diarize (OpenAI-compatibel /audio/transcriptions), response_format diarized_json.
// - Lange opnames komen in delen binnen. Uit deel 1 knippen we per spreker een kort stukje audio en sturen dat
//   als "bekende spreker" mee met de volgende delen, zodat Spreker A in elk deel dezelfde persoon blijft.
// - Daarna leidt de AI uit de inhoud af wie welke rol heeft (interviewer, teamleider…), als suggestie.
// Zonder diarisatiemodel (TRANSCRIBE_MODEL=whisper-1 o.i.d.) wordt gewone tekst teruggegeven.

export type { Segment };

// Moet gelijk zijn aan PART_SECONDS in src/lib/audioSplit.ts (wordt alleen gebruikt als de duur niet uit de WAV te lezen is).
const PART_SECONDS = 5 * 60;
const ATTEMPTS = 3;

/** Maakt van Node's nietszeggende "fetch failed" een begrijpelijke melding. */
export function explainNetworkError(e: unknown, host: string): string {
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = err.cause?.code ?? '';
  if (err.name === 'TimeoutError' || err.name === 'AbortError')
    return `De transcriptiedienst gaf niet op tijd antwoord. Verhoog LLM_TIMEOUT_MS in .env.local of probeer het later opnieuw.`;
  if (code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT')
    return `De transcriptiedienst (${host}) deed er langer dan 5 minuten over voor één deel van de opname.`;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    return `${host} is niet te vinden. Controleer de internetverbinding (of TRANSCRIBE_BASE_URL).`;
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'UND_ERR_SOCKET' || code === 'EPIPE')
    return `De verbinding met ${host} werd verbroken (${code}). Vaak komt dit door wifi, een VPN of een bedrijfsfirewall/proxy.`;
  if (/certificate|CERT|SELF_SIGNED/i.test(code + (err.cause?.message ?? '')))
    return `De verbinding met ${host} werd geweigerd door een certificaatprobleem (${code || err.cause?.message}). Dit komt meestal door een bedrijfsproxy die het verkeer onderschept.`;
  return `Geen verbinding met ${host}: ${err.cause?.message ?? err.message ?? String(e)}${code ? ` (${code})` : ''}`;
}

const isNetworkError = (e: unknown) => e instanceof TypeError || (e as { name?: string })?.name === 'TimeoutError';

function config() {
  const key = process.env.TRANSCRIBE_API_KEY ?? (process.env.LLM_PROVIDER === 'openai' ? process.env.OPENAI_API_KEY : undefined);
  if (!key)
    throw new Error(
      'Audio uitschrijven is niet ingesteld. Anthropic kan geen audio verwerken; zet TRANSCRIBE_API_KEY (een OpenAI-compatibele sleutel) in .env.local en herstart de server.',
    );
  const model = process.env.TRANSCRIBE_MODEL ?? 'gpt-4o-transcribe-diarize';
  return {
    key,
    model,
    base: (process.env.TRANSCRIBE_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, ''),
    diarize: /diarize/.test(model) && process.env.TRANSCRIBE_DIARIZE !== 'false',
  };
}

let languageUnsupported = false;

type ApiBody = {
  text?: string;
  segments?: { speaker?: string; start?: number; end?: number; text?: string }[];
  words?: { word?: string; start?: number; end?: number }[];
};

// Het diarisatiemodel herkent sprekers goed, maar glijdt bij Nederlands vaak over in (half) Engels vertalen en
// negeert daarbij de taalhint. Daarom halen we de tekst apart op met een model dat de taal wél afdwingt (met tijden
// per zin en per woord) en koppelen die tekst op tijd aan de sprekers. TRANSCRIBE_TEXT_MODEL=off zet dit uit.
const textModel = () => {
  const m = process.env.TRANSCRIBE_TEXT_MODEL ?? 'whisper-1';
  return m === 'off' || m === 'false' || !m ? undefined : m;
};


/**
 * Eén verzoek naar de transcriptiedienst. Met `textModel` wordt alleen de tekst opgehaald (met tijden per zin en per
 * woord, gedwongen in de opgegeven taal); anders het diarisatiemodel (met sprekers).
 */
async function callApi(file: { name: string; type: string; data: Buffer }, refs?: { names: string[]; refs: string[] }, textModel?: string): Promise<ApiBody> {
  const c = config();
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file.data)], { type: file.type || 'application/octet-stream' }), file.name);
  form.append('model', textModel ?? c.model);
  if (textModel) {
    form.append('language', process.env.TRANSCRIBE_LANGUAGE ?? 'nl');
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');
    form.append('timestamp_granularities[]', 'word');
  } else if (c.diarize) {
    form.append('response_format', 'diarized_json');
    form.append('chunking_strategy', 'auto');
    // Zonder taalhint glijdt het diarisatiemodel bij Nederlands soms over in (letterlijk) Engels vertalen.
    const lang = process.env.TRANSCRIBE_LANGUAGE ?? 'nl';
    if (lang && lang !== 'auto' && !languageUnsupported) form.append('language', lang);
    for (const n of refs?.names ?? []) form.append('known_speaker_names[]', n);
    for (const r of refs?.refs ?? []) form.append('known_speaker_references[]', r);
  } else {
    form.append('language', process.env.TRANSCRIBE_LANGUAGE ?? 'nl');
    form.append('response_format', 'json');
  }
  const host = new URL(c.base).host;
  let res: Response | undefined;
  let text = '';
  for (let attempt = 1; ; attempt++) {
    try {
      res = await fetch(`${c.base}/audio/transcriptions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${c.key}` },
        body: form,
        signal: AbortSignal.timeout(Number(process.env.LLM_TIMEOUT_MS ?? 600_000)),
      });
      text = await res.text();
      // Tijdelijke fouten aan de kant van de dienst: nog eens proberen.
      if ((res.status === 429 || res.status >= 500) && attempt < ATTEMPTS) {
        console.warn(`[AI] transcriptie ${file.name}: ${res.status}, poging ${attempt + 1}…`);
        await new Promise((r) => setTimeout(r, attempt * 5000));
        continue;
      }
      break;
    } catch (e) {
      const why = explainNetworkError(e, host);
      console.warn(`[AI] transcriptie ${file.name} poging ${attempt} mislukt: ${why}`, (e as { cause?: unknown }).cause ?? e);
      if (!isNetworkError(e) || attempt >= ATTEMPTS) throw new Error(`Audio uitschrijven mislukt (${file.name}): ${why}`);
      await new Promise((r) => setTimeout(r, attempt * 5000));
    }
  }
  if (res.status === 400 && !textModel && c.diarize && !languageUnsupported && /language/i.test(text)) {
    // Dienst accepteert de taalhint niet: onthouden en zonder opnieuw.
    languageUnsupported = true;
    console.warn('[AI] transcriptiedienst accepteert geen taalhint; verder zonder.');
    return callApi(file, refs);
  }
  if (!res.ok) throw new Error(`Transcriptie mislukt (${res.status}): ${text.slice(0, 300)}`);
  let body: ApiBody;
  try {
    body = JSON.parse(text);
  } catch {
    body = { text };
  }
  console.log(`[AI] audio uitgeschreven met ${textModel ?? c.model}: ${(body.text ?? '').length} tekens${body.segments ? `, ${body.segments.length} fragmenten` : ''}`);
  return body;
}

/** Schrijft één of meer opeenvolgende audiodelen uit en geeft een opgemaakt transcript terug. */
export async function transcribeParts(
  files: { name: string; type: string; data: Buffer }[],
  opts: { speakerCount?: number } = {},
): Promise<{ text: string; note: string }> {
  const c = config();
  type Body = Awaited<ReturnType<typeof callApi>>;
  const offsets: number[] = [];
  for (const [i, f] of files.entries()) offsets.push(i === 0 ? 0 : offsets[i - 1] + partSeconds(files[i - 1].data));

  // Deel 1 eerst: daaruit knippen we per spreker een stukje audio, zodat Spreker A in elk deel dezelfde persoon is.
  // Daarna alle overige delen tegelijk (standaard 4 tegelijk), wat bij lange opnames veel tijd scheelt.
  const bodies: Body[] = new Array(files.length);
  const t0 = Date.now();
  const minutes = Math.round(offsets[offsets.length - 1] / 60 + partSeconds(files[files.length - 1].data) / 60);
  const tmOn = c.diarize && !!textModel();
  const totalCalls = files.length * (tmOn ? 2 : 1);
  let doneCalls = 0;
  const tick = () => {
    doneCalls++;
    const parts = Math.min(files.length, Math.floor(doneCalls / (tmOn ? 2 : 1)));
    stepProgress(doneCalls / totalCalls, `${parts} van ${files.length} ${files.length === 1 ? 'deel' : 'delen'} klaar`);
  };
  const allWav = files.every((f) => wavInfo(f.data));
  stepStart('transcribe', `${files.length} ${files.length === 1 ? 'deel' : 'delen'}${allWav ? ` (≈ ${Math.max(1, minutes)} min audio)` : ''}`);
  stepProgress(0.02);
  // Tekst in de juiste taal: tegelijk met de sprekerherkenning ophalen.
  const tm = c.diarize ? textModel() : undefined;
  const texts: (ApiBody | undefined)[] = new Array(files.length);
  let textFailed = '';
  const textRun = tm
    ? (async () => {
        let n = 0;
        await Promise.all(
          Array.from({ length: Math.min(Math.max(1, Number(process.env.TRANSCRIBE_CONCURRENCY ?? 4)), files.length) }, async () => {
            while (n < files.length) {
              const i = n++;
              texts[i] = await callApi(files[i], undefined, tm).catch((e) => {
                textFailed = (e as Error).message;
                return undefined;
              });
              tick();
            }
          }),
        );
      })()
    : Promise.resolve();
  bodies[0] = await callApi(files[0]);
  tick();
  const refs = c.diarize && files.length > 1 && bodies[0].segments?.length ? speakerReferences(files[0].data, bodies[0].segments) : undefined;
  let refsFailed = false;
  const usedRefs: boolean[] = [];
  const one = async (i: number) => {
    try {
      usedRefs[i] = !!refs && !refsFailed;
      bodies[i] = await callApi(files[i], usedRefs[i] ? refs : undefined);
    } catch (e) {
      if (!refs || /verbinding|niet te vinden|op tijd|certificaat/i.test((e as Error).message)) throw e;
      // Sommige diensten accepteren geen referentie-audio: dan zonder opnieuw.
      refsFailed = true;
      usedRefs[i] = false;
      bodies[i] = await callApi(files[i]);
    }
    tick();
  };
  const concurrency = Math.max(1, Number(process.env.TRANSCRIBE_CONCURRENCY ?? 4));
  let next = 1;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, files.length - 1) }, async () => {
      while (next < files.length) await one(next++);
    }),
  );
  await textRun;
  if (textFailed) console.warn(`[AI] tekst in ${process.env.TRANSCRIBE_LANGUAGE ?? 'nl'} ophalen mislukt (${textFailed}); tekst van het sprekermodel gebruikt.`);
  if (files.length > 1) console.log(`[AI] ${files.length} audiodelen uitgeschreven in ${Math.round((Date.now() - t0) / 1000)} s`);

  // Alles weer aan elkaar: één doorlopend transcript met doorlopende tijden.
  const segments: Segment[] = [];
  const plain: string[] = [];
  for (const [i, body] of bodies.entries()) {
    if (c.diarize && body.segments?.length) {
      // Tekst uit het taalmodel aan de sprekers koppelen (als die er is), anders de tekst van het sprekermodel.
      const raw = body.segments.map((s) => ({ speaker: String(s.speaker ?? '?'), start: s.start ?? 0, end: s.end ?? 0, text: s.text ?? '' }));
      const tb = texts[i];
      const source =
        tb?.segments?.length ? alignTextToSpeakers(raw, tb.segments as TextSeg[], tb.words ?? []) : raw;
      for (const s of source) {
        if (!s.text?.trim()) continue;
        // Sprekers die niet als bekende stem zijn meegegeven, zijn per deel los genummerd: dus per deel apart houden
        // ("C-2" = C uit deel 2). Het samenvoegen hieronder bepaalt wie wie is.
        let speaker = String(s.speaker ?? '?');
        if (i > 0 && !(usedRefs[i] && refs?.names.includes(speaker))) speaker = `${speaker}-${i + 1}`;
        segments.push({ speaker, start: (s.start ?? 0) + offsets[i], end: (s.end ?? 0) + offsets[i], text: s.text.trim() });
      }
    } else if (body.text?.trim()) plain.push(body.text.trim());
  }

  if (!segments.length) return { text: plain.join(' '), note: 'zonder sprekerherkenning' };

  // Het diarisatiemodel deelt één persoon vaak op in meerdere sprekers (stemwisseling, overlap, losse delen).
  // De AI voegt labels samen die aantoonbaar dezelfde persoon zijn en leidt de rollen af. Daarna A, B, C… op volgorde.
  const found = [...new Set(segments.map((s) => s.speaker))];
  let header = '';
  let merged = 0;
  if (found.length > 1) {
    stepStart('speakers', `${found.length} stemmen gevonden; dubbele samenvoegen en rollen bepalen`);
    const r = await consolidateSpeakers(formatSegments(segments), found, opts.speakerCount).catch((e) => {
      console.warn('[AI] sprekers samenvoegen mislukt:', (e as Error).message);
      return undefined;
    });
    // Lukt samenvoegen niet, dan in elk geval netjes hernummeren (A, B, C… op volgorde van eerste spreekbeurt).
    const map = r?.map ?? new Map(found.map((l, i) => [l, letter(i)]));
    for (const seg of segments) seg.speaker = map.get(seg.speaker) ?? seg.speaker;
    header = r?.header ?? '';
    merged = found.length - new Set(segments.map((s) => s.speaker)).size;
  }
  const speakers = [...new Set(segments.map((s) => s.speaker))];
  const transcript = formatSegments(segments);
  const note = `${speakers.length} spreker${speakers.length === 1 ? '' : 's'} herkend${merged ? ` (${merged} dubbele samengevoegd)` : ''}${files.length > 1 && refsFailed ? ', sprekers per deel apart herkend' : ''}`;
  return { text: `${header}${transcript}`, note };
}

/** Opeenvolgende fragmenten van dezelfde spreker samenvoegen tot één alinea met tijdstip. */
export function formatSegments(segments: Segment[]): string {
  const out: string[] = [];
  let cur: { speaker: string; start: number; end: number; parts: string[] } | null = null;
  for (const s of segments) {
    // zelfde spreker en geen lange stilte ertussen: samenvoegen
    if (cur && cur.speaker === s.speaker && s.start - cur.end < 30) {
      cur.parts.push(s.text);
      cur.end = s.end;
    } else {
      if (cur) out.push(`[${clock(cur.start)}] ${label(cur.speaker)}: ${cur.parts.join(' ')}`);
      cur = { speaker: s.speaker, start: s.start, end: s.end, parts: [s.text] };
    }
  }
  if (cur) out.push(`[${clock(cur.start)}] ${label(cur.speaker)}: ${cur.parts.join(' ')}`);
  return out.join('\n\n');
}

const label = (sp: string) => (/^speaker[_ ]?/i.test(sp) ? sp.replace(/^speaker[_ ]?/i, 'Spreker ') : `Spreker ${sp}`);
const letter = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));
const clock = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Laat de AI bepalen welke sprekerlabels dezelfde persoon zijn en welke rol elke persoon heeft.
 * Geeft een vertaling oud label → nieuw label (A, B, C… in volgorde van eerste spreekbeurt) en de kop met rollen.
 */
async function consolidateSpeakers(transcript: string, labels: string[], expected?: number) {
  const system = [
    'Je krijgt een automatisch uitgeschreven gesprek over een werkproces, met sprekerslabels.',
    'De automatische sprekerherkenning maakt fouten: één persoon wordt vaak opgesplitst in meerdere labels (bijv. als iemand harder gaat praten, bij overlap, of in een later deel van de opname). Er zijn meestal minder echte personen dan labels.',
    'Bepaal per label welke echte persoon het is. Voeg labels samen als de inhoud laat zien dat het dezelfde persoon is: hetzelfde perspectief en dezelfde rol (vragensteller vs. degene die het proces uitlegt), een zin die doorloopt over twee labels, iemand die zijn eigen vraag herhaalt, of een label met maar een paar woorden dat midden in iemands verhaal valt.',
    'Wees zorgvuldig: voeg alleen samen als het aannemelijk is; twee mensen die allebei vragen stellen kunnen echt twee personen zijn.',
    expected ? `De gebruiker geeft aan dat er ${expected} personen aan het gesprek deelnamen. Kom uit op precies ${expected} personen, tenzij dat echt onmogelijk is.` : '',
    'Geef per persoon de rol of functie, afgeleid uit wat die persoon zegt (bijv. "interviewer", "procesbeheerder PLM", "medewerker inkoop"). Een naam alleen als die letterlijk voor die persoon wordt genoemd; anders leeg. Verzin niets.',
    'Antwoord als JSON: {"persons":[{"labels":["Spreker A","Spreker D"],"name":"","role":"…","basis":"korte reden, max. 15 woorden"}]}',
    'Elk label komt in precies één persoon voor.',
  ]
    .filter(Boolean)
    .join('\n');
  const answer = (await generateJson(
    system,
    `Labels: ${labels.map(label).join(', ')}${expected ? `\nAantal personen volgens de gebruiker: ${expected}` : ''}\n\nTRANSCRIPT:\n${transcript.slice(0, 150_000)}`,
    'sprekers herkennen',
  )) as { persons?: { labels?: string[]; name?: string; role?: string; basis?: string }[] };

  // Labels van de AI terugvertalen naar de ruwe labels.
  const byLabel = new Map(labels.map((l) => [label(l), l]));
  const groupOf = new Map<string, number>();
  const persons = (answer.persons ?? []).filter((p) => p.labels?.length);
  persons.forEach((p, i) => {
    for (const l of p.labels!) {
      const raw = byLabel.get(l) ?? byLabel.get(label(l));
      if (raw && !groupOf.has(raw)) groupOf.set(raw, i);
    }
  });
  if (!groupOf.size) return undefined;
  // Labels die de AI vergat: eigen persoon.
  let extra = persons.length;
  for (const l of labels) if (!groupOf.has(l)) groupOf.set(l, extra++);

  // Nieuwe letters in volgorde van eerste spreekbeurt (labels staan al in die volgorde).
  const letterOf = new Map<number, string>();
  for (const l of labels) {
    const g = groupOf.get(l)!;
    if (!letterOf.has(g)) letterOf.set(g, letter(letterOf.size));
  }
  const map = new Map(labels.map((l) => [l, letterOf.get(groupOf.get(l)!)!]));
  const lines = [...letterOf].map(([g, letter]) => {
    const p = persons[g];
    return p?.role ? `- Spreker ${letter}${p.name ? ` (${p.name})` : ''}: ${p.role}${p.basis ? ` — ${p.basis}` : ''}` : '';
  });
  const header = lines.some(Boolean)
    ? ['## Sprekers (samengevoegd en rollen afgeleid door AI — controleer)', ...lines.filter(Boolean), '', '## Transcript', '', ''].join('\n')
    : '';
  return { map, header };
}

/**
 * Knipt per spreker (max. 4) een fragment van 2–10 seconden uit een 16-bit PCM WAV (zoals de browser die maakt)
 * en geeft dat als data-URL terug voor known_speaker_references.
 */
export function speakerReferences(wav: Buffer, segs: { speaker?: string; start?: number; end?: number }[]): { names: string[]; refs: string[] } | undefined {
  const info = wavInfo(wav);
  if (!info) return undefined;
  const best = new Map<string, { start: number; end: number }>();
  for (const s of segs) {
    if (!s.speaker || s.start === undefined || s.end === undefined) continue;
    const len = s.end - s.start;
    if (len < 2) continue;
    const prev = best.get(s.speaker);
    if (!prev || len > prev.end - prev.start) best.set(s.speaker, { start: s.start, end: Math.min(s.end, s.start + 10) });
  }
  const names: string[] = [];
  const refs: string[] = [];
  for (const [speaker, r] of [...best].slice(0, 4)) {
    const from = info.dataStart + Math.floor(r.start * info.rate) * info.block;
    const to = Math.min(info.dataEnd, info.dataStart + Math.floor(r.end * info.rate) * info.block);
    if (to - from < info.rate * info.block * 2) continue;
    names.push(speaker);
    refs.push(`data:audio/wav;base64,${makeWav(wav.subarray(from, to), info).toString('base64')}`);
  }
  return names.length >= 2 ? { names, refs } : undefined;
}

/** Duur van een (WAV-)deel in seconden; valt terug op de vaste deellengte. */
function partSeconds(b: Buffer) {
  const info = wavInfo(b);
  return info ? (info.dataEnd - info.dataStart) / (info.rate * info.block) : PART_SECONDS;
}

function wavInfo(b: Buffer) {
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return undefined;
  let p = 12;
  let fmt: { format: number; channels: number; rate: number; bits: number } | undefined;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { format: b.readUInt16LE(p + 8), channels: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === 'data' && fmt) {
      if (fmt.format !== 1 || fmt.bits !== 16) return undefined;
      return { ...fmt, block: fmt.channels * (fmt.bits / 8), dataStart: p + 8, dataEnd: Math.min(b.length, p + 8 + size) };
    }
    p += 8 + size + (size % 2);
  }
  return undefined;
}

function makeWav(pcm: Buffer, f: { channels: number; rate: number; bits: number; block: number }) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(f.channels, 22);
  h.writeUInt32LE(f.rate, 24);
  h.writeUInt32LE(f.rate * f.block, 28);
  h.writeUInt16LE(f.block, 32);
  h.writeUInt16LE(f.bits, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
