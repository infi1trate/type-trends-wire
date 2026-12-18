// Similar brands: each brand's comparable signals are built once for a list (18 Dec 2026). The old way, word for word, is the reference.
import { describe, expect, it } from "vitest";
import { brandPath } from "./ia";
import { SIMILAR_ENOUGH, SIMILAR_MAX, SIMILAR_MIN, SIMILAR_MIN_SHARED, comparable, jaccard, similarBrands, type SimilarResult, type SimilarSite } from "./similar";

const nameOf = (s: SimilarSite) => s.name ?? s.domain;
function oldSimilar(domain: string, sites: readonly SimilarSite[], eligible: ReadonlySet<string>, o: { min?: number; max?: number } = {}): SimilarResult {
  const min = o.min ?? SIMILAR_MIN, max = o.max ?? SIMILAR_MAX;
  const self = sites.find(s => s.domain === domain);
  const mine = self ? comparable(self.traits, eligible) : new Set<string>();
  const items = !mine.size ? [] : sites.filter(s => s.domain !== domain).map(s => {
    const t = comparable(s.traits, eligible);
    return { domain: s.domain, name: nameOf(s), sector: s.sector, sameSector: !!self && s.sector === self.sector, overlap: jaccard(mine, t), shared: [...mine].filter(k => t.has(k)).sort(), href: brandPath(s.domain) };
  }).filter(s => s.overlap >= min && s.shared.length >= SIMILAR_MIN_SHARED)
    .sort((a, b) => b.overlap - a.overlap || Number(b.sameSector) - Number(a.sameSector) || a.name.localeCompare(b.name) || a.domain.localeCompare(b.domain))
    .slice(0, max);
  const enough = items.length >= SIMILAR_ENOUGH, pctMin = Math.round(min * 100);
  const line = !mine.size ? "No measured headline signal on this brand's latest capture yet, so there is nothing to compare."
    : enough ? `The ${items.length} tracked brands sharing the most measured headline signals with it (at least ${pctMin}% overlap and ${SIMILAR_MIN_SHARED} shared signals).`
    : items.length === 0 ? `No tracked brand shares at least ${pctMin}% (and ${SIMILAR_MIN_SHARED} or more) of its measured headline signals, so none is called similar.`
    : `Only ${items.length} tracked ${items.length === 1 ? "brand shares" : "brands share"} at least ${pctMin}% (and ${SIMILAR_MIN_SHARED} or more) of its measured headline signals; we show ${items.length === 1 ? "it" : "them"} rather than pad the list.`;
  return { items, enough, basis: mine.size, line };
}
const rng = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const ALL = ["big-type", "dark", "serif", "video-hero", "mono", "grid", "sale", "proof", "quiet", "ai-only-a", "ai-only-b"];
/** Brands with few distinct signals, so ties, full overlaps and empty sets all happen; some with no name, one domain listed twice. */
function panel(seed: number, n: number): SimilarSite[] {
  const r = rng(seed), sectors = ["software", "fintech", "media"];
  const sites = Array.from({ length: n }, (_, k) => ({ domain: `b${k}.example`, name: r() > 0.2 ? `Brand ${Math.floor(r() * 12)}` : null, sector: sectors[Math.floor(r() * 3)]!, traits: ALL.filter(() => r() > 0.55) }));
  sites.push({ ...sites[2]!, traits: ["dark"] });
  return sites;
}
const eligible = new Set(ALL.slice(0, 9));

describe("similar brands, comparable signals built once", () => {
  it("answers every brand exactly as the old way did", () => {
    let listed = 0;
    for (const seed of [3, 11, 99]) {
      const sites = panel(seed, 70);
      for (const d of [...new Set(sites.map(s => s.domain)), "nobody.example"]) {
        const got = similarBrands(d, sites, eligible);
        expect(got, `${seed} ${d}`).toEqual(oldSimilar(d, sites, eligible));
        listed += got.items.length;
      }
    }
    expect(listed).toBeGreaterThan(50);
  });
  it("and with other limits, another eligible set on the same list, and a list that grew", () => {
    const sites = panel(5, 40);
    for (const o of [{ min: 0.3 }, { max: 0 }, { max: 2 }, { min: 1 }, { min: 0, max: 100 }]) for (const s of sites) expect(similarBrands(s.domain, sites, eligible, o)).toEqual(oldSimilar(s.domain, sites, eligible, o));
    const narrow = new Set(["dark", "serif", "mono"]);
    for (const s of sites) expect(similarBrands(s.domain, sites, narrow)).toEqual(oldSimilar(s.domain, sites, narrow));
    for (const s of sites) expect(similarBrands(s.domain, sites, eligible)).toEqual(oldSimilar(s.domain, sites, eligible));
    sites.push({ domain: "late.example", name: "Late", sector: "software", traits: sites[0]!.traits });
    expect(similarBrands("late.example", sites, eligible)).toEqual(oldSimilar("late.example", sites, eligible));
    expect(similarBrands(sites[0]!.domain, sites, eligible)).toEqual(oldSimilar(sites[0]!.domain, sites, eligible));
  });
  it("reads each brand's signals once for a whole panel of asks", () => {
    let reads = 0;
    const sites = panel(8, 60).map(s => ({ ...s, get traits() { reads++; return ALL.slice(0, 4); } })) as unknown as SimilarSite[];
    for (const s of sites) similarBrands(s.domain, sites, eligible);
    expect(reads).toBe(sites.length); // was one read a pair: 61 × 61
  });
});
