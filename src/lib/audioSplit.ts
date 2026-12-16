'use client';

// Lange opnames in de browser opdelen, zodat elk deel onder de 25 MB-grens van transcriptiediensten blijft.
// De audio wordt gedecodeerd, naar mono 16 kHz omgezet (ruim voldoende voor spraak) en per 5 minuten
// als WAV-bestand (~10 MB, 5 minuten) opgeslagen. Er gaat niets naar buiten; dit gebeurt lokaal in de browser.

const AUDIO_EXT = ['mp3', 'm4a', 'wav', 'webm', 'ogg', 'mp4', 'mpeg', 'mpga', 'aac', 'flac'];
const SAMPLE_RATE = 16000;
// Delen van 5 minuten (~9,6 MB): elk deel is dan ruim binnen de wachttijd van de transcriptiedienst klaar.
const PART_SECONDS = 5 * 60;
/** Boven deze grootte wordt een audiobestand opgedeeld. */
export const SPLIT_ABOVE_BYTES = 24 * 1024 * 1024;

export function isAudio(file: File) {
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  return file.type.startsWith('audio/') || AUDIO_EXT.includes(ext) || (file.type === 'video/webm' && ext === 'webm');
}

export async function splitAudio(file: File, onProgress?: (msg: string) => void): Promise<File[]> {
  onProgress?.('Audio inlezen…');
  const data = await file.arrayBuffer();
  // decodeAudioData zet de audio meteen om naar de samplefrequentie van de context (16 kHz).
  const ctx = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  let buffer: AudioBuffer;
  try {
    buffer = await ctx.decodeAudioData(data);
  } catch {
    throw new Error(`${file.name} kon niet worden ingelezen. Sla de opname op als mp3 of wav en probeer het opnieuw.`);
  }
  // naar mono mixen
  const mono = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / buffer.numberOfChannels;
  }
  const perPart = PART_SECONDS * buffer.sampleRate;
  const count = Math.max(1, Math.ceil(mono.length / perPart));
  const base = file.name.replace(/\.[^.]+$/, '');
  const parts: File[] = [];
  for (let p = 0; p < count; p++) {
    onProgress?.(`Audio opdelen (${p + 1}/${count})…`);
    const slice = mono.subarray(p * perPart, Math.min(mono.length, (p + 1) * perPart));
    parts.push(new File([encodeWav(slice, buffer.sampleRate)], `${base} (deel ${p + 1} van ${count}).wav`, { type: 'audio/wav' }));
  }
  return parts;
}

function encodeWav(samples: Float32Array, rate: number): ArrayBuffer {
  const out = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(out);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out;
}
