// Times the story build's after-store parts against the live database with every write refused (nothing is written).
import { supabaseAdmin } from "../src/integrations/supabase/client.server";
const block = (t: object): unknown => new Proxy(t, { get(o, k) {
  if (["insert", "upsert", "update", "delete"].includes(String(k))) return () => { throw new Error(`dry: ${String(k)} refused`); };
  const v = (o as Record<string | symbol, unknown>)[k]; return typeof v === "function" ? (...a: unknown[]) => { const r = (v as (...x: unknown[]) => unknown).apply(o, a); return r && typeof r === "object" && k === "from" ? block(r as object) : r; } : v; } });
const admin = block(supabaseAdmin) as typeof supabaseAdmin;
const m = await import("../src/lib/stories/build.server");
const deps = (m as unknown as { dbDeps: (a: unknown, ai: boolean) => Record<string, (...x: unknown[]) => Promise<unknown>> }).dbDeps(admin, false);
for (let i = 0; i < 3; i++) {
  const existing = await deps["existing"]!(new Date(Date.now() - 37 * 864e5).toISOString());
  const t = async (n: string, f: () => Promise<unknown>) => { const s = Date.now(); let r: unknown; try { r = await f(); } catch (e) { r = (e as Error).message; } return `${n} ${Date.now() - s} ms (${JSON.stringify(r)})`; };
  const s = Date.now(), out = [
    await t("numbers", () => deps["assignNumbers"]!()),
    await t("kept_crops", () => deps["keepCrops"]!()),
    await t("reread", async () => (await (await import("../src/lib/stories/reread-retire.server")).retireRereadStories(admin, existing as never, { dry: true })).retired.length),
    await t("pitches(list)", async () => (await import("../src/lib/stories/pitch.server")).answerPitches(admin, { plan: [], refusals: [] } as never, "build").catch(e => (e as Error).message)),
  ];
  console.log(`run ${i + 1}: ${Date.now() - s} ms · ${out.join(" · ")}`);
}
