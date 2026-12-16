'use client';

import { api } from '@/lib/api';

/** Wisselen tussen workspaces; ververst daarna de hele pagina. */
export function WorkspaceSwitcher({ current, workspaces }: { current: string; workspaces: { id: string; name: string }[] }) {
  async function change(id: string) {
    if (id === '__new') {
      const name = prompt('Naam van de nieuwe workspace');
      if (!name?.trim()) return;
      await api('/api/workspaces', { method: 'POST', json: { name } });
    } else {
      await api('/api/workspaces/switch', { method: 'POST', json: { workspaceId: id } });
    }
    location.href = '/';
  }
  return (
    <select className="ws-select" value={current} onChange={(e) => change(e.target.value)} aria-label="Workspace">
      {workspaces.map((w) => (
        <option key={w.id} value={w.id}>
          {w.name}
        </option>
      ))}
      <option value="__new">+ Nieuwe workspace…</option>
    </select>
  );
}
