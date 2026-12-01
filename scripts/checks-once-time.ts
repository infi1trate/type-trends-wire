// Dry timing of the story build's checks step: judging every change vs judging once (anonymous reader; writes nothing).
import { supabaseAnon } from "../src/lib/mcp/supabase";
import { computeChecks, computeChecksOnce, latestChecks } from "../src/lib/integrity.server";
const db = supabaseAnon(), now = Date.now();
const ev: any[] = [];
for (let f = 0; ; f += 1000) { const { data, error } = await db.from("library_events").select("id,domain,type,before,after,detected_at,source,page_type,viewport,snapshot_id,prev_snapshot_id").eq("source", "live").gte("detected_at", new Date(now - 37 * 864e5).toISOString()).order("id").range(f, f + 999); if (error) throw error; ev.push(...data!); if (data!.length < 1000) break; }
const t = async (n: string, f: () => Promise<unknown>) => { const s = Date.now(); await f(); console.log(n, Date.now() - s, "ms"); };
for (let i = 0; i < 3; i++) {
  await t("before: judge all", () => computeChecks(db, ev));
  await t("after, first build (no judged times): ", async () => { const r = await computeChecksOnce(db, ev, now); console.log("  judged", r.judged.length, "reused", r.reused); });
  await t("after, all judged (reads only: verdicts+marks, judged times, new captures)", async () => { await latestChecks(db, ev.map(e => e.id)); await db.from("change_judged").select("event_id,judged_at").in("event_id", ev.slice(0, 200).map(e => e.id)); });
}
console.log("events", ev.length);
