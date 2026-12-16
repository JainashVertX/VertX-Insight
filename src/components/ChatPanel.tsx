'use client';

import { useEffect, useRef, useState } from 'react';
import { CHAT_MODES, type ChatMode } from '@/core';
import { api, formatUsage } from '@/lib/api';
import type { Analysis, ChatEntry } from '@/lib/types';

export interface ChatRequest {
  /** Uniek per verzoek, zodat hetzelfde verzoek niet twee keer wordt verstuurd. */
  key: string;
  mode: ChatMode;
  message: string;
  findingIds?: string[];
}

/**
 * Zwevende chat naast de analyse. Modi: Vraag, Challenger en Agent.
 * De agent stelt wijzigingen voor; pas na "Toepassen" worden ze doorgevoerd (met nieuwe versie).
 */
export function ChatPanel({
  base,
  open,
  onOpenChange,
  onAnalysisChanged,
  request,
}: {
  base: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAnalysisChanged: (a: Analysis) => void;
  request?: ChatRequest | null;
}) {
  const [chat, setChat] = useState<ChatEntry[] | null>(null);
  const [mode, setMode] = useState<ChatMode>('vraag');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wide, setWide] = useState(false);
  const handled = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open && chat === null) api<ChatEntry[]>(`${base}/chat`).then(setChat).catch((e) => setError(e.message));
  }, [open, chat, base]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chat, busy]);

  async function send(m: ChatMode, message: string, findingIds?: string[]) {
    if (!message.trim() || busy) return;
    setBusy(true);
    setError('');
    setChat((c) => [...(c ?? []), { id: 'tmp', role: 'user', mode: m, content: message, createdAt: new Date().toISOString() }]);
    try {
      setChat(await api<ChatEntry[]>(`${base}/chat`, { method: 'POST', json: { mode: m, message, findingIds } }));
      setText('');
    } catch (e) {
      setError((e as Error).message);
      setChat((c) => (c ?? []).filter((x) => x.id !== 'tmp'));
    }
    setBusy(false);
  }

  // Verzoek van buitenaf (bijv. "Laat AI doorvoeren" bij een verbetering).
  useEffect(() => {
    if (!request || handled.current === request.key) return;
    handled.current = request.key;
    onOpenChange(true);
    setMode(request.mode);
    send(request.mode, request.message, request.findingIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  async function decide(entry: ChatEntry, action: 'apply' | 'reject') {
    setBusy(true);
    setError('');
    try {
      const res = await api<{ analysis: Analysis; chat: ChatEntry[] }>(`${base}/chat/${entry.id}`, { method: 'POST', json: { action } });
      setChat(res.chat);
      if (action === 'apply') onAnalysisChanged(res.analysis);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  async function clear() {
    if (!confirm('Het gesprek wissen?')) return;
    setChat(await api<ChatEntry[]>(`${base}/chat`, { method: 'DELETE' }));
  }

  if (!open) {
    // Ingeklapt: een vraagbalk onderaan het scherm. Een vraag opent de chat en wordt direct verstuurd.
    return (
      <form
        className="ask-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return onOpenChange(true);
          onOpenChange(true);
          send(mode, text);
        }}
      >
        <span className="ask-bar-mark" aria-hidden="true">✦</span>
        <input
          className="ask-bar-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Vraag iets over dit proces of laat de AI iets aanpassen…"
          aria-label="Vraag aan de AI"
        />
        <select className="ask-bar-mode" value={mode} onChange={(e) => setMode(e.target.value as ChatMode)} aria-label="Soort vraag">
          {CHAT_MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <button className="btn btn-primary">Vraag</button>
      </form>
    );
  }

  const current = CHAT_MODES.find((m) => m.id === mode)!;
  return (
    <div className={`panel chat-panel ${wide ? 'wide' : ''}`}>
      <div className="toolbar">
        <strong className="grow">Chat met AI</strong>
        <button className="btn btn-ghost btn-sm" onClick={clear} title="Gesprek wissen">
          Wissen
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => setWide(!wide)} title="Breder/smaller">
          {wide ? '⇥' : '⇤'}
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => onOpenChange(false)} aria-label="Sluiten">
          ✕
        </button>
      </div>
      <div className="chat-messages">
        {chat === null && <div className="muted small">Laden…</div>}
        {chat?.length === 0 && (
          <div className="muted small">
            Stel een vraag over het proces, laat het model kritisch doorlichten (Challenger) of vraag de Agent om iets aan te passen.
          </div>
        )}
        {chat?.map((m) => (
          <div key={m.id} className={`chat-msg ${m.role}`}>
            <div className="chat-meta">
              {m.role === 'user' ? m.author ?? 'Jij' : 'AI'} · {CHAT_MODES.find((x) => x.id === m.mode)?.label}
              {m.usage?.length ? <span title="AI-verbruik van dit antwoord"> · {formatUsage(m.usage)}</span> : null}
            </div>
            <div className="chat-bubble">{m.content}</div>
            {m.proposal && (
              <div className="chat-proposal">
                <div className="small" style={{ fontWeight: 600, marginBottom: 4 }}>
                  Voorgestelde wijzigingen ({m.proposal.changes.length})
                </div>
                <ul>
                  {m.proposal.changes.slice(0, 30).map((c, i) => (
                    <li key={i}>
                      <span className={`chip ${c.kind === 'toegevoegd' ? 'chip-ok' : c.kind === 'verwijderd' ? 'chip-danger' : 'chip-warn'}`}>{c.kind}</span>{' '}
                      {c.what} “{c.label}”{c.details?.length ? <span className="muted"> — {c.details.join('; ')}</span> : null}
                    </li>
                  ))}
                </ul>
                {m.proposal.status === 'voorgesteld' ? (
                  <div className="row">
                    <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => decide(m, 'apply')}>
                      Toepassen
                    </button>
                    <button className="btn btn-sm" disabled={busy} onClick={() => decide(m, 'reject')}>
                      Afwijzen
                    </button>
                  </div>
                ) : (
                  <span className={`chip ${m.proposal.status === 'toegepast' ? 'chip-ok' : ''}`}>{m.proposal.status}</span>
                )}
              </div>
            )}
            {m.role === 'assistant' && (
              <button className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(m.content)}>
                Kopiëren
              </button>
            )}
          </div>
        ))}
        {busy && <div className="muted small">AI denkt na…</div>}
        {error && <div className="error-box small">{error}</div>}
        <div ref={bottom} />
      </div>
      <div className="chat-input">
        <div className="row" style={{ gap: 4 }}>
          {CHAT_MODES.map((m) => (
            <button key={m.id} className={`chip chip-toggle ${mode === m.id ? 'on' : ''}`} onClick={() => setMode(m.id)} title={m.hint}>
              {m.label}
            </button>
          ))}
        </div>
        <div className="muted small">{current.hint}</div>
        <textarea
          className="input"
          style={{ minHeight: 60 }}
          placeholder={mode === 'agent' ? 'Bijv. "Splits stap 8 in plannen en uitvoeren op het afgesproken moment"' : 'Vraag de AI…'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send(mode, text);
            }
          }}
        />
        <div className="row">
          <span className="grow muted small">Enter = versturen, Shift+Enter = nieuwe regel</span>
          <button className="btn btn-primary btn-sm" disabled={busy || !text.trim()} onClick={() => send(mode, text)}>
            Versturen
          </button>
        </div>
      </div>
    </div>
  );
}
