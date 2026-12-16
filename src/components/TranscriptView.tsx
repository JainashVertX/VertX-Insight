'use client';

import { useMemo, useRef, useState } from 'react';

// Toont een uitgeschreven gesprek met sprekers: kleur per spreker, tijdstippen om naar te springen,
// en (als het origineel bewaard is) een speler erboven. Sprekers kun je hernoemen en samenvoegen.

const COLORS = ['#4240A6', '#1F7A14', '#B45309', '#0E7490', '#9D174D', '#4D7C0F', '#7C3AED', '#B91C1C', '#0369A1', '#78716C'];

interface Turn {
  time: string;
  seconds: number;
  speaker: string;
  text: string;
}

/** Herkent ons transcriptformaat: "[m:ss] Spreker A: tekst". */
export function parseTranscript(text: string): { header: string[]; turns: Turn[] } | null {
  const turns: Turn[] = [];
  const header: string[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const m = block.match(/^\[(\d+:\d{2}(?::\d{2})?)\]\s+([^:\n]{1,60}):\s([\s\S]*)$/);
    if (m) {
      const parts = m[1].split(':').map(Number);
      const seconds = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
      turns.push({ time: m[1], seconds, speaker: m[2].trim(), text: m[3].trim() });
    } else if (!turns.length) {
      for (const line of block.split('\n')) if (line.trim() && !/^## Transcript/.test(line)) header.push(line.trim());
    }
  }
  return turns.length >= 2 ? { header, turns } : null;
}

const HEADER_LINE = /^- (.+?)(?: \(([^)]*)\))?: (.+)$/;

/** Hernoemt of voegt sprekers samen en zet het transcript weer in hetzelfde formaat. */
export function rewriteSpeakers(text: string, from: string, to: string): string {
  const parsed = parseTranscript(text);
  if (!parsed || !to.trim() || from === to) return text;
  const target = to.trim().replace(/[:\n]/g, ' ').slice(0, 60);
  const merging = parsed.turns.some((t) => t.speaker === target);

  // Kop: bij samenvoegen de regel van de oude spreker weg; bij hernoemen het label aanpassen.
  const header: string[] = [];
  for (const line of parsed.header) {
    const m = line.match(HEADER_LINE);
    if (m && m[1] === from) {
      if (!merging) header.push(`- ${target}${m[2] ? ` (${m[2]})` : ''}: ${m[3]}`);
    } else header.push(line);
  }

  // Beurten: label vervangen en opeenvolgende beurten van dezelfde spreker samenvoegen.
  const turns: Turn[] = [];
  for (const t of parsed.turns) {
    const speaker = t.speaker === from ? target : t.speaker;
    const prev = turns[turns.length - 1];
    if (prev && prev.speaker === speaker) prev.text += ` ${t.text}`;
    else turns.push({ ...t, speaker });
  }

  const head = header.length ? `${header.join('\n')}\n\n## Transcript\n\n` : '';
  return head + turns.map((t) => `[${t.time}] ${t.speaker}: ${t.text}`).join('\n\n');
}

export function TranscriptView({ text, audioUrl, onSave }: { text: string; audioUrl?: string; onSave?: (text: string) => Promise<void> }) {
  const parsed = useMemo(() => parseTranscript(text), [text]);
  const audio = useRef<HTMLAudioElement>(null);
  const [edit, setEdit] = useState<{ speaker: string; name: string; mergeInto: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  if (!parsed) return <div className="preview-text">{text || '(geen tekst)'}</div>;

  const speakers = [...new Set(parsed.turns.map((t) => t.speaker))];
  const color = (sp: string) => COLORS[speakers.indexOf(sp) % COLORS.length];
  // Rollen uit de kop ("- Spreker A: interviewer — …")
  const roles = new Map<string, string>();
  for (const line of parsed.header) {
    const m = line.match(HEADER_LINE);
    if (m) roles.set(m[1], `${m[2] ? `${m[2]}, ` : ''}${m[3]}`);
  }
  const turnsOf = (sp: string) => parsed.turns.filter((t) => t.speaker === sp).length;
  const seek = (s: number) => {
    if (!audio.current) return;
    audio.current.currentTime = s;
    audio.current.play().catch(() => {});
  };
  async function apply() {
    if (!edit || !onSave) return;
    const to = edit.mergeInto || edit.name;
    const next = rewriteSpeakers(text, edit.speaker, to);
    if (next === text) return setEdit(null);
    setSaving(true);
    setError('');
    try {
      await onSave(next);
      setEdit(null);
    } catch (e) {
      setError((e as Error).message);
    }
    setSaving(false);
  }

  return (
    <div className="stack">
      {audioUrl && <audio ref={audio} controls preload="metadata" src={audioUrl} style={{ width: '100%' }} />}
      <div className="transcript-legend">
        {speakers.map((sp) => (
          <button
            key={sp}
            type="button"
            className={`transcript-speaker-chip${edit?.speaker === sp ? ' active' : ''}`}
            title={onSave ? `${roles.get(sp) ? `${roles.get(sp)}\n` : ''}Klik om te hernoemen of samen te voegen` : roles.get(sp)}
            disabled={!onSave}
            onClick={() => setEdit(edit?.speaker === sp ? null : { speaker: sp, name: sp, mergeInto: '' })}
          >
            <span className="dot" style={{ background: color(sp) }} />
            {sp}
            {roles.get(sp) && <span className="muted small"> · {roles.get(sp)!.split(' — ')[0]}</span>}
          </button>
        ))}
      </div>
      {edit && (
        <div className="transcript-edit">
          <div className="small muted">
            <b style={{ color: color(edit.speaker) }}>{edit.speaker}</b> · {turnsOf(edit.speaker)} spreekbeurt{turnsOf(edit.speaker) === 1 ? '' : 'en'}
          </div>
          <label className="field">
            Naam of rol
            <input
              className="input"
              value={edit.name}
              disabled={!!edit.mergeInto}
              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              placeholder="bijv. Interviewer of Jan (PLM)"
            />
          </label>
          {speakers.length > 1 && (
            <label className="field">
              Of: is dezelfde persoon als
              <select className="input" value={edit.mergeInto} onChange={(e) => setEdit({ ...edit, mergeInto: e.target.value })}>
                <option value="">— niet samenvoegen —</option>
                {speakers
                  .filter((s) => s !== edit.speaker)
                  .map((s) => (
                    <option key={s} value={s}>
                      {s}
                      {roles.get(s) ? ` · ${roles.get(s)!.split(' — ')[0]}` : ''}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {error && <div className="error-box small">{error}</div>}
          <div className="row" style={{ gap: 8 }}>
            <button className="btn primary" onClick={apply} disabled={saving || (!edit.mergeInto && !edit.name.trim())}>
              {saving ? 'Opslaan…' : edit.mergeInto ? `Samenvoegen met ${edit.mergeInto}` : 'Opslaan'}
            </button>
            <button className="btn" onClick={() => setEdit(null)} disabled={saving}>
              Annuleren
            </button>
          </div>
          <div className="muted small">Wijzigingen gelden voor nieuwe analyses; bestaande analyses blijven zoals ze zijn.</div>
        </div>
      )}
      {roles.size > 0 && <div className="muted small">Rollen zijn door AI afgeleid uit het gesprek. Controleer ze; klik op een spreker om te hernoemen of samen te voegen.</div>}
      {!roles.size && onSave && <div className="muted small">Klik op een spreker om die te hernoemen of samen te voegen met een andere spreker.</div>}
      <div className="transcript">
        {parsed.turns.map((t, i) => (
          <div key={i} className="transcript-turn">
            <button className="transcript-time" onClick={() => seek(t.seconds)} disabled={!audioUrl} title={audioUrl ? 'Afspelen vanaf hier' : undefined}>
              {t.time}
            </button>
            <div>
              <span className="transcript-name" style={{ color: color(t.speaker) }}>
                {t.speaker}:
              </span>{' '}
              {t.text}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
