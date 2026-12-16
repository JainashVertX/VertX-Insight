// Eigen set lijnpictogrammen (24×24, lijndikte 2) voor tegels op de voorpagina.
// Bewust een vaste set: de AI kiest hieruit, en alles blijft in één stijl.

export const ICONS: Record<string, { label: string; paths: string[] }> = {
  grafiek: { label: 'Grafiek / prestaties', paths: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'] },
  trend: { label: 'Groei / trend', paths: ['M3 17l6-6 4 4 8-8', 'M15 7h6v6'] },
  schild: { label: 'Governance / compliance', paths: ['M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', 'M8.5 12l2.5 2.5 4.5-5'] },
  munten: { label: 'Financiën', paths: ['M5 6a7 3 0 1 0 14 0a7 3 0 1 0 -14 0', 'M5 6v4c0 1.7 3.1 3 7 3s7-1.3 7-3V6', 'M5 10v4c0 1.7 3.1 3 7 3s7-1.3 7-3v-4', 'M5 14v4c0 1.7 3.1 3 7 3s7-1.3 7-3v-4'] },
  euro: { label: 'Geld / betaling', paths: ['M17 6.5A7 7 0 1 0 17 17.5', 'M4 10h9', 'M4 14h9'] },
  blad: { label: 'Duurzaamheid', paths: ['M20 4C9 4 4 9 4 16c0 2 1 4 1 4s2-1 4-1c7 0 11-6 11-15z', 'M5 20c3-5 7-9 11-11'] },
  lamp: { label: 'Innovatie / idee', paths: ['M9 18h6', 'M10 21h4', 'M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.6 1 2.5h6c0-.9.2-1.7 1-2.5A6 6 0 0 0 12 3z'] },
  mensen: { label: 'Klanten / mensen', paths: ['M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M2.5 20c.5-3.5 3.2-6 6.5-6s6 2.5 6.5 6', 'M16 4.5a3.2 3.2 0 0 1 0 6.2', 'M18 14c2 .7 3.3 2.9 3.5 6'] },
  persoon: { label: 'Medewerker / rol', paths: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21c.6-4 3.9-7 8-7s7.4 3 8 7'] },
  document: { label: 'Document', paths: ['M6 2h8l4 4v16H6z', 'M14 2v4h4', 'M9 12h6', 'M9 16h6'] },
  klembord: { label: 'Checklist / taken', paths: ['M9 4H6v18h12V4h-3', 'M9 2h6v4H9z', 'M9 12l2 2 4-4', 'M9 18h6'] },
  fabriek: { label: 'Productie', paths: ['M2 21V10l6 4V10l6 4V6h4l1 15z', 'M2 21h20'] },
  winkelwagen: { label: 'Inkoop / bestellen', paths: ['M3 4h2l2.5 11h11L21 7H6.5', 'M9.5 20a1 1 0 1 0 0-.01', 'M17.5 20a1 1 0 1 0 0-.01'] },
  sleutel: { label: 'Onderhoud / service', paths: ['M14.5 3.5a5 5 0 0 0-5.3 6.6L3 16.3V21h4.7l6.2-6.2a5 5 0 0 0 6.6-5.3l-3 3-3.4-.6-.6-3.4z'] },
  vrachtwagen: { label: 'Logistiek / levering', paths: ['M2 6h12v10H2z', 'M14 10h4l3 3v3h-7', 'M6 19a2 2 0 1 0 0-.01', 'M17 19a2 2 0 1 0 0-.01'] },
  headset: { label: 'Klantenservice', paths: ['M4 14v-2a8 8 0 0 1 16 0v2', 'M4 14h3v5H5a1 1 0 0 1-1-1z', 'M20 14h-3v5h2a1 1 0 0 0 1-1z', 'M17 19c0 1.5-2 2-4 2'] },
  tandwiel: { label: 'Operatie / instellingen', paths: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M12 2v3', 'M12 19v3', 'M2 12h3', 'M19 12h3', 'M4.9 4.9l2.1 2.1', 'M17 17l2.1 2.1', 'M4.9 19.1L7 17', 'M17 7l2.1-2.1'] },
  database: { label: 'Data / stamgegevens', paths: ['M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3z', 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'] },
  weegschaal: { label: 'Juridisch', paths: ['M12 3v18', 'M7 21h10', 'M4 7h16', 'M4 7l-3 7h6z', 'M20 7l-3 7h6z'] },
  ballon: { label: 'Communicatie', paths: ['M4 5h16v11H9l-5 4z', 'M8 9h8', 'M8 12h5'] },
  monitor: { label: 'IT / applicaties', paths: ['M3 4h18v12H3z', 'M8 20h8', 'M12 16v4'] },
  gebouw: { label: 'Faciliteiten / vestiging', paths: ['M4 21V4h10v17', 'M14 9h6v12', 'M2 21h20', 'M8 8h2', 'M8 12h2', 'M8 16h2', 'M17 13h.01', 'M17 17h.01'] },
  handdruk: { label: 'Contract / partner', paths: ['M2 11l4-4 4 2 3-2 4 1 5 3', 'M2 11l7 7c.8.8 2 .8 2.8 0l6.7-6.7', 'M9 13l2 2', 'M12 11l2.5 2.5'] },
  doel: { label: 'Strategie / doel', paths: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M12 12h.01', 'M15 9l5-5', 'M17 4h3v3'] },
  kalender: { label: 'Planning', paths: ['M3 5h18v16H3z', 'M3 10h18', 'M8 3v4', 'M16 3v4', 'M8 14h3', 'M13 17h3'] },
  doos: { label: 'Product / voorraad', paths: ['M3 7l9-4 9 4-9 4z', 'M3 7v10l9 4 9-4V7', 'M12 11v10'] },
  wereld: { label: 'Export / internationaal', paths: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M3 12h18', 'M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9z'] },
  hart: { label: 'Zorg / welzijn', paths: ['M12 20s-8-4.5-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.5 12 20 12 20z'] },
  slot: { label: 'Beveiliging / privacy', paths: ['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 8 0v4', 'M12 15v2'] },
  vlag: { label: 'Mijlpaal / doelen', paths: ['M5 21V3', 'M5 4h11l-2 4 2 4H5'] },
  raket: { label: 'Lancering / start', paths: ['M14 4c3-1 6-1 6-1s0 3-1 6l-6 6-5-5z', 'M8 10l-4 1 2 3', 'M14 16l-1 4-3-2', 'M15 9h.01', 'M6 18c-1 1-1.5 2.5-1.5 2.5S6 20 7 19'] },
  ster: { label: 'Kwaliteit', paths: ['M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z'] },
  huis: { label: 'Thuis / particulier', paths: ['M3 11l9-7 9 7', 'M5 10v11h14V10', 'M10 21v-6h4v6'] },
  telefoon: { label: 'Contact', paths: ['M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z'] },
  zoeken: { label: 'Onderzoek / analyse', paths: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M21 21l-5-5'] },
  waarschuwing: { label: 'Risico', paths: ['M12 3l10 18H2z', 'M12 10v5', 'M12 18h.01'] },
  lift: { label: 'Lift / trap', paths: ['M5 3h14v18H5z', 'M12 3v18', 'M8.5 9l-1.5 2h3z', 'M15.5 13l-1.5-2h3z'] },
  pijlen: { label: 'Proces / keten', paths: ['M4 7h13', 'M14 4l3 3-3 3', 'M20 17H7', 'M10 14l-3 3 3 3'] },
  schakel: { label: 'Koppeling / integratie', paths: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'] },
};

export const ICON_NAMES = Object.keys(ICONS);

export function Icon({ name, size = 24, color = 'currentColor', strokeWidth = 2 }: { name?: string; size?: number; color?: string; strokeWidth?: number }) {
  const icon = name ? ICONS[name] : undefined;
  if (!icon) return null;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icon.paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
