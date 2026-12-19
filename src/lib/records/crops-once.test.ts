// Roadmap 3 turn 4 · in the style of sweep-count.test.ts, with the real crop reader (that file stands in the record store, which
// read.server.ts imports).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newRequestMeter, withMeter } from "../mcp/supabase";
import { refreshRecords, resetStepEstimates, type RefreshDeps } from "./refresh.server";

let sent: string[] = [];
beforeEach(() => { sent = []; resetStepEstimates(); vi.stubEnv("SUPABASE_URL", "https://db.test"); vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test"); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("the sweep's crop reads", () => {
  const at = Date.parse("2026-12-17T14:00:00Z");
  const deps = (): Partial<RefreshDeps> => ({ metas: async () => [], checks: async () => new Map(), signalsChanged: async () => null, write: async rows => rows.map(r => r.key), card: async () => ({}), sites: async () => [], similar: async () => [], sector: async () => [] });
  // Roadmap 3 turn 4 · the crops are read once a pass and their requests go side by side: the collections, the gallery and the studies'
  // input all take `allCrops()` (read.server.ts), so a pass that computes two collection pages, the gallery and a study reads them once.
  // Sat 19 Dec 2026 · by blocks of ids, never by offset: the table's read policy runs for every row the database walks, and an
  // offset page walks every row before it.
  const row = (k: number) => ({ id: k, domain: `b${k % 50}.com`, section: "hero", viewport: k % 9 === 0 ? "mobile" : "desktop", captured_at: "2026-12-01T00:00:00+00:00", first_seen_at: null, last_seen_at: null, path: `p/${k}.webp`, width: 1280, height: 800, bytes: 1000, hash: `h${k}` });
  // ids 1 … 12,700 with holes (deleted rows), a whole thousand of ids missing (5,000 – 5,999) and the newest id on a block's edge.
  const crops = Array.from({ length: 12_700 }, (_, k) => k + 1).filter(k => k % 97 !== 0 && !(k >= 5000 && k < 6000) && k <= 12_000).map(row);
  const stand = (asked: string[], track: { out: number; most: number }) => async (input: unknown, init?: { headers?: unknown }) => {
    const u = new URL(String(input)); sent.push(u.href);
    if (!u.pathname.endsWith("/site_crops")) return new Response(JSON.stringify(u.pathname.endsWith("/library_sites") ? Array.from({ length: 50 }, (_, k) => ({ domain: `b${k}.com`, active: true, onboarding: false, name: null, sector: "software", joined_at: null, last_snapshot_at: null })) : []), { status: 200, headers: { "content-type": "application/json", "content-range": "0-49/*" } });
    expect(u.searchParams.get("offset")).toBeNull(); // never by offset
    expect(String(new Headers(init?.headers as never).get("prefer") ?? "")).not.toMatch(/count=/); // and no count: it walks every row
    const limit = Number(u.searchParams.get("limit") ?? 1000), ids = u.searchParams.getAll("id"), order = u.searchParams.get("order") ?? "";
    track.out++; track.most = Math.max(track.most, track.out);
    await new Promise(r => setTimeout(r, 2)); track.out--;
    let rows = crops.slice();
    for (const f of ids) { const [op, v] = f.split(".") as [string, string]; rows = rows.filter(r => op === "gte" ? r.id >= Number(v) : op === "lt" ? r.id < Number(v) : (() => { throw new Error(`unexpected id filter ${f}`); })()); }
    const vp = u.searchParams.get("viewport"); if (vp) rows = rows.filter(r => `eq.${r.viewport}` === vp);
    rows.sort((x, y) => /id\.desc/.test(order) ? y.id - x.id : x.id - y.id);
    asked.push(ids.length ? ids.join("&") : `newest${/id\.desc/.test(order) ? "" : "?"}`);
    const body = rows.slice(0, Math.min(limit, 1000)), cols = (u.searchParams.get("select") ?? "").split(",");
    return new Response(JSON.stringify(body.map(r => Object.fromEntries(cols.map(c => [c, (r as Record<string, unknown>)[c]])))), { status: 200, headers: { "content-type": "application/json", "content-range": `0-${body.length - 1}/*` } });
  };
  it("reads the crops once for two collection pages, the gallery and a study: one request for the newest id, then one per 1,000 ids, six at a time, in id order", async () => {
    const asked: string[] = [], track = { out: 0, most: 0 };
    vi.stubGlobal("fetch", stand(asked, track));
    const m = newRequestMeter(), seen: number[] = [];
    const r = await withMeter(m, () => refreshRecords({ job: "t", deadline: at + 600_000, now: () => at, meter: m, deps: { ...deps(), shared: async () => ({}),
      pageKeys: async () => ["collection:who-went-big:1", "collection:changed-this-month:1", "gallery:default", "data-story:who-went-big-first"],
      page: async () => { const rows = await (await import("../read.server")).allCrops(); seen.push(rows.length); expect(rows.map(c => c.path)).toEqual(crops.map(c => c.path)); return {}; } } }));
    expect(r.errors).toEqual([]);
    expect(seen).toEqual([crops.length, crops.length, crops.length, crops.length]);
    // newest id 12,000 → blocks 0 … 12 (the block of ids 12,000 – 12,999 holds the one newest row; the block 5,000 – 5,999 is empty)
    expect(m.by["site_crops"]).toBe(14);
    expect(asked[0]).toBe("newest");
    expect(asked.slice(1).sort((a, b) => Number(a.split(".")[1]!.split("&")[0]) - Number(b.split(".")[1]!.split("&")[0]))).toEqual(Array.from({ length: 13 }, (_, k) => `gte.${k * 1000}&lt.${(k + 1) * 1000}`));
    expect(track.most).toBe(6);
  });
  it("the same rows as one walk in id order, with a viewport filter too; an empty table costs one request", async () => {
    vi.resetModules();
    const asked: string[] = [], track = { out: 0, most: 0 };
    vi.stubGlobal("fetch", stand(asked, track));
    const { cropRows } = await import("../read.server"), { supabaseAnon } = await import("../mcp/supabase");
    const strip = (r: ReturnType<typeof row>) => { const { id: _id, ...rest } = r; return rest; };
    expect(await cropRows(supabaseAnon())).toEqual(crops.map(strip));
    expect(await cropRows(supabaseAnon(), { desktop: true })).toEqual(crops.filter(c => c.viewport === "desktop").map(strip));
    const kept = crops.splice(0, crops.length); asked.length = 0;
    try { expect(await cropRows(supabaseAnon())).toEqual([]); expect(asked).toEqual(["newest"]); } finally { crops.push(...kept); }
  });
  it("a failed request fails the read (nothing is served short)", async () => {
    vi.resetModules();
    let n = 0;
    const inner = stand([], { out: 0, most: 0 });
    vi.stubGlobal("fetch", async (input: unknown, init?: { headers?: unknown }) => (new URL(String(input)).pathname.endsWith("/site_crops") && ++n === 4) ? new Response(JSON.stringify({ code: "57014", message: "canceling statement due to statement timeout" }), { status: 500, headers: { "content-type": "application/json" } }) : inner(input, init));
    const { cropRows } = await import("../read.server"), { supabaseAnon } = await import("../mcp/supabase");
    await expect(cropRows(supabaseAnon())).rejects.toMatchObject({ code: "57014" });
  });
});
