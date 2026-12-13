import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
function configuredEnv(names: string[]): string | undefined {
  for (const n of names) { const value = process.env[n]?.trim(); if (value) return value; }
  return undefined;
}
/** Counts the requests a client makes and the most that were out at once. The hosted runtime sends six at a time for one incoming
 *  request, so "most at once" above six means the rest were waiting. For jobs that want to know what their reads cost. */
export type RequestMeter = { requests: number; most: number; out: number; /** Requests per table, view or function (the last part of the REST path). */ by: Record<string, number>;
  /** Milliseconds per target, from calling fetch to the response headers (time spent waiting for one of the host's six lanes included). */ ms: Record<string, number>;
  /** The single slowest request, and the one that finished last (a caller that makes one request reads its header time here). */ slowest: { target: string; ms: number } | null; last: { target: string; ms: number } | null;
  /** A meter that also counts everything this one counts (a build's meter over its load's meter). */ parent?: RequestMeter };
export const newRequestMeter = (parent?: RequestMeter): RequestMeter => ({ requests: 0, most: 0, out: 0, by: {}, ms: {}, slowest: null, last: null, ...(parent ? { parent } : {}) });
/** A build's finish-row numbers from its meter (every client): build_requests, build_most_at_once, all_req_<target>, req_ms_<target>,
 *  req_slowest and req_slowest_ms. Pure. */
export function meterDetail(m: RequestMeter): Record<string, number | string> {
  return { build_requests: m.requests, build_most_at_once: m.most,
    ...Object.fromEntries(Object.entries(m.by).map(([k, n]) => [`all_req_${k}`, n])), ...Object.fromEntries(Object.entries(m.ms).map(([k, n]) => [`req_ms_${k}`, Math.round(n)])),
    ...(m.slowest ? { req_slowest: m.slowest.target, req_slowest_ms: Math.round(m.slowest.ms) } : {}) };
}
/** What a REST request reads: "library_events" from …/rest/v1/library_events?…, "rpc:name" for a function, "other" when it is neither. */
export function requestTarget(input: unknown): string {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as { url?: string } | null)?.url ?? "";
  const m = /\/rest\/v1\/(rpc\/)?([A-Za-z0-9_]+)/.exec(url);
  return m ? `${m[1] ? "rpc:" : ""}${m[2]}` : "other";
}
export function meteredFetch(m: RequestMeter, inner: typeof fetch = fetch, clock: () => number = Date.now): typeof fetch {
  const chain: RequestMeter[] = []; for (let x: RequestMeter | undefined = m; x; x = x.parent) chain.push(x);
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const target = requestTarget(input), t0 = clock();
    for (const x of chain) { x.by[target] = (x.by[target] ?? 0) + 1; x.requests++; x.out++; if (x.out > x.most) x.most = x.out; }
    try { return await inner(input, init); } finally {
      const ms = clock() - t0;
      for (const x of chain) { x.out--; x.ms[target] = (x.ms[target] ?? 0) + ms; x.last = { target, ms }; if (!x.slowest || ms > x.slowest.ms) x.slowest = { target, ms }; }
    }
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
