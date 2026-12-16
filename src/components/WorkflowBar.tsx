'use client';

import { useEffect, useState } from 'react';
import { Modal } from '@/components/Modal';
import { api, formatDate } from '@/lib/api';
import type { ManagedProcess } from '@/lib/types';
import type { Me } from '@/lib/useMe';

export interface Member {
  userId: string;
  name: string;
  email: string;
  role: string;
  isYou: boolean;
}

let membersCache: Promise<Member[]> | null = null;
/** Leden van de huidige omgeving (voor eigenaar en reviewer). */
export function useMembers() {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    membersCache ??= api<{ current: { members: Member[] } }>('/api/workspaces')
      .then((w) => w.current.members)
      .catch(() => []);
    membersCache.then(setMembers);
  }, []);
  return members;
}

export const STATUS_LABEL = { concept: 'Concept', review: 'Ter review', vastgesteld: 'Vastgesteld' } as const;

export function StatusChip({ p }: { p: Pick<ManagedProcess, 'status' | 'changedSincePublish'> & { published?: { number: number } } }) {
  const s = p.status ?? 'concept';
  return (
    <>
      <span className={`chip status-${s}`}>
        {STATUS_LABEL[s]}
        {s === 'vastgesteld' && p.published ? ` · publicatie ${p.published.number}` : ''}
      </span>
      {p.published && p.changedSincePublish && s !== 'vastgesteld' && <span className="chip chip-warn">Gewijzigd sinds publicatie {p.published.number}</span>}
    </>
  );
}

/** Statusbalk met de stappen van review en publicatie. */
export function WorkflowBar({ process, me, onChanged }: { process: ManagedProcess; me: Me | null; onChanged: () => void }) {
  const members = useMembers();
  const [modal, setModal] = useState<null | 'indienen' | 'afkeuren' | 'goedkeuren' | 'direct-vaststellen'>(null);
  const [reviewer, setReviewer] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!me || me.role === 'lezer') return null;

  const status = process.status ?? 'concept';
  const admin = me.role === 'eigenaar' || me.role === 'beheerder';
  const review = process.review;
  const mayDecide = !!review && (admin || (review.reviewer ? review.reviewer.id === me.user.id : review.requestedById !== me.user.id));
  const mayWithdraw = !!review && (admin || review.requestedById === me.user.id);
  const canSubmit = status !== 'review' && (status === 'concept' || !!process.changedSincePublish);

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(true);
    setError('');
    try {
      await api(`/api/procesbeheer/processes/${process.id}/workflow`, { method: 'POST', json: { action, ...extra } });
      setModal(null);
      setNote('');
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <div className={`workflow-bar wf-${status}`}>
      <div className="grow">
        {status === 'concept' && (
          <>
            <b>Concept.</b>{' '}
            {process.published
              ? `Lezers zien nog publicatie ${process.published.number} (${formatDate(process.published.at)}). Bied de wijzigingen ter review aan om ze te publiceren.`
              : 'Nog niet gepubliceerd: lezers zien dit proces nog niet.'}
            {process.lastDecision?.decision === 'afgekeurd' && (
              <div className="wf-note">
                Afgekeurd door {process.lastDecision.by} op {formatDate(process.lastDecision.at)}: “{process.lastDecision.note}”
              </div>
            )}
          </>
        )}
        {status === 'review' && review && (
          <>
            <b>Ter review</b> sinds {formatDate(review.requestedAt)}, ingediend door {review.requestedBy}
            {review.reviewer ? `; reviewer: ${review.reviewer.name}` : '; elke collega kan beoordelen'}.
            {review.note && <div className="wf-note">“{review.note}”</div>}
          </>
        )}
        {status === 'vastgesteld' && process.published && (
          <>
            <b>Vastgesteld en gepubliceerd</b> (publicatie {process.published.number}, {formatDate(process.published.at)} door {process.published.by}). Lezers zien deze versie.
          </>
        )}
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {canSubmit && (
          <button className="btn btn-sm btn-primary" onClick={() => setModal('indienen')}>
            Ter review aanbieden
          </button>
        )}
        {canSubmit && admin && (
          <button className="btn btn-sm" onClick={() => setModal('direct-vaststellen')}>
            Direct vaststellen
          </button>
        )}
        {status === 'review' && mayDecide && (
          <>
            <button className="btn btn-sm btn-primary" onClick={() => setModal('goedkeuren')}>
              Goedkeuren en publiceren
            </button>
            <button className="btn btn-sm" onClick={() => setModal('afkeuren')}>
              Afkeuren
            </button>
          </>
        )}
        {status === 'review' && mayWithdraw && (
          <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => act('intrekken')}>
            Intrekken
          </button>
        )}
        {process.published && admin && (
          <button
            className="btn btn-sm btn-ghost btn-danger"
            disabled={busy}
            onClick={() => confirm('Publicatie intrekken? Lezers zien dit proces dan niet meer.') && act('depubliceren')}
          >
            Publicatie intrekken
          </button>
        )}
      </div>
      {error && !modal && <div className="error-box small" style={{ width: '100%' }}>{error}</div>}

      {modal && (
        <Modal
          title={
            modal === 'indienen' ? 'Ter review aanbieden' : modal === 'afkeuren' ? 'Afkeuren' : modal === 'goedkeuren' ? 'Goedkeuren en publiceren' : 'Direct vaststellen en publiceren'
          }
          onClose={() => setModal(null)}
          footer={
            <>
              <button className="btn" onClick={() => setModal(null)}>
                Annuleren
              </button>
              <button
                className="btn btn-primary"
                disabled={busy || (modal === 'afkeuren' && !note.trim())}
                onClick={() => act(modal, modal === 'indienen' ? { reviewerId: reviewer || undefined, note } : { note })}
              >
                {busy ? 'Bezig…' : modal === 'indienen' ? 'Aanbieden' : modal === 'afkeuren' ? 'Afkeuren' : 'Publiceren'}
              </button>
            </>
          }
        >
          <div className="stack">
            {modal === 'indienen' && (
              <label className="field">
                Reviewer
                <select className="input" value={reviewer} onChange={(e) => setReviewer(e.target.value)}>
                  <option value="">Iedere collega (behalve jijzelf)</option>
                  {members
                    .filter((m) => !m.isYou && m.role !== 'lezer')
                    .map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.name} ({m.role})
                      </option>
                    ))}
                </select>
              </label>
            )}
            {(modal === 'goedkeuren' || modal === 'direct-vaststellen') && (
              <p style={{ margin: 0 }}>
                De huidige stand (naam, beschrijving, procesplaat, koppelingen en relaties) wordt de gepubliceerde versie
                {process.published ? ` (publicatie ${process.published.number + 1})` : ''}. Lezers zien vanaf nu deze versie.
              </p>
            )}
            <label className="field">
              {modal === 'afkeuren' ? 'Wat moet er veranderen? (verplicht)' : 'Toelichting (optioneel)'}
              <textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
            </label>
            {error && <div className="error-box small">{error}</div>}
          </div>
        </Modal>
      )}
    </div>
  );
}
