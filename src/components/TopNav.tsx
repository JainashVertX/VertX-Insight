'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMe } from '@/lib/useMe';

/** Navigatie in de bovenbalk: de twee omgevingen (Modelleren en Procesbeheer) en de instellingen. Lezers zien alleen de processen. */
export function TopNav() {
  const path = usePathname() ?? '/';
  const me = useMe();
  const reader = me?.role === 'lezer';
  const items: [string, string, boolean][] = reader
    ? [
        ['/procesbeheer/voorpagina', 'Processen', path.startsWith('/procesbeheer')],
        ['/settings', 'Instellingen', path.startsWith('/settings')],
      ]
    : [
        ['/', 'Modelleren', path === '/' || path.startsWith('/projects')],
        ['/procesbeheer/voorpagina', 'Procesbeheer', path.startsWith('/procesbeheer')],
        ['/settings', 'Instellingen', path.startsWith('/settings')],
      ];
  return (
    <nav className="topnav" aria-label="Hoofdmenu">
      {items.map(([href, label, active]) => (
        <Link key={href} href={href} className={`nav-link ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
