// Roadmap 3 · turn 5: a reader asks the `_v2` function, then the first version, then its own chunked reads. The carousel and text readers
// here; the sides in brand-cards.test.ts and the studies' snaps in data-stories/input-load.test.ts, against their own stand-ins.
import { describe, expect, it } from "vitest";
import { v2First } from "./fn-v2";
import { carouselSnapshots } from "./carousel.server";
import { snapshotTexts } from "./promo.server";

type Row = Record<string, unknown>;
const SNAPS: Row[] = [1, 2, 3].map(id => ({ id, domain: "a.example", page_type: "home", viewport: "desktop", captured_at: `2026-12-0${id}T00:00:00Z`, source: "archive", hc: id === 2, lx_h1: `Headline ${id}`, lx_h2: [], lx_ctas: ["Buy"] }));
function standIn(broken: string[]) {
  const asked: string[] = [];
  const answer = (name: string, rows: Row[]) => { asked.push(name); return broken.includes(name) ? { data: null, error: { message: "down" } } : { data: rows, error: null }; };
  const chain = (name: string, rows: Row[]) => { const q: Row = { select: () => q, order: () => q, in: () => q, eq: () => q, gte: () => q, range: () => Promise.resolve(answer(name, rows)), then: (ok: (v: unknown) => unknown) => Promise.resolve(answer(name, rows)).then(ok) }; return q; };
  const db = {
    from: (t: string) => chain(t, SNAPS),
    rpc: (fn: string) => chain(`rpc:${fn}`, fn.startsWith("story_build_carousel") ? SNAPS.filter(s => s["hc"]).map(s => ({ id: s["id"] })) : SNAPS),
  };
  return { db: db as never, asked };
}

describe("the `_v2` functions come first", () => {
  it("v2First asks the `_v2` name, then the first version, and lets the first version's failure through", async () => {
    const seen: string[] = [];
    expect(await v2First("f", async fn => { seen.push(fn); return fn; })).toBe("f_v2");
    expect(await v2First("f", async fn => { seen.push(fn); if (fn === "f_v2") throw new Error("down"); return fn; })).toBe("f");
    await expect(v2First("f", async fn => { seen.push(fn); throw new Error(fn); })).rejects.toThrow("f");
    expect(seen).toEqual(["f_v2", "f_v2", "f", "f_v2", "f"]);
  });
  for (const [what, base, table, read] of [
    ["carousel captures", "story_build_carousel", "library_snapshot_fields", async (db: never) => [...await carouselSnapshots(db, [1, 2, 3], { fn: true })]],
    ["capture texts", "story_build_texts", "library_snapshots", async (db: never) => [...await snapshotTexts(db, [1, 2, 3], { fn: true })]],
  ] as const) it(`${what}: \`${base}_v2\`, then \`${base}\`, then the chunked reads, with the same answer`, async () => {
    const all = standIn([]), want = await read(all.db);
    expect(all.asked).toEqual([`rpc:${base}_v2`]);
    expect(want.length).toBeGreaterThan(0);
    const first = standIn([`rpc:${base}_v2`]);
    expect(await read(first.db)).toEqual(want);
    expect(first.asked).toEqual([`rpc:${base}_v2`, `rpc:${base}`]);
    const none = standIn([`rpc:${base}_v2`, `rpc:${base}`]);
    expect(await read(none.db)).toEqual(want);
    expect(none.asked).toEqual([`rpc:${base}_v2`, `rpc:${base}`, table]);
  });
});
