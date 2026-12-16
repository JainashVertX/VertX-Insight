'use client';

import { useEffect, useRef, useState } from 'react';
import { isRichEmpty, sanitizeHtml, toRichHtml } from '@/lib/richtext';

/** Toont opgemaakte tekst (altijd eerst gefilterd). */
export function RichText({ html, empty = 'Geen beschrijving.' }: { html?: string; empty?: string }) {
  if (isRichEmpty(html)) return <div className="muted">{empty}</div>;
  return <div className="rich" dangerouslySetInnerHTML={{ __html: toRichHtml(html) }} />;
}

type Cmd = { label: string; title: string; run: () => void; className?: string };

/**
 * Eenvoudige tekstverwerker: koppen, vet/cursief/onderstreept, lijsten, citaat, links, tabellen en afbeeldingen.
 * Geplakte tekst uit Word of websites wordt gefilterd tot dezelfde veilige opmaak.
 */
export function RichTextEditor({
  value,
  onChange,
  placeholder = 'Schrijf hier…',
  minHeight = 180,
}: {
  value?: string;
  onChange: (html: string) => void;
  placeholder?: string;
  minHeight?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [empty, setEmpty] = useState(isRichEmpty(value));

  // Alleen bij het openen de inhoud zetten; daarna is de editor zelf de bron (anders springt de cursor).
  useEffect(() => {
    if (ref.current) ref.current.innerHTML = toRichHtml(value);
    setEmpty(isRichEmpty(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const emit = () => {
    const html = sanitizeHtml(ref.current?.innerHTML ?? '');
    setEmpty(isRichEmpty(html));
    onChange(html);
  };
  const exec = (command: string, arg?: string) => {
    ref.current?.focus();
    document.execCommand(command, false, arg);
    emit();
  };
  const insertHtml = (html: string) => exec('insertHTML', sanitizeHtml(html));

  const cmds: (Cmd | '|')[] = [
    { label: 'Kop', title: 'Kop', run: () => exec('formatBlock', '<h2>') },
    { label: 'Subkop', title: 'Subkop', run: () => exec('formatBlock', '<h3>') },
    { label: '¶', title: 'Gewone tekst', run: () => exec('formatBlock', '<p>') },
    '|',
    { label: 'B', title: 'Vet (Ctrl+B)', run: () => exec('bold'), className: 'rt-b' },
    { label: 'I', title: 'Cursief (Ctrl+I)', run: () => exec('italic'), className: 'rt-i' },
    { label: 'U', title: 'Onderstreept (Ctrl+U)', run: () => exec('underline'), className: 'rt-u' },
    '|',
    { label: '• Lijst', title: 'Opsomming', run: () => exec('insertUnorderedList') },
    { label: '1. Lijst', title: 'Genummerde lijst', run: () => exec('insertOrderedList') },
    { label: '❝', title: 'Citaat', run: () => exec('formatBlock', '<blockquote>') },
    '|',
    {
      label: 'Link',
      title: 'Link invoegen',
      run: () => {
        const url = prompt('Webadres (https://…)', 'https://');
        if (url && /^(https?:\/\/|mailto:)/i.test(url)) exec('createLink', url);
      },
    },
    {
      label: 'Tabel',
      title: 'Tabel invoegen',
      run: () => {
        const cols = Math.min(8, Math.max(1, Number(prompt('Aantal kolommen', '3')) || 3));
        const rows = Math.min(30, Math.max(1, Number(prompt('Aantal rijen (zonder kopregel)', '3')) || 3));
        const head = `<tr>${'<th>Kop</th>'.repeat(cols)}</tr>`;
        const body = `<tr>${'<td>&nbsp;</td>'.repeat(cols)}</tr>`.repeat(rows);
        insertHtml(`<table><thead>${head}</thead><tbody>${body}</tbody></table><p><br></p>`);
      },
    },
    { label: 'Afbeelding', title: 'Afbeelding invoegen', run: () => fileRef.current?.click() },
    '|',
    { label: 'Wissen', title: 'Opmaak verwijderen', run: () => (exec('removeFormat'), exec('formatBlock', '<p>')) },
  ];

  return (
    <div className="rt">
      <div className="rt-toolbar" role="toolbar" aria-label="Opmaak">
        {cmds.map((c, i) =>
          c === '|' ? (
            <span key={i} className="rt-sep" />
          ) : (
            <button key={i} type="button" className={`rt-btn ${c.className ?? ''}`} title={c.title} aria-label={c.title} onMouseDown={(e) => e.preventDefault()} onClick={c.run}>
              {c.label}
            </button>
          ),
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            if (f.size > 1024 * 1024) return setError('Afbeelding is te groot (max. 1 MB). Verklein hem eerst.');
            setError('');
            const r = new FileReader();
            r.onload = () => insertHtml(`<img src="${String(r.result)}" alt="${f.name.replace(/"/g, '')}">`);
            r.readAsDataURL(f);
          }}
        />
      </div>
      <div
        ref={ref}
        className={`rich rt-area ${empty ? 'rt-empty' : ''}`}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        data-placeholder={placeholder}
        style={{ minHeight }}
        onInput={emit}
        onBlur={emit}
        onPaste={(e) => {
          const html = e.clipboardData.getData('text/html');
          const text = e.clipboardData.getData('text/plain');
          e.preventDefault();
          if (html) insertHtml(html);
          else if (text) insertHtml(toRichHtml(text));
        }}
      />
      {error && <div className="error-box small">{error}</div>}
    </div>
  );
}
