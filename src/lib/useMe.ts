'use client';

import { useEffect, useState } from 'react';

export interface Me {
  user: { id: string; name: string; email: string };
  workspace: { id: string; name: string };
  role: 'eigenaar' | 'beheerder' | 'lid' | 'lezer';
}

let cache: Promise<Me | null> | null = null;

/** De ingelogde gebruiker en zijn rol in de huidige omgeving (één keer per pagina opgehaald). */
export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    cache ??= fetch('/api/auth/me', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<Me>) : null))
      .catch(() => null);
    cache.then(setMe);
  }, []);
  return me;
}

/** Na wisselen van omgeving opnieuw ophalen. */
export function resetMe() {
  cache = null;
}
