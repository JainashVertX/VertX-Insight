// Kleine fetch-helpers voor de client.

export async function api<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    headers: json !== undefined ? { 'content-type': 'application/json', ...rest.headers } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 401 && typeof window !== 'undefined' && !location.pathname.startsWith('/login') && !location.pathname.startsWith('/register')) {
    location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.error ?? `Fout ${res.status}`);
  return data as T;
}

export function download(fileName: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function safeFileName(name: string) {
  return name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'proces';
}

export function formatDate(iso: string) {
  return new Date(iso).toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Korte weergave van AI-verbruik: "≈ $0,0123 · 12,3k tokens (78% uit cache)". */
export function formatUsage(usage?: { input: number; output: number; cacheWrite: number; cacheRead: number; costUsd?: number }[]) {
  if (!usage?.length) return '';
  const t = usage.reduce(
    (a, u) => ({ input: a.input + u.input + u.cacheWrite + u.cacheRead, output: a.output + u.output, cacheRead: a.cacheRead + u.cacheRead, cost: a.cost + (u.costUsd ?? 0), priced: a.priced && u.costUsd !== undefined }),
    { input: 0, output: 0, cacheRead: 0, cost: 0, priced: true },
  );
  const k = (n: number) => (n >= 1000 ? `${(n / 1000).toLocaleString('nl-NL', { maximumFractionDigits: 1 })}k` : String(n));
  const parts = [];
  if (t.priced) parts.push(`≈ ${formatUsd(t.cost)}`);
  parts.push(`${k(t.input)} tokens in, ${k(t.output)} uit`);
  if (t.cacheRead) parts.push(`${Math.round((t.cacheRead / t.input) * 100)}% van de invoer uit cache`);
  return parts.join(' · ');
}

export function formatUsd(n: number) {
  return `$${n.toLocaleString('nl-NL', { minimumFractionDigits: n < 1 ? 3 : 2, maximumFractionDigits: n < 1 ? 3 : 2 })}`;
}
