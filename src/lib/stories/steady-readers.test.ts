// @vitest-environment node
// 8 Dec 2026 · runReadings and snapshotTexts read their chunks six at once instead of one after another. These tests hold both to the
// old readers' answers on the same rows.
import { describe, expect, it } from "vitest";
import { runReadings, STEADY_AT_ONCE } from "./steady.server";
import { snapshotTexts } from "../promo.server";
import { promoTexts } from "../promo";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
let live = 0, most = 0, requests = 0;
function from(table: string) {
  let rows = [...(tables[table] ?? [])], sorted = false;
  const orders: { col: string; asc: boolean }[] = [];
  const sort = () => { if (sorted) return; sorted = true; rows.sort((a, b) => { for (const o of orders) { const x = a[o.col] as never, y = b[o.col] as never; if (x !== y) return (x < y ? -1 : 1) * (o.asc ? 1 : -1); } return 0; }); };
  const q = {
    select: (_c: string) => q,
    eq: (c: string, v: unknown) => { rows = rows.filter(r => r[c] === v); return q; },
    in: (c: string, vs: unknown[]) => { rows = rows.filter(r => vs.includes(r[c])); return q; },
    lte: (c: string, v: never) => { rows = rows.filter(r => (r[c] as never) <= v); return q; },
    order: (col: string, o: { ascending?: boolean } = {}) => { orders.push({ col, asc: o.ascending !== false }); return q; },
    range: (f: number, t: number) => { sort(); rows = rows.slice(f, t + 1); return q; },
    then: (ok: (v: { data: Row[]; error: null }) => unknown) => {
      sort(); requests++; live++; most = Math.max(most, live);
      // later requests answer sooner, so order can only come from the reader, not from arrival
      return new Promise<{ data: Row[]; error: null }>(r => setTimeout(() => { live--; r({ data: rows, error: null }); }, 1 + (97 - (requests % 7) * 13) % 9)).then(ok);
    },
  };
  return q;
}
const db = { from } as never;

const early = "2026-11-29T09:30:00Z", late = "2026-12-06T09:30:00Z";
function seed() {
  const snaps: Row[] = [], tags: Row[] = []; let id = 5000;
  for (let week = 0; week < 9; week++) for (let b = 0; b < 620; b++) {
    if ((b + week) % 4 === 0) continue;
    const day = new Date(Date.parse("2026-10-12T05:00:00Z") + week * 7 * 864e5 + (b % 3) * 3_600_000).toISOString();
    for (const dup of (b % 41 === 0 ? [0, 1] : [0])) {   // two captures at one time for a few brands: the tie goes to the first read
      const sid = id++;
      snaps.push({ id: sid, domain: `brand${b}.com`, captured_at: day, source: b % 37 === 0 && week === 3 ? "wayback" : "live", page_type: b % 29 === 0 && week === 2 ? "pricing" : "home", viewport: "desktop", lx_h1: `Headline ${sid}`, lx_h2: sid % 3 ? `Sub ${sid}` : null, lx_ctas: sid % 2 ? ["Start free", "Book a demo"] : null });
      if (sid % 9 === 0) continue;   // no reading for some captures
      tags.push({ snapshot_id: sid, created_at: new Date(Date.parse(day) + (sid % 5 === 0 ? 9 * 864e5 : 3_600_000)).toISOString(), carried_from: sid % 11 === 0 ? "earlier" : null,
        tags: sid % 13 === 0 ? null : { hero_layout: ["split", "centered", "full-bleed"][(sid + dup) % 3], aesthetic: [["minimal"], ["brutalist"], ["playful"]][sid % 3], tone: [["plain"], ["irreverent"]][sid % 2], low_confidence: sid % 17 === 0, blocked_reason: sid % 19 === 0 ? "cookie wall" : "" } });
    }
  }
  tables["library_snapshots"] = snaps; tables["library_tags"] = tags;
}
/** runReadings as it stood at 0160251: every chunk one after another. */
async function oldSnapsAndTags(domains: string[], latest: string) {
  const snaps: Row[] = [];
  for (let i = 0; i < domains.length; i += 150) for (let f = 0; ; f += 1000) {
    const r = await (db as { from: typeof from }).from("library_snapshots").select("id,domain,captured_at").in("domain", domains.slice(i, i + 150)).eq("source", "live").eq("page_type", "home").eq("viewport", "desktop").lte("captured_at", latest as never).order("id").range(f, f + 999) as unknown as { data: Row[] };
    snaps.push(...r.data); if (r.data.length < 1000) break;
  }
  const tags = new Map<number, Row>(), ids = snaps.map(s => s["id"] as number);
  for (let i = 0; i < ids.length; i += 150) { const r = await (db as { from: typeof from }).from("library_tags").select("x").in("snapshot_id", ids.slice(i, i + 150)) as unknown as { data: Row[] }; for (const t of r.data) tags.set(t["snapshot_id"] as number, t); }
  return { snaps, tags };
}

describe("the story build's chunked readers", () => {
  it("runReadings gives the readings of the one-after-another reader for both runs, with at most six requests at once", async () => {
    seed();
    const domains = Array.from({ length: 566 }, (_, b) => `brand${b}.com`);
    const { snaps, tags } = await oldSnapsAndTags(domains, late);
    // The old reader's choice, word for word: the newest usable fresh reading at or before the run; a tie keeps the first read.
    const want = (at: string) => {
      const best = new Map<string, { s: Row; t: Row }>();
      for (const s of snaps) {
        const t = tags.get(s["id"] as number), tg = t?.["tags"] as Record<string, unknown> | null | undefined;
        if (!t || !tg || t["carried_from"] || (s["captured_at"] as string) > at || (t["created_at"] as string) > at) continue;
        if (tg["low_confidence"] === true || (tg["blocked_reason"] != null && tg["blocked_reason"] !== "")) continue;
        const b = best.get(s["domain"] as string);
        if (!b || (s["captured_at"] as string) > (b.s["captured_at"] as string)) best.set(s["domain"] as string, { s, t });
      }
      return new Map([...best].map(([d, { s, t }]) => [d, `${s["captured_at"]} ${(t["tags"] as Record<string, unknown>)["hero_layout"]}`]));
    };
    most = 0; requests = 0;
    const got = await runReadings(db, domains, [early, late]);
    for (const at of [early, late]) {
      const w = want(at), g = got.get(at)!;
      expect([...g.keys()].sort()).toEqual([...w.keys()].sort());
      expect(g.size).toBeGreaterThan(400);
      for (const [d, x] of g) expect(`${x.hero_layout?.at} ${x.hero_layout?.value}`).toBe(w.get(d));
    }
    expect(requests).toBeGreaterThan(20);
    expect(most).toBeGreaterThan(1); expect(most).toBeLessThanOrEqual(STEADY_AT_ONCE);
  });
  it("snapshotTexts gives the same texts per id, six requests at once at most", async () => {
    seed(); most = 0; requests = 0;
    const all = tables["library_snapshots"]!, ids = [...all.filter((_, i) => i % 3 === 0).map(s => s["id"] as number), null, undefined, 5000, 5000];
    const got = await snapshotTexts(db, ids);
    const want = new Map(all.filter((_, i) => i % 3 === 0).map(s => [s["id"] as number, promoTexts(s as never)]));
    expect(got.size).toBe(want.size);
    for (const [id, t] of want) expect(got.get(id)).toEqual(t);
    expect(requests).toBe(Math.ceil(want.size / 200));
    expect(most).toBeGreaterThan(1); expect(most).toBeLessThanOrEqual(6);
    expect((await snapshotTexts(db, [null, undefined])).size).toBe(0);
  });
});
