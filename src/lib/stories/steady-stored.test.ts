// @vitest-environment node
// Roadmap 3 · steadiness read by run (one database function, one request per 1,000 homepages per run) gives the chunked reader's
// answer on the same rows, and its request count does not grow with captures; a stored result is used only against the same print.
import { describe, expect, it } from "vitest";
import { steadyFor } from "./steady.server";
import { AI_FIELDS } from "./steady";
import { inputPrint, reusable, steadyInOrder, sourcesOf, INPUT_VERSION } from "./build-inputs";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {}, requests = 0;
function builder(start: Row[]) {
  let rows = [...start], sorted = false;
  const orders: string[] = [];
  const sort = () => { if (sorted) return; sorted = true; rows.sort((a, b) => { for (const c of orders) { const x = a[c] as never, y = b[c] as never; if (x !== y) return x < y ? -1 : 1; } return 0; }); };
  const q = {
    select: () => q, eq: (c: string, v: unknown) => { rows = rows.filter(r => r[c] === v); return q; }, in: (c: string, vs: unknown[]) => { const s = new Set(vs); rows = rows.filter(r => s.has(r[c])); return q; },
    lte: (c: string, v: never) => { rows = rows.filter(r => (r[c] as never) <= v); return q; }, order: (c: string) => { orders.push(c); return q; },
    range: (f: number, t: number) => { sort(); rows = rows.slice(f, t + 1); return q; },
    then: (ok: (v: { data: Row[]; error: null }) => unknown) => { sort(); requests++; return Promise.resolve({ data: rows, error: null }).then(ok); },
  };
  return q;
}
/** The database function, word for word: per homepage, the newest live desktop home capture at or before the run whose reading was
 *  written at or before it, is fresh (not carried), not low confidence and not blocked; a tie in time goes to the lower id. */
function readings(at: string): Row[] {
  const tags = new Map(tables["library_tags"]!.map(t => [t["snapshot_id"], t])), best = new Map<string, Row>();
  for (const s of [...tables["library_snapshots"]!].sort((a, b) => (a["id"] as number) - (b["id"] as number))) {
    const t = tags.get(s["id"]), tg = t?.["tags"] as Row | null | undefined;
    if (s["source"] !== "live" || s["page_type"] !== "home" || s["viewport"] !== "desktop" || (s["captured_at"] as string) > at) continue;
    if (!t || !tg || t["carried_from"] != null || (t["created_at"] as string) > at || tg["low_confidence"] === true || (tg["blocked_reason"] != null && tg["blocked_reason"] !== "")) continue;
    const b = best.get(s["domain"] as string);
    if (!b || (s["captured_at"] as string) > (b["captured_at"] as string)) best.set(s["domain"] as string, { domain: s["domain"], captured_at: s["captured_at"], tags: tg });
  }
  return [...best.values()];
}
const db = { from: (t: string) => builder(tables[t] ?? []), rpc: (f: string, a: { p_at: string }) => { if (f !== "story_build_readings") throw new Error(f); return builder(readings(a.p_at)); } };
const early = "2026-11-29T09:30:00Z", late = "2026-12-06T09:30:00Z", SECTORS = ["saas", "fintech", "media", "retail"];
function seed(brands: number, weeks: number) {
  const snaps: Row[] = [], tags: Row[] = []; let id = 5000;
  for (let week = 0; week < weeks; week++) for (let b = 0; b < brands; b++) {
    if ((b + week) % 4 === 0) continue;
    const day = new Date(Date.parse("2026-12-10T05:00:00Z") - (weeks - 1 - week) * 7 * 864e5 + (b % 3) * 3_600_000).toISOString();
    const sid = id++;
    snaps.push({ id: sid, domain: `brand${b}.com`, captured_at: day, source: b % 37 === 0 && week === 3 ? "wayback" : "live", page_type: b % 29 === 0 && week === 2 ? "pricing" : "home", viewport: sid % 23 === 0 ? "mobile" : "desktop" });
    if (sid % 9 === 0) continue;
    tags.push({ snapshot_id: sid, created_at: new Date(Date.parse(day) + (sid % 5 === 0 ? 9 * 864e5 : 3_600_000)).toISOString(), carried_from: sid % 11 === 0 ? "2026-10-01T00:00:00Z" : null,
      tags: sid % 13 === 0 ? null : { hero_layout: ["split", "centered", "full-bleed"][(sid + week) % 3], aesthetic: [["minimal", "calm"], ["brutalist"], ["playful"]][(sid >> 1) % 3], tone: [["plain"], ["irreverent"]][sid % 2], imagery: sid % 4 ? "photo" : null, low_confidence: sid % 17 === 0, blocked_reason: sid % 19 === 0 ? "cookie wall" : "" } });
  }
  tables = { library_snapshots: snaps, library_tags: tags };
}
const sitesOf = (brands: number) => new Map(Array.from({ length: brands }, (_, b) => [`brand${b}.com`, SECTORS[b % SECTORS.length]!]));
const pairs = [...AI_FIELDS.map(field => ({ field, scope: "all" })), { field: "hero_layout" as const, scope: "fintech" }, { field: "tone" as const, scope: "media" }];

describe("steadiness read by run", () => {
  it("is the chunked reader's steadiness, field for field and home for home, at 566 brands in 2 requests", async () => {
    seed(566, 9);
    requests = 0; const old = await steadyFor(db, pairs, sitesOf(566), early, late); const oldRequests = requests;
    requests = 0; const now = await steadyFor(db, pairs, sitesOf(566), early, late, { byRun: true });
    expect(now).toEqual(old);
    expect(old.some(x => x.judged && x.changed > 0)).toBe(true);
    expect(requests).toBe(2); expect(oldRequests).toBeGreaterThan(20);
  });
  it("only pages by homepages: ten times the brands and three times the captures each is rows / 1,000 pages per run and nothing else", async () => {
    seed(5660, 27);
    requests = 0; const now = await steadyFor(db, pairs, sitesOf(5660), early, late, { byRun: true });
    const homes = readings(late).length, homesEarly = readings(early).length;
    expect(requests).toBe(Math.floor(homes / 1000) + 1 + Math.floor(homesEarly / 1000) + 1);
    expect(requests).toBeLessThanOrEqual(12);
    requests = 0; const old = await steadyFor(db, pairs, sitesOf(5660), early, late);
    expect(now).toEqual(old); expect(requests).toBeGreaterThan(500);
  });
  it("one scope only reads the same function (the caller keeps its own homepages)", async () => {
    seed(566, 9);
    const one = [{ field: "tone" as const, scope: "media" }];
    expect(await steadyFor(db, one, sitesOf(566), early, late, { byRun: true })).toEqual(await steadyFor(db, one, sitesOf(566), early, late));
  });
});

describe("a stored input is used only against the same print", () => {
  const sources = sourcesOf({ writes: { library_snapshots: 4253, library_tags: 3472, library_events: 9 }, newest: { library_snapshots: 31000, library_tags: "2026-12-13T10:00:00+00:00" } })!;
  const extra = { early, late, needs: ["tone|all"], panel: "abc" };
  it("no print without the tables' counts, and nothing is reused without a print", () => {
    expect(inputPrint("steady", null, extra)).toBeNull();
    expect(inputPrint("steady", sourcesOf({ writes: { library_snapshots: 1 }, newest: {} }), extra)).toBeNull();
    expect(sourcesOf({ writes: null })).toBeNull();
    expect(reusable({ print: {}, value: [] }, null)).toBe(false);
    expect(reusable(undefined, inputPrint("steady", sources, extra))).toBe(false);
  });
  it("the same print in any key order is reused; a write to a table it reads, another run, panel or version is not; other tables do not matter", () => {
    const p = inputPrint("steady", sources, extra)!;
    expect(p).toEqual({ ...extra, v: INPUT_VERSION, src: { library_snapshots: [4253, 31000], library_tags: [3472, "2026-12-13T10:00:00+00:00"] } });
    const stored = { print: JSON.parse(JSON.stringify({ src: p.src, v: p.v, panel: "abc", needs: ["tone|all"], late, early })), value: [] };
    expect(reusable(stored, p)).toBe(true);
    expect(reusable(stored, inputPrint("steady", { ...sources, writes: { ...sources.writes, library_events: 10 } }, extra))).toBe(true);
    expect(reusable(stored, inputPrint("steady", { ...sources, writes: { ...sources.writes, library_tags: 3473 } }, extra))).toBe(false);
    expect(reusable(stored, inputPrint("steady", { ...sources, newest: { ...sources.newest, library_snapshots: 31001 } }, extra))).toBe(false);
    expect(reusable(stored, inputPrint("steady", sources, { ...extra, late: "2026-12-13T09:30:00Z" }))).toBe(false);
    expect(reusable(stored, inputPrint("steady", sources, { ...extra, panel: "abd" }))).toBe(false);
    expect(reusable({ ...stored, print: { ...p, v: INPUT_VERSION - 1 } }, p)).toBe(false);
    expect(reusable({ ...stored, value: null }, p)).toBe(false);
  });
  it("stored steadiness comes back in the order asked; a missing or malformed pair means compute again", () => {
    const a = { field: "tone", scope: "all", both: 20, changed: 9, steady: false, judged: true, homes: [] }, b = { field: "imagery", scope: "media", both: 3, changed: 0, steady: true, judged: false, homes: [] };
    expect(steadyInOrder([a, b], [{ field: "imagery", scope: "media" }, { field: "tone", scope: "all" }])).toEqual([b, a]);
    expect(steadyInOrder([a], [{ field: "imagery", scope: "media" }])).toBeNull();
    expect(steadyInOrder([{ ...a, steady: "no" }], [{ field: "tone", scope: "all" }])).toBeNull();
    expect(steadyInOrder({ a }, [])).toBeNull();
  });
});
