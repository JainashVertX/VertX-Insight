'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PortalView } from '@/components/PortalView';
import { api } from '@/lib/api';
import type { Portal, ProcessSummary } from '@/lib/types';

type Data = { portal: Portal; orgName: string; canEdit: boolean };

/** Leesweergave van een voorpagina (de startpagina, of een bepaalde pagina). */
export function PortalScreen({ pageId }: { pageId?: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [processes, setProcesses] = useState<ProcessSummary[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([api<Data>('/api/procesbeheer/portal'), api<ProcessSummary[]>('/api/procesbeheer/processes')])
      .then(([d, p]) => (setData(d), setProcesses(p)))
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="error-box">{error}</div>;
  if (!data) return <div className="empty">Laden…</div>;
  const pages = data.portal.pages;
  const page = pageId ? pages.find((p) => p.id === pageId) : (pages.find((p) => p.isHome) ?? pages[0]);

  if (!page)
    return pageId ? (
      <div className="stack">
        <div className="error-box">Deze pagina bestaat niet (meer).</div>
        <Link href="/procesbeheer/voorpagina">← Naar de voorpagina</Link>
      </div>
    ) : (
      <div className="empty-big">
        <strong>Nog geen voorpagina</strong>
        {data.canEdit ? (
          <>
            <span className="muted">Maak een moderne voorpagina waarmee iedereen in één klik bij het juiste proces komt. Begin vanuit het proceshuis of laat de AI een opzet maken.</span>
            <Link className="btn btn-primary" style={{ marginTop: 10 }} href="/procesbeheer/voorpagina/bewerken?start=1">
              Voorpagina maken
            </Link>
          </>
        ) : (
          <span className="muted">
            Er is nog geen voorpagina ingericht. Bekijk intussen het <Link href="/procesbeheer">proceshuis</Link>.
          </span>
        )}
      </div>
    );

  return (
    <div className="stack" style={{ gap: 12 }}>
      {(data.canEdit || pages.length > 1) && (
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {pages.length > 1 &&
              pages.map((p) => (
                <Link key={p.id} href={p.isHome ? '/procesbeheer/voorpagina' : `/procesbeheer/voorpagina/${p.id}`} className={`chip chip-toggle ${p.id === page.id ? 'on' : ''}`}>
                  {p.title}
                </Link>
              ))}
          </div>
          {data.canEdit && (
            <Link className="btn" href={`/procesbeheer/voorpagina/bewerken?page=${page.id}`}>
              Bewerken
            </Link>
          )}
        </div>
      )}
      <PortalView page={page} theme={data.portal.theme} processes={processes} />
    </div>
  );
}
