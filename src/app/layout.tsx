import type { Metadata } from 'next';
import Link from 'next/link';
import { TopNav } from '@/components/TopNav';
import { WorkspaceSwitcher } from '@/components/WorkspaceSwitcher';
import { current } from '@/server/auth';
import { providerLabel } from '@/server/llm';
import { loadWorkspaces } from '@/server/auth';
import './globals.css';

export const metadata: Metadata = {
  title: 'VertX Insight',
  description: 'Van procesbeschrijving naar BPMN 2.0',
};

export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const c = await current();
  if (!c) {
    // Inlog- en registratiepagina: zonder zijbalk.
    return (
      <html lang="nl">
        <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
        </head>
        <body>
          <main className="auth-shell">{children}</main>
        </body>
      </html>
    );
  }
  const mine = (await loadWorkspaces()).filter((w) => w.members.some((m) => m.userId === c.user.id)).map((w) => ({ id: w.id, name: w.name }));
  const initials = c.user.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return (
    <html lang="nl">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <div className="shell">
          <header className="topbar">
            <Link href="/" className="brand">
              VertX <span>Insight</span>
            </Link>
            <TopNav />
            <div className="topbar-stripe" style={{ right: 150 }} aria-hidden="true" />
            <div className="topbar-stripe green" style={{ right: 120 }} aria-hidden="true" />
            <div className="topbar-right">
              <WorkspaceSwitcher current={c.workspace.id} workspaces={mine} />
              <Link href="/settings" className="avatar" title={`${c.user.name} · ${c.role} · AI: ${providerLabel()}`} aria-label={`Account van ${c.user.name}`}>
                {initials || '?'}
              </Link>
            </div>
          </header>
          <main className="main">{children}</main>
        </div>
      </body>
    </html>
  );
}
