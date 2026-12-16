'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMe } from '@/lib/useMe';

export function ProcesbeheerNav() {
  const path = usePathname() ?? '';
  const me = useMe();
  const editor = !!me && me.role !== 'lezer';
  const tabs: [string, string, boolean][] = [
    ['/procesbeheer/voorpagina', 'Voorpagina', path.startsWith('/procesbeheer/voorpagina')],
    ['/procesbeheer', 'Proceshuis', path === '/procesbeheer' || path.startsWith('/procesbeheer/p/')],
    ['/procesbeheer/bibliotheek', 'Bibliotheek', path.startsWith('/procesbeheer/bibliotheek')],
    ['/procesbeheer/analyses', editor ? 'Analyses' : 'Handboek', path.startsWith('/procesbeheer/analyses')],
    ['/procesbeheer/rollen', 'Rollen', path.startsWith('/procesbeheer/rollen')],
    ...(editor
      ? ([
          ['/procesbeheer/activiteit', 'Activiteit', path.startsWith('/procesbeheer/activiteit')],
          ['/procesbeheer/prullenbak', 'Prullenbak', path.startsWith('/procesbeheer/prullenbak')],
        ] as [string, string, boolean][])
      : []),
  ];
  return (
    <div className="env-bar">
      <span className="env-name">Procesbeheer</span>
      <nav className="env-tabs" aria-label="Procesbeheer">
        {tabs.map(([href, label, active]) => (
          <Link key={href} href={href} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
