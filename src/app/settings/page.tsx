'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, formatDate, formatUsage, formatUsd } from '@/lib/api';

type Role = 'eigenaar' | 'beheerder' | 'lid' | 'lezer';
interface Member { userId: string; name: string; email: string; role: Role; isYou: boolean }
interface Invite { code: string; email: string; role: Role; createdAt: string }
interface WsView { current: { id: string; name: string; role: Role; members: Member[]; invites: Invite[] }; mine: { id: string; name: string }[] }
interface Me { user: { id: string; name: string; email: string } }
interface UsageSum { calls: number; input: number; output: number; cacheWrite: number; cacheRead: number; costUsd: number }
interface UsageView {
  today: UsageSum;
  month: UsageSum;
  total: UsageSum;
  byPurpose: (UsageSum & { purpose: string })[];
  recent: { at: string; purpose: string; model: string; input: number; output: number; cacheWrite: number; cacheRead: number; costUsd?: number }[];
}
interface SessionRow { id: string; current: boolean; createdAt: string; lastSeen: string; device: string }

const fmt = (iso: string) => new Date(iso).toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short' });

export default function SettingsPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [ws, setWs] = useState<WsView | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [name, setName] = useState('');
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [wsName, setWsName] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invRole, setInvRole] = useState<Role>('lid');

  const load = useCallback(async () => {
    const [m, w, s] = await Promise.all([api<Me>('/api/auth/me'), api<WsView>('/api/workspaces'), api<SessionRow[]>('/api/account/sessions')]);
    setMe(m);
    setName(m.user.name);
    setWs(w);
    setWsName(w.current.name);
    setSessions(s);
    api<UsageView>('/api/usage').then(setUsage).catch(() => {});
  }, []);
  useEffect(() => {
    load().catch((e) => setMsg({ ok: false, text: (e as Error).message }));
  }, [load]);

  async function run(fn: () => Promise<unknown>, ok: string, reload = true) {
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      if (reload) await load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  }

  if (!me || !ws) return <div className="muted">{msg?.text ?? 'Laden…'}</div>;
  const admin = ws.current.role === 'eigenaar' || ws.current.role === 'beheerder';
  const owner = ws.current.role === 'eigenaar';
  const inviteLink = (code: string) => `${location.origin}/register?invite=${code}`;

  return (
    <div className="stack" style={{ maxWidth: 820 }}>
      <h1>Instellingen</h1>
      {msg && <div className={msg.ok ? 'info-box' : 'error-box'}>{msg.text}</div>}

      <section className="panel panel-pad stack">
        <h2>Account</h2>
        <div className="muted small">{me.user.email}</div>
        <label className="field">
          Naam
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div>
          <button className="btn" onClick={() => run(() => api('/api/account', { method: 'PATCH', json: { name } }), 'Naam opgeslagen. Ververs de pagina om hem overal te zien.')}>
            Naam opslaan
          </button>
        </div>
        <h3>Wachtwoord wijzigen</h3>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input className="input" type="password" placeholder="Huidig wachtwoord" autoComplete="current-password" value={curPw} onChange={(e) => setCurPw(e.target.value)} />
          <input className="input" type="password" placeholder="Nieuw (min. 10 tekens)" autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
          <button
            className="btn"
            disabled={!curPw || !newPw}
            onClick={() =>
              run(async () => {
                await api('/api/account', { method: 'PATCH', json: { currentPassword: curPw, newPassword: newPw } });
                setCurPw('');
                setNewPw('');
              }, 'Wachtwoord gewijzigd.')
            }
          >
            Wijzigen
          </button>
        </div>
        <h3>Ingelogde apparaten</h3>
        <table className="table">
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id}>
                <td>
                  {s.device} {s.current && <span className="chip chip-accent">dit apparaat</span>}
                </td>
                <td className="muted small">laatst actief {fmt(s.lastSeen)}</td>
                <td style={{ textAlign: 'right' }}>
                  {!s.current && (
                    <button className="btn btn-sm" onClick={() => run(() => api(`/api/account/sessions?id=${s.id}`, { method: 'DELETE' }), 'Uitgelogd op dat apparaat.')}>
                      Uitloggen
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row" style={{ gap: 8 }}>
          {sessions.length > 1 && (
            <button className="btn" onClick={() => run(() => api('/api/account/sessions', { method: 'DELETE' }), 'Overal uitgelogd behalve hier.')}>
              Overal elders uitloggen
            </button>
          )}
          <button
            className="btn"
            onClick={async () => {
              await api('/api/auth/logout', { method: 'POST' });
              location.href = '/login';
            }}
          >
            Uitloggen
          </button>
        </div>
      </section>

      {usage && (
        <section className="panel panel-pad stack">
          <h2>AI-verbruik</h2>
          <div className="muted small">
            Schatting op basis van de lijstprijzen van het model (in USD, excl. btw). De echte kosten staan in de console van je AI-aanbieder. Telt
            alle aanroepen op deze installatie mee, ook mislukte pogingen.
          </div>
          <table className="table">
            <thead>
              <tr>
                <th></th>
                <th>Aanroepen</th>
                <th>Tokens in</th>
                <th>Tokens uit</th>
                <th>Uit cache</th>
                <th>Kosten (≈)</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ['Vandaag', usage.today],
                  ['Deze maand', usage.month],
                  ['Totaal', usage.total],
                  ...usage.byPurpose.map((p) => [`  ${p.purpose} (deze maand)`, p] as const),
                ] as [string, UsageSum][]
              ).map(([label, u]) => (
                <tr key={label}>
                  <td style={{ whiteSpace: 'pre' }}>{label}</td>
                  <td>{u.calls}</td>
                  <td>{(u.input + u.cacheWrite + u.cacheRead).toLocaleString('nl-NL')}</td>
                  <td>{u.output.toLocaleString('nl-NL')}</td>
                  <td>{u.input + u.cacheWrite + u.cacheRead ? `${Math.round((u.cacheRead / (u.input + u.cacheWrite + u.cacheRead)) * 100)}%` : '—'}</td>
                  <td>{formatUsd(u.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {usage.recent.length > 0 && (
            <details>
              <summary className="small">Laatste aanroepen</summary>
              <table className="table">
                <tbody>
                  {usage.recent.map((u, i) => (
                    <tr key={i}>
                      <td className="small">{formatDate(u.at)}</td>
                      <td className="small">{u.purpose}</td>
                      <td className="small">{formatUsage([u])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </section>
      )}

      <section className="panel panel-pad stack">
        <h2>Workspace</h2>
        <div className="muted small">
          Projecten zijn alleen zichtbaar voor leden van de workspace. Jouw rol: <b>{ws.current.role}</b>.
        </div>
        {admin && (
          <div className="row" style={{ gap: 8 }}>
            <input className="input" value={wsName} onChange={(e) => setWsName(e.target.value)} />
            <button className="btn" onClick={() => run(() => api('/api/workspaces', { method: 'PATCH', json: { name: wsName } }), 'Workspace hernoemd.')}>
              Hernoemen
            </button>
          </div>
        )}

        <h3>Leden</h3>
        <table className="table">
          <tbody>
            {ws.current.members.map((m) => (
              <tr key={m.userId}>
                <td>
                  {m.name} {m.isYou && <span className="chip chip-accent">jij</span>}
                  <div className="muted small">{m.email}</div>
                </td>
                <td>
                  {admin && !m.isYou && (owner || m.role !== 'eigenaar') ? (
                    <select
                      className="input"
                      value={m.role}
                      onChange={(e) => run(() => api(`/api/workspaces/members/${m.userId}`, { method: 'PATCH', json: { role: e.target.value } }), 'Rol aangepast.')}
                    >
                      {(owner ? ['eigenaar', 'beheerder', 'lid', 'lezer'] : ['beheerder', 'lid', 'lezer']).map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                    </select>
                  ) : (
                    m.role
                  )}
                </td>
                <td style={{ textAlign: 'right' }}>
                  {(m.isYou || (admin && (owner || m.role !== 'eigenaar'))) && (
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        if (!confirm(m.isYou ? 'Deze workspace verlaten?' : `${m.name} uit de workspace verwijderen?`)) return;
                        run(async () => {
                          await api(`/api/workspaces/members/${m.userId}`, { method: 'DELETE' });
                          if (m.isYou) location.href = '/';
                        }, m.isYou ? 'Je hebt de workspace verlaten.' : 'Lid verwijderd.', !m.isYou);
                      }}
                    >
                      {m.isYou ? 'Verlaten' : 'Verwijderen'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {admin && (
          <>
            <h3>Uitnodigen</h3>
            <p className="muted small" style={{ marginTop: 0 }}>
              <b>Lid</b>: modelleren en procesbeheer. <b>Lezer</b>: alleen voorpagina&apos;s, processen en bibliotheek bekijken (bijv. medewerkers van de klant).{' '}
              <b>Beheerder</b>: ook leden beheren.
            </p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <input className="input" type="email" placeholder="e-mailadres" value={invEmail} onChange={(e) => setInvEmail(e.target.value)} />
              <select className="input" value={invRole} onChange={(e) => setInvRole(e.target.value as Role)}>
                {(owner ? ['lid', 'lezer', 'beheerder', 'eigenaar'] : ['lid', 'lezer', 'beheerder']).map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
              <button
                className="btn btn-primary"
                disabled={!invEmail}
                onClick={() =>
                  run(async () => {
                    const r = await api<{ added: boolean; code?: string }>('/api/workspaces/invites', { method: 'POST', json: { email: invEmail, role: invRole } });
                    setInvEmail('');
                    if (r.added) setMsg({ ok: true, text: 'Deze persoon had al een account en is direct toegevoegd.' });
                  }, 'Uitnodiging aangemaakt. Kopieer de link hieronder en stuur hem zelf door.')
                }
              >
                Uitnodigen
              </button>
            </div>
            <div className="muted small">E-mail versturen zit nog niet in het prototype: je deelt de uitnodigingslink zelf.</div>
            {ws.current.invites.length > 0 && (
              <table className="table">
                <tbody>
                  {ws.current.invites.map((i) => (
                    <tr key={i.code}>
                      <td>
                        {i.email} <span className="chip chip-accent">{i.role}</span>
                        <div className="muted small">{fmt(i.createdAt)}</div>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button className="btn btn-sm" onClick={() => navigator.clipboard.writeText(inviteLink(i.code)).then(() => setMsg({ ok: true, text: 'Link gekopieerd.' }))}>
                          Kopieer link
                        </button>{' '}
                        <button className="btn btn-sm" onClick={() => run(() => api(`/api/workspaces/invites/${i.code}`, { method: 'DELETE' }), 'Uitnodiging ingetrokken.')}>
                          Intrekken
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>
    </div>
  );
}
