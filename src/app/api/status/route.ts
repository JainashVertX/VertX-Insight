import { currentProvider, providerLabel } from '@/server/llm';
import { json } from '@/server/http';

export async function GET() {
  return json({ provider: currentProvider(), label: providerLabel() });
}
