// Freeze one stored checked Digest text with the sheet closest to the one it was written from (owner's decision for W46, 30 Nov):
// the issue as of its week (panel at the week's end) with the chart of a named forecast run, story headlines as they stand.
// Runs the Digest's own check of the stored text against that sheet; inserts into digest_sheets only with --write and no failures.
// bun scripts/digest-freeze.ts --week 2026-W46 --text 3 --run 16 [--facts-only] [--write]
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const week = arg("--week")!, textId = Number(arg("--text")), runId = Number(arg("--run")), write = process.argv.includes("--write"), factsOnly = process.argv.includes("--facts-only");
const { editionRows, frozenSheet, seriesOfRun } = await import("../src/lib/digest/digest.server");
const { issueOf, checkDigestText, digestHash, isFactFailure } = await import("../src/lib/digest/writer");
const { FROZEN_V } = await import("../src/lib/digest/as-of");
const { seededNames } = await import("../src/lib/brand-names");
const { supabaseAnon } = await import("../src/lib/mcp/supabase");
const { supabaseAdmin } = await import("../src/integrations/supabase/client.server");
const db = supabaseAnon();
if (await frozenSheet(db, week)) { console.log("already frozen"); process.exit(0); }
const rows = await editionRows(week); if (!rows) throw new Error("no issue");
const keys = new Set(rows.stories.flatMap(s => s.signal_keys));
const asOf = { ...rows, series: await seriesOfRun(db, runId, keys) };
const r = issueOf(asOf)!; const hash = digestHash(r.sheet);
const t = await supabaseAdmin.from("digest_texts").select("*").eq("id", textId).single(); if (t.error) throw t.error;
const x = t.data;
const sites = await db.from("library_sites").select("name").not("name", "is", null).limit(1000);
const known = { names: [...new Set([...seededNames(), ...(sites.data ?? []).map(s => s.name!).filter(Boolean)])] };
const all = checkDigestText({ headline: x.headline, deck: x.deck, argument: x.argument as string[], changes: x.changes as string[], chart_caption: x.chart_caption ?? "", use: x.use_text ?? "" }, r.sheet, r.edition.cover.terms, known);
// --facts-only (owner, 30 Nov): a published text is not held to voice rules newer than it; only facts failures block, the rest are listed.
const fail = factsOnly ? all.filter(isFactFailure) : all, set_aside = factsOnly ? all.filter(f => !isFactFailure(f)) : [];
console.log(JSON.stringify({ week, text: textId, run: runId, hash, stored_hash: x.facts_hash, passed: x.passed, numbers: r.sheet.numbers, chart: r.sheet.chart, failures: fail, set_aside }, null, 1));
if (write && !fail.length && x.passed) {
  const { error } = await supabaseAdmin.from("digest_sheets").insert({ text_id: textId, week, facts_hash: hash, sheet: { v: FROZEN_V, hash, sheet: r.sheet, series: asOf.series, numbers: asOf.numbers } as never });
  console.log(error ? `insert failed: ${error.message}` : "frozen");
}
process.exit(0);
