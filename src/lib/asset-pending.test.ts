import { describe, expect, it } from "vitest";
import { pendingAssetPaths, type PathReader } from "./asset-changes.server";

// 15 Dec 2026 · the asset sweep asked for the measured pictures with `.limit(5000)`; the data API answers 1,000 rows a request. With
// 1,250 measured it took 250 of them for unmeasured and measured them again every five minutes, rewriting their rows each time.
const reader = (assets: string[], grids: string[], asked: string[] = [], fail?: "brand_assets" | "asset_grids"): PathReader => ({
  from: t => ({ select: () => ({ order: (_c, o) => ({ range: async (f, to) => {
    asked.push(`${t} ${f}-${to}`);
    if (fail === t) return { data: null, error: { code: "X" } };
    const rows = t === "brand_assets" ? (o?.ascending === false ? assets : [...assets].reverse()) : [...grids].sort();
    return { data: rows.slice(f, Math.min(to + 1, f + 1000)).map(path => ({ path })), error: null }; // never more than 1,000 a request
  } }) }) }),
});

describe("pictures waiting for a grid", () => {
  it("is only the pictures with no grid, however many grids there are", async () => {
    const assets = Array.from({ length: 1300 }, (_, i) => `a/${String(1300 - i).padStart(5, "0")}.webp`); // newest first
    const grids = assets.slice(50); // the newest 50 have none
    const asked: string[] = [];
    expect(await pendingAssetPaths(reader(assets, grids, asked))).toEqual(assets.slice(0, 50));
    expect(asked.filter(a => a.startsWith("asset_grids")).length).toBe(2); // 1,250 rows: two pages, not one
    expect(asked.filter(a => a.startsWith("brand_assets")).length).toBe(2);
  });
  it("is empty when every picture is measured", async () => {
    const assets = Array.from({ length: 2400 }, (_, i) => `a/${i}.webp`);
    expect(await pendingAssetPaths(reader(assets, assets))).toEqual([]);
  });
  it("keeps the newest first", async () => {
    expect(await pendingAssetPaths(reader(["c", "b", "a"], ["b"]))).toEqual(["c", "a"]);
  });
  it("fails when either list cannot be read (nothing is measured on a guess)", async () => {
    await expect(pendingAssetPaths(reader(["a"], [], [], "asset_grids"))).rejects.toThrow("asset lookup failed");
    await expect(pendingAssetPaths(reader(["a"], [], [], "brand_assets"))).rejects.toThrow("asset lookup failed");
  });
});
