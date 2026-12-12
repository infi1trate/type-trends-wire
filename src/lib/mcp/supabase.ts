import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
function configuredEnv(names: string[]): string | undefined {
  for (const n of names) { const value = process.env[n]?.trim(); if (value) return value; }
  return undefined;
}
/** Counts the requests a client makes and the most that were out at once. The hosted runtime sends six at a time for one incoming
 *  request, so "most at once" above six means the rest were waiting. For jobs that want to know what their reads cost. */
export type RequestMeter = { requests: number; most: number; out: number };
export const newRequestMeter = (): RequestMeter => ({ requests: 0, most: 0, out: 0 });
export function meteredFetch(m: RequestMeter, inner: typeof fetch = fetch): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    m.requests++; m.out++; if (m.out > m.most) m.most = m.out;
    try { return await inner(input, init); } finally { m.out--; }
  }) as typeof fetch;
}
export function supabaseAnon(o: { meter?: RequestMeter } = {}) {
  const url = configuredEnv(['SUPABASE_URL', 'VITE_SUPABASE_URL']);
  let key = configuredEnv(['SUPABASE_PUBLISHABLE_KEY','VITE_SUPABASE_PUBLISHABLE_KEY']);
  if (!key) {
    try { const keys: unknown = JSON.parse(process.env['SUPABASE_PUBLISHABLE_KEYS'] ?? '{}');
      if (keys && typeof keys === 'object' && !Array.isArray(keys)) { const values = keys as Record<string, unknown>; key = [values['default'],...Object.values(values)].find((v): v is string => typeof v === 'string' && v.trim().startsWith('sb_publishable_'))?.trim(); }
    } catch { /* A legacy key may still be available. */ }
  }
  key ??= configuredEnv(['SUPABASE_ANON_KEY','VITE_SUPABASE_ANON_KEY']);
  if (!url || !key) throw new Error('Public database configuration missing');
  return createClient<Database>(url,key,{ auth: {persistSession:false,autoRefreshToken:false}, ...(o.meter ? { global: { fetch: meteredFetch(o.meter) } } : {}) });
}
