import { requireUser, updateAccount } from '@/server/auth';
import { handle, json } from '@/server/http';

/** Body: { name?, currentPassword?, newPassword? } */
export async function PATCH(req: Request) {
  return handle(async () => {
    const c = await requireUser();
    const b = await req.json();
    return json(await updateAccount(c.user.id, { name: b.name, currentPassword: b.currentPassword, newPassword: b.newPassword }));
  });
}
