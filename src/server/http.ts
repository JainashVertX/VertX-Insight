import 'server-only';
import { NextResponse } from 'next/server';
import { AuthError } from './auth';
import { NotFoundError } from './store';

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

/** Vangt fouten af en geeft een nette JSON-fout terug. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof NotFoundError) return json({ error: 'Niet gevonden' }, 404);
    if (e instanceof AuthError) return json({ error: e.message }, e.status);
    if (e instanceof BadRequest) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: (e as Error).message || 'Onbekende fout' }, 500);
  }
}

export class BadRequest extends Error {}

export function requireString(v: unknown, field: string, max = 500): string {
  if (typeof v !== 'string' || !v.trim()) throw new BadRequest(`Veld "${field}" is verplicht.`);
  return v.trim().slice(0, max);
}
