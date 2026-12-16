'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from '@/lib/icons';
import { themeVars } from '@/lib/portalDefaults';
import type { PortalBlock, PortalLink, PortalPage, PortalTheme, PortalTile, ProcessSummary } from '@/lib/types';

export interface PortalSelection {
  blockId: string;
  tileId?: string;
}

/**
 * Toont een voorpagina in de huisstijl van de klant. In de bouwer (`editable`) leiden klikken niet naar een
 * proces maar selecteren ze het blok of de tegel.
 */
export function PortalView({
  page,
  theme,
  processes,
  editable,
  selected,
  onSelect,
}: {
  page: PortalPage;
  theme: PortalTheme;
  processes: ProcessSummary[];
  editable?: boolean;
  selected?: PortalSelection | null;
  onSelect?: (s: PortalSelection) => void;
}) {
  const router = useRouter();
  const byId = new Map(processes.map((p) => [p.id, p]));
  const childrenOf = (id: string) => processes.filter((p) => p.parentId === id).sort((a, b) => a.order - b.order);

  const href = (l?: PortalLink): string | undefined => {
    if (!l) return undefined;
    if (l.kind === 'proces') return byId.has(l.id) ? `/procesbeheer/p/${l.id}` : undefined;
    if (l.kind === 'pagina') return `/procesbeheer/voorpagina/${l.id}`;
    if (l.kind === 'bibliotheek') return `/procesbeheer/bibliotheek?type=${l.type}`;
    return l.url;
  };

  /** Klikbaar element: in de bouwer selecteert het, anders navigeert het. */
  const Target = ({ link, sel, className, children, label }: { link?: PortalLink; sel: PortalSelection; className: string; children: React.ReactNode; label?: string }) => {
    const isSel = editable && selected?.blockId === sel.blockId && (sel.tileId ? selected?.tileId === sel.tileId : !selected?.tileId);
    const cls = `${className}${isSel ? ' p-selected' : ''}`;
    if (editable)
      return (
        <div
          className={`${cls} p-editable`}
          role="button"
          tabIndex={0}
          aria-label={label}
          onClick={(e) => {
            e.stopPropagation();
            onSelect?.(sel);
          }}
          onKeyDown={(e) => e.key === 'Enter' && onSelect?.(sel)}
        >
          {children}
        </div>
      );
    const h = href(link);
    if (!h) return <div className={cls}>{children}</div>;
    // Geen <a> om de tegel heen: de opsomming bevat zelf ook links (geneste links mogen niet).
    const go = () => (link?.kind === 'url' ? window.open(h, '_blank', 'noopener,noreferrer') : router.push(h));
    return (
      <div className={`${cls} p-link`} role="link" tabIndex={0} aria-label={label} onClick={go} onKeyDown={(e) => e.key === 'Enter' && go()}>
        {children}
      </div>
    );
  };

  const bullets = (t: PortalTile) => {
    if (t.bullets === 'auto') {
      const kids = t.link?.kind === 'proces' ? childrenOf(t.link.id) : [];
      if (!kids.length) return null;
      return (
        <ul className="p-bullets">
          {kids.slice(0, 8).map((k) => (
            <li key={k.id}>
              {editable ? (
                k.name
              ) : (
                <Link href={`/procesbeheer/p/${k.id}`} onClick={(e) => e.stopPropagation()}>
                  {k.name}
                </Link>
              )}
            </li>
          ))}
          {kids.length > 8 && <li className="p-more">+{kids.length - 8} meer</li>}
        </ul>
      );
    }
    if (Array.isArray(t.bullets) && t.bullets.length)
      return (
        <ul className="p-bullets">
          {t.bullets.map((b, i) => (
            <li key={i}>{b}</li>
          ))}
        </ul>
      );
    return null;
  };

  const blockWrap = (b: PortalBlock, children: React.ReactNode) => {
    const isSel = editable && selected?.blockId === b.id && !selected.tileId;
    return (
      <section
        key={b.id}
        className={`p-block p-${b.type}${isSel ? ' p-block-selected' : ''}${editable ? ' p-block-editable' : ''}`}
        onClick={editable ? () => onSelect?.({ blockId: b.id }) : undefined}
      >
        {children}
      </section>
    );
  };

  const heading = (title?: string, subtitle?: string) =>
    title || subtitle ? (
      <header className="p-head">
        {title && <h2>{title}</h2>}
        {subtitle && <p>{subtitle}</p>}
      </header>
    ) : null;

  const render = (b: PortalBlock) => {
    switch (b.type) {
      case 'kop':
        return blockWrap(
          b,
          <div className={`p-hero ${b.align === 'midden' ? 'center' : ''}`}>
            {b.showLogo !== false && theme.logo && (
              <span className="p-logo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={theme.logo} alt="Logo" />
              </span>
            )}
            <div>
              <h1>{b.title}</h1>
              {b.subtitle && <p>{b.subtitle}</p>}
            </div>
          </div>,
        );
      case 'tegels':
        return blockWrap(
          b,
          <>
            {heading(b.title, b.subtitle)}
            <div className={`p-tiles v-${b.variant ?? 'kaart'} tone-${b.tone ?? 'licht'}`}>
              {b.tiles.map((t) => (
                <Target key={t.id} link={t.link} sel={{ blockId: b.id, tileId: t.id }} className="p-tile" label={t.title}>
                  {t.icon && (
                    <span className="p-icon">
                      <Icon name={t.icon} size={b.variant === 'pictogram' ? 40 : 24} />
                    </span>
                  )}
                  <span className="p-tile-text">
                    <strong>{t.title}</strong>
                    {t.subtitle && <span className="p-sub">{t.subtitle}</span>}
                    {b.variant !== 'compact' && bullets(t)}
                  </span>
                  {b.variant === 'kaart' && href(t.link) && !editable && <span className="p-arrow">→</span>}
                </Target>
              ))}
              {editable && !b.tiles.length && <div className="p-empty">Nog geen tegels. Voeg er een toe in het paneel rechts.</div>}
            </div>
          </>,
        );
      case 'keten':
        return blockWrap(
          b,
          <>
            {heading(b.title, b.subtitle)}
            <div className="p-chain">
              {b.tiles.map((t, i) => (
                <Target key={t.id} link={t.link} sel={{ blockId: b.id, tileId: t.id }} className={`p-chain-item ${i === 0 ? 'first' : ''}`} label={t.title}>
                  <span className="p-chain-head">
                    {t.icon && <Icon name={t.icon} size={28} />}
                    <strong>{t.title}</strong>
                  </span>
                  <span className="p-chain-body">
                    {t.subtitle && <span className="p-sub">{t.subtitle}</span>}
                    {bullets(t)}
                  </span>
                </Target>
              ))}
            </div>
          </>,
        );
      case 'menu':
        return blockWrap(
          b,
          <>
            {b.title && <h3 className="p-menu-title">{b.title}</h3>}
            <nav className="p-menu-items">
              {b.items.map((m) => (
                <Target key={m.id} link={m.link} sel={{ blockId: b.id, tileId: m.id }} className="p-menu-item" label={m.label}>
                  {m.icon && <Icon name={m.icon} size={18} />}
                  <span>{m.label}</span>
                </Target>
              ))}
            </nav>
          </>,
        );
      case 'tekst':
        return blockWrap(
          b,
          <>
            {b.title && <h2 className="p-text-title">{b.title}</h2>}
            <div className="p-text">
              {b.text.split(/\n{2,}/).map((para, i) => (
                <p key={i}>{para}</p>
              ))}
            </div>
          </>,
        );
    }
  };

  const side = page.menuPosition !== 'boven';
  const menus = page.blocks.filter((b) => b.type === 'menu');
  const hero = page.blocks.filter((b) => b.type === 'kop');
  const rest = page.blocks.filter((b) => b.type !== 'kop' && (!side || b.type !== 'menu'));

  return (
    <div className={`portal ${theme.corners === 'strak' ? 'sharp' : ''}`} style={themeVars(theme) as React.CSSProperties}>
      {hero.map(render)}
      {side && menus.length ? (
        <div className="p-columns">
          <aside className="p-aside">{menus.map(render)}</aside>
          <div className="p-main">{rest.map(render)}</div>
        </div>
      ) : (
        <div className="p-main">{rest.map(render)}</div>
      )}
    </div>
  );
}
