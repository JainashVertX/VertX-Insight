'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: { preventDefault(): void }) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/login', { method: 'POST', json: { email, password } });
      const next = new URLSearchParams(location.search).get('next');
      location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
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
      <h1>Inloggen</h1>
      <label className="field">
        E-mailadres
        <input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="field">
        Wachtwoord
        <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      {error && <div className="error-box">{error}</div>}
      <button className="btn btn-primary" disabled={busy}>
        {busy ? 'Bezig…' : 'Inloggen'}
      </button>
      <div className="muted small">
        Nog geen account? <Link href="/register">Account aanmaken</Link>
      </div>
    </form>
  );
}
