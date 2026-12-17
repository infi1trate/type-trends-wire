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
  // Roadmap 3 turn 4 · the crops are read once a pass and their pages go side by side: the collections, the gallery and the studies'
  // input all take `allCrops()` (read.server.ts), so a pass that computes two collection pages, the gallery and a study reads them once.
  it("reads the crops once for two collection pages, the gallery and a study: 13 requests for 12,500 crops, six at a time, in id order", async () => {
    const crops = Array.from({ length: 12_500 }, (_, k) => ({ domain: `b${k % 50}.com`, section: "hero", viewport: "desktop", captured_at: "2026-12-01T00:00:00+00:00", first_seen_at: null, last_seen_at: null, path: `p/${k}.webp`, width: 1280, height: 800, bytes: 1000, hash: String(k) }));
    let out = 0, most = 0; const asked: string[] = [];
    vi.stubGlobal("fetch", async (input: unknown, init?: { headers?: unknown }) => {
      const u = new URL(String(input)); sent.push(u.href);
      if (!u.pathname.endsWith("/site_crops")) return new Response(JSON.stringify(u.pathname.endsWith("/library_sites") ? Array.from({ length: 50 }, (_, k) => ({ domain: `b${k}.com`, active: true, onboarding: false, name: null, sector: "software", joined_at: null })) : []), { status: 200, headers: { "content-type": "application/json" } });
      const from = Number(u.searchParams.get("offset") ?? 0), limit = Number(u.searchParams.get("limit") ?? 1000), counted = /count=exact/.test(String(new Headers(init?.headers as never).get("prefer")));
      asked.push(`${from}${counted ? "+count" : ""}`); out++; most = Math.max(most, out);
      await new Promise(r => setTimeout(r, 2)); out--;
      const rows = crops.slice(from, from + Math.min(limit, 1000));
      return new Response(JSON.stringify(rows), { status: 200, headers: { "content-type": "application/json", "content-range": `${from}-${from + rows.length - 1}/${counted ? crops.length : "*"}` } });
    });
    const m = newRequestMeter(), seen: number[] = [];
    const r = await withMeter(m, () => refreshRecords({ job: "t", deadline: at + 600_000, now: () => at, meter: m, deps: { ...deps(), shared: async () => ({}),
      pageKeys: async () => ["collection:who-went-big:1", "collection:changed-this-month:1", "gallery:default", "data-story:who-went-big-first"],
      page: async () => { const rows = await (await import("../read.server")).allCrops(); seen.push(rows.length); expect(rows.map(c => c.path)).toEqual(crops.map(c => c.path)); return {}; } } }));
    expect(r.errors).toEqual([]);
    expect(seen).toEqual([12_500, 12_500, 12_500, 12_500]);
    expect(m.by["site_crops"]).toBe(13);
    expect(asked[0]).toBe("0+count"); // the first page carries the count; the other twelve are known from it
    expect(asked.slice(1).sort((a, b) => Number(a) - Number(b))).toEqual(Array.from({ length: 12 }, (_, k) => String((k + 1) * 1000)));
    expect(most).toBe(6);
  });
});
