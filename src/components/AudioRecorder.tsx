'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Neemt een gesprek of uitleg op via de microfoon en levert een audiobestand op,
 * dat daarna als bron wordt geüpload en uitgeschreven.
 */
export function AudioRecorder({ onDone }: { onDone: (file: File) => void }) {
  const [state, setState] = useState<'idle' | 'recording'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => stopAll(), []);

  function stopAll() {
    if (timer.current) clearInterval(timer.current);
    rec.current?.stream.getTracks().forEach((t) => t.stop());
  }

  async function start() {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        stopAll();
        const mime = r.mimeType || 'audio/webm';
        const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
        const stamp = new Date().toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' }).replace(/[/:]/g, '-');
        onDone(new File(chunks, `Opname ${stamp}.${ext}`, { type: mime }));
        setState('idle');
      };
      rec.current = r;
      r.start(1000);
      setSeconds(0);
      timer.current = setInterval(() => setSeconds((s) => s + 1), 1000);
      setState('recording');
    } catch (e) {
      setError(`Microfoon niet beschikbaar: ${(e as Error).message}`);
    }
  }

  const mmss = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return (
    <>
      {state === 'idle' ? (
        <button className="btn" onClick={start} title="Neem een uitleg of interview op; de opname wordt uitgeschreven">
          Opnemen
        </button>
      ) : (
        <button className="btn btn-danger" onClick={() => rec.current?.stop()}>
          ■ Stop ({mmss})
        </button>
      )}
      {error && <div className="error-box small">{error}</div>}
    </>
  );
}
