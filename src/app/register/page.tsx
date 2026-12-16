'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export default function RegisterPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setInvite(new URLSearchParams(location.search).get('invite') ?? '');
  }, []);

  async function submit(e: { preventDefault(): void }) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/register', { method: 'POST', json: { name, email, password, invite } });
      location.href = '/';
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="panel panel-pad auth-card stack" onSubmit={submit}>
      <div className="brand" style={{ padding: 0 }}>
        VertX <span>Insight</span>
      </div>
      <h1>Account aanmaken</h1>
      {invite ? (
        <div className="info-box small">Je bent uitgenodigd voor een workspace. Na het aanmaken van je account ben je direct lid.</div>
      ) : (
        <div className="muted small">Je krijgt een eigen workspace. Collega&apos;s kun je daarna uitnodigen.</div>
      )}
      <label className="field">
        Naam
        <input className="input" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        E-mailadres
        <input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="field">
        Wachtwoord <span className="muted small">(minstens 10 tekens)</span>
        <input className="input" type="password" autoComplete="new-password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      {error && <div className="error-box">{error}</div>}
      <button className="btn btn-primary" disabled={busy}>
        {busy ? 'Bezig…' : 'Account aanmaken'}
      </button>
      <div className="muted small">
        Al een account? <Link href="/login">Inloggen</Link>
      </div>
    </form>
  );
}
