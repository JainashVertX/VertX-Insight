import { requireUser } from '@/server/auth';
import { handle, json } from '@/server/http';
import { readUsageLog } from '@/server/llm';

/** Totaaloverzicht van het AI-verbruik van deze installatie (alle workspaces). */
export async function GET() {
  return handle(async () => {
    await requireUser();
    const log = await readUsageLog();
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const sum = (list: typeof log) => ({
      calls: list.length,
      input: list.reduce((t, u) => t + u.input, 0),
      output: list.reduce((t, u) => t + u.output, 0),
      cacheWrite: list.reduce((t, u) => t + u.cacheWrite, 0),
      cacheRead: list.reduce((t, u) => t + u.cacheRead, 0),
      costUsd: list.reduce((t, u) => t + (u.costUsd ?? 0), 0),
    });
    const byPurpose = new Map<string, typeof log>();
    for (const u of log.filter((x) => x.at.startsWith(month))) {
      const key = u.purpose.startsWith('chat') ? 'chat' : u.purpose;
      byPurpose.set(key, [...(byPurpose.get(key) ?? []), u]);
    }
    return json({
      today: sum(log.filter((u) => u.at.startsWith(today))),
      month: sum(log.filter((u) => u.at.startsWith(month))),
      total: sum(log),
      byPurpose: [...byPurpose].map(([purpose, list]) => ({ purpose, ...sum(list) })).sort((a, b) => b.costUsd - a.costUsd),
      recent: log.slice(-15).reverse(),
    });
  });
}
