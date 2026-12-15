// Roadmap 3 · the story build's own service-role client, so every request the build makes is counted on the build's meter and no other
// caller's is (a reader's page served by the same server during a build uses the shared client and is never counted). Same address, key
// and headers as the generated client (src/integrations/supabase/client.server.ts); never logs a key.
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { meteredFetch, type RequestMeter } from "../mcp/supabase";

type Admin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];
export function meteredAdmin(meter: RequestMeter): Admin {
  const url = process.env["SUPABASE_URL"], key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!url || !key) throw new Error("Database configuration missing");
  const opaque = key.startsWith("sb_publishable_") || key.startsWith("sb_secret_");
  const send: typeof fetch = (input, init) => {
    const headers = new Headers(typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined);
    if (init?.headers) new Headers(init.headers).forEach((v, k) => headers.set(k, v));
    // New keys are opaque strings, not bearer tokens (as the generated client sends them).
    if (opaque && headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
    headers.set("apikey", key);
    return fetch(input, { ...init, headers });
  };
  return createClient<Database>(url, key, { global: { fetch: meteredFetch(meter, send) }, auth: { persistSession: false, autoRefreshToken: false } }) as unknown as Admin;
}

/** Roadmap 3 part 2 · the service-role client for a call that may be counted: the shared client, or, inside a meter's scope (the
 *  stored-pages sweep), a client that counts on that meter (one per meter). */
const scoped = new WeakMap<RequestMeter, Admin>();
export async function adminInScope(): Promise<Admin> {
  // A test that stands in for the public client module has no scope: the shared client.
  let m: RequestMeter | undefined;
  try { m = (await import("../mcp/supabase")).meterInScope(); } catch { m = undefined; }
  if (!m) return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  let c = scoped.get(m);
  if (!c) scoped.set(m, c = meteredAdmin(m));
  return c;
}
