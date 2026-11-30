// Times the story build's sites_history reads one by one (anonymous reader; reads only).
import { supabaseAnon } from "../src/lib/mcp/supabase";
import { historyRows, panelDomainSet } from "../src/lib/history.server";
const db = supabaseAnon();
const HIST = "domain,quarter,sector,captured_at,theme,h1_family,webfont,h1_tracking,css_features,frameworks,hero_media,ai_tags,h1_size_px,cta_radius_bucket,whitespace_ratio";
const t = async (n: string, f: () => Promise<unknown>) => { const s = Date.now(); const r = await f(); const len = Array.isArray(r) ? r.length : (r as { size?: number; rows?: unknown[] })?.size ?? (r as { rows?: unknown[] })?.rows?.length; return `${n} ${Date.now() - s} ms (${len})`; };
for (let i = 0; i < 3; i++) {
  const s = Date.now();
  const out = await Promise.all([
    t("history now", () => historyRows(db, HIST, { now: true })),
    t("history archive", () => historyRows(db, HIST, { now: false })),
    t("panel set", () => panelDomainSet(db)),
    t("rebrands", () => import("../src/lib/rebrands.server").then(m => m.rebrandRows())),
  ]);
  console.log(`run ${i + 1} side by side ${Date.now() - s} ms: ` + out.join(" · "));
  console.log("  alone: " + (await t("archive alone", () => historyRows(db, HIST, { now: false }))) + " · " + (await t("rebrands alone", () => import("../src/lib/rebrands.server").then(m => m.rebrandRows()))));
}
