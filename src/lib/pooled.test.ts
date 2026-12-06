import { describe, expect, it } from "vitest";
import { chunked, pooled } from "./pooled";

const tick = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

describe("pooled", () => {
  it("keeps the items' order, whatever finishes first", async () => {
    const out = await pooled([30, 5, 20, 1], 3, async (ms, i) => { await tick(ms); return `${i}:${ms}`; });
    expect(out).toEqual(["0:30", "1:5", "2:20", "3:1"]);
  });
  it("never runs more than n at once, and does run n at once", async () => {
    let live = 0, most = 0;
    await pooled(Array.from({ length: 20 }, (_, i) => i), 6, async () => { live++; most = Math.max(most, live); await tick(3); live--; });
    expect(most).toBe(6);
  });
  it("stops starting work after a failure and rejects with it", async () => {
    const started: number[] = [];
    await expect(pooled([0, 1, 2, 3, 4, 5, 6, 7], 2, async i => { started.push(i); await tick(2); if (i === 1) throw new Error("read failed"); return i; })).rejects.toThrow("read failed");
    await tick(20);
    expect(started.length).toBeLessThan(8);
  });
  it("handles nothing, and an n that is not a count", async () => {
    expect(await pooled([], 6, async () => 1)).toEqual([]);
    expect(await pooled([1, 2], 0, async x => x * 2)).toEqual([2, 4]);
  });
});
describe("chunked", () => {
  it("cuts runs of the size, the last one shorter, nothing lost", () => {
    expect(chunked([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunked([], 150)).toEqual([]);
    expect(chunked(Array.from({ length: 300 }, (_, i) => i), 150).map(c => c.length)).toEqual([150, 150]);
  });
});
