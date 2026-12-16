// Pure hulpfuncties voor transcripten (zonder serverafhankelijkheden, zodat ze te testen zijn).

export interface Segment {
  speaker: string;
  start: number;
  end: number;
  text: string;
}

export type TextSeg = { start?: number; end?: number; text?: string; no_speech_prob?: number };

/** Koppelt tekst (met tijden) aan sprekers (met tijden). De tekst komt uit een model dat de taal afdwingt; de sprekers uit het diarisatiemodel. */
export function alignTextToSpeakers(turns: Segment[], textSegs: TextSeg[], words: { word?: string; start?: number; end?: number }[]): Segment[] {
  const sorted = [...turns].sort((a, b) => a.start - b.start);
  if (!sorted.length) return [];
  const overlapBy = (from: number, to: number) => {
    const m = new Map<string, number>();
    for (const t of sorted) {
      const o = Math.min(to, t.end) - Math.max(from, t.start);
      if (o > 0) m.set(t.speaker, (m.get(t.speaker) ?? 0) + o);
    }
    return m;
  };
  const nearest = (time: number) => {
    let best = sorted[0];
    let dist = Infinity;
    for (const t of sorted) {
      const d = time < t.start ? t.start - time : time > t.end ? time - t.end : 0;
      if (d < dist) [best, dist] = [t, d];
    }
    return best.speaker;
  };
  const speakerOf = (from: number, to: number) => {
    const m = overlapBy(from, to);
    if (!m.size) return nearest((from + to) / 2);
    return [...m].sort((a, b) => b[1] - a[1])[0][0];
  };

  const out: Segment[] = [];
  for (const ts of textSegs) {
    const text = ts.text?.trim();
    const start = ts.start ?? 0;
    const end = ts.end ?? start;
    if (!text) continue;
    if ((ts.no_speech_prob ?? 0) > 0.6 && !overlapBy(start, end).size) continue; // waarschijnlijk 'tekst' uit stilte
    const m = overlapBy(start, end);
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    const top = [...m].sort((a, b) => b[1] - a[1])[0];
    if (!top || top[1] / total >= 0.75) {
      out.push({ speaker: top ? top[0] : nearest((start + end) / 2), start, end, text });
      continue;
    }
    // Meerdere sprekers in één zin: per woord toewijzen.
    const inSeg = words.filter((w) => (w.start ?? -1) >= start - 0.05 && (w.end ?? Infinity) <= end + 0.05 && w.word?.trim());
    if (!inSeg.length) {
      out.push({ speaker: top[0], start, end, text });
      continue;
    }
    let cur: Segment | undefined;
    for (const w of inSeg) {
      const sp = speakerOf(w.start!, Math.max(w.end!, w.start! + 0.01));
      if (cur && cur.speaker === sp) {
        cur.text += ` ${w.word!.trim()}`;
        cur.end = w.end!;
      } else {
        if (cur) out.push(cur);
        cur = { speaker: sp, start: w.start!, end: w.end!, text: w.word!.trim() };
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}
