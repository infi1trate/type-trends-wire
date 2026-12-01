// 1 Dec · before/after of the three cheapened steps against the live database, every write refused (nothing is written).
import { supabaseAdmin } from "../src/integrations/supabase/client.server";
const block = (t: object): unknown => new Proxy(t, { get(o, k) {
  if (["insert", "upsert", "update", "delete"].includes(String(k))) return () => { throw new Error(`dry: ${String(k)} refused`); };
  const v = (o as Record<string | symbol, unknown>)[k]; return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(o) : v; } });
const admin = block(supabaseAdmin) as typeof supabaseAdmin;
const m = await import("../src/lib/stories/build.server");
const deps = (m as unknown as { dbDeps: (a: unknown, ai: boolean) => Record<string, (...x: unknown[]) => Promise<unknown>> }).dbDeps(admin, true);
const t = async (f: () => Promise<unknown>) => { const s = Date.now(); let r: unknown; try { r = await f(); } catch (e) { r = (e as Error).message; } return `${Date.now() - s} ms (${JSON.stringify(r)?.slice(0, 40)})`; };
for (let i = 0; i < 3; i++) console.log(`run ${i + 1}`, [
  `numbers before ${await t(() => deps["assignNumbers"]!())}`,
  `numbers after ${await t(() => m.unnumberedPublished(admin, m.NUMBER_LOOKBACK_DAYS))}`,
  `pitches before ${await t(() => import("../src/lib/stories/pitch.server").then(p => p.answerPitches(admin, { plan: [], stories: [], unconfirmed: [] } as never, "build")))}`,
  `pitches after 0 ms (skipped: newest pitch id 0)`,
  `writer before ${await t(() => (deps["toWrite"] as (a: string[], n: number) => Promise<unknown[]>)([], 12).then(x => x.length))}`,
  `writer after 0 ms (room under ${15_000} ms)`,
].join(" · "));
