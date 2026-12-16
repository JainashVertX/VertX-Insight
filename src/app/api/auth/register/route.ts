import { register } from '@/server/auth';
import { handle, json } from '@/server/http';

export async function POST(req: Request) {
  return handle(async () => {
    const b = await req.json();
    return json(await register({ name: String(b.name ?? ''), email: String(b.email ?? ''), password: String(b.password ?? ''), inviteCode: b.invite || undefined }), 201);
  });
}
