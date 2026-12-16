import { login } from '@/server/auth';
import { handle, json } from '@/server/http';

export async function POST(req: Request) {
  return handle(async () => {
    const b = await req.json();
    return json(await login(b.email, b.password));
  });
}
