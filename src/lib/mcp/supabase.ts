import { AsyncLocalStorage } from 'node:async_hooks';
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
export function meterDetail(m: RequestMeter, /** "build" for the story build, "sweep" for the stored-pages sweep. */ name = "build"): Record<string, number | string> {
  return { [`${name}_requests`]: m.requests, [`${name}_most_at_once`]: m.most,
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
// Roadmap 3 part 2 · a meter for one call and everything it awaits (the stored-pages sweep), carried by that call's own async context:
// off unless a caller opens a scope, and never process-wide, so a reader's page served by the same server while a sweep runs is
// outside the scope and is not counted. The sweep's computes are the pages' own loaders (65 files ask `supabaseAnon()` with no
// argument), so the meter rides the call instead of being handed down through each of them.
const scope = new AsyncLocalStorage<RequestMeter>();
/** Run `f` with `m` counting every request made inside it by a `supabaseAnon()` client that was given no meter of its own. */
export const withMeter = <T>(m: RequestMeter, f: () => T): T => scope.run(m, f);
/** The meter of the call in progress, if a caller opened one. */
export const meterInScope = (): RequestMeter | undefined => scope.getStore();
/** One part of a counted call: `f` under a child of the meter in scope; when it settles, its requests and summed header ms are put
 *  in `into` under `name`. With no meter in scope it only runs `f`. */
export function countedPart<T>(name: string, into: { reqs: Record<string, number>; req_ms: Record<string, number> }, f: () => PromiseLike<T>): Promise<T> {
  const outer = scope.getStore();
  if (!outer) return Promise.resolve(f());
  const m = newRequestMeter(outer);
  return Promise.resolve(scope.run(m, f)).finally(() => { into.reqs[name] = m.requests; into.req_ms[name] = Math.round(Object.values(m.ms).reduce((a, b) => a + b, 0)); });
}
/** A client's fetch that counts on the meter in scope at the moment of each request (none: the plain fetch). */
const scopedFetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => { const m = scope.getStore(); return m ? meteredFetch(m)(input, init) : fetch(input, init); }) as typeof fetch;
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
  return createClient<Database>(url,key,{ auth: {persistSession:false,autoRefreshToken:false}, global: { fetch: o.meter ? meteredFetch(o.meter) : scopedFetch } });
}
