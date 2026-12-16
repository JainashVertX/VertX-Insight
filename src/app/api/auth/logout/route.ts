import { logout } from '@/server/auth';
import { handle, json } from '@/server/http';

export async function POST() {
  return handle(async () => {
    await logout();
    return json({ ok: true });
  });
}
