import { describe, expect, it } from "vitest";
import { checksNow, knownPages, PAGES_AT_ONCE } from "./integrity.server";

// 13 Dec 2026 · a build after a crawl computed the rebrands afresh with its function pages one after another (7.5 s) and ran out of
// time. A function that answers one row per id at most has a known number of pages: they are asked for side by side.
describe("pages known beforehand", () => {
  it("names the starts of the 1,000-row pages that can hold the rows", () => {
    expect(knownPages(0)).toEqual([]);
    expect(knownPages(1)).toEqual([0]);
    expect(knownPages(1000)).toEqual([0]);
    expect(knownPages(1001)).toEqual([0, 1000]);
    expect(knownPages(5800)).toEqual([0, 1000, 2000, 3000, 4000, 5000]);
  });

  it("asks the checks function for every page once, several at a time, and gives the same answer as one page after another", async () => {
    const ids = Array.from({ length: 5800 }, (_, i) => i + 1);
    const row = (id: number) => ({ event_id: id, verdict: id % 3 === 0 ? null : "pass", pass_fields: ["h1"], fields: {}, marks: id % 500 === 0 ? [{ field: "h1", kind: "wrong", reason: "r" }] : null, newest_capture: id % 2 ? "2026-12-13T00:00:00+00:00" : null });
    let out = 0, most = 0; const asked: number[] = [];
    const db = { rpc: (fn: string, args: { p_ids: number[] }) => ({ order: () => ({ range: async (f: number, t: number) => {
      expect(fn).toBe("story_build_checks");
      asked.push(f); out++; most = Math.max(most, out);
      await new Promise(r => setTimeout(r, 5));
      out--;
      return { data: [...args.p_ids].sort((a, b) => a - b).slice(f, t + 1).map(row), error: null };
    } }) }) };
    const got = await checksNow(db as never, ids, null);
    expect([...asked].sort((a, b) => a - b)).toEqual([0, 1000, 2000, 3000, 4000, 5000]);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(PAGES_AT_ONCE);
    expect(got.base.size).toBe(ids.filter(id => id % 3 !== 0).length);
    expect(got.marks.size).toBe(11);
    expect(got.newest.size).toBe(2900);
  });

  it("fails as a whole when one page fails (the caller falls back to its old reader)", async () => {
    const db = { rpc: () => ({ order: () => ({ range: async (f: number) => (f === 1000 ? { data: null, error: { code: "X" } } : { data: [], error: null }) }) }) };
    await expect(checksNow(db as never, Array.from({ length: 2500 }, (_, i) => i + 1), null)).rejects.toBeTruthy();
  });
});
