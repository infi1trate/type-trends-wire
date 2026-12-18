// The per-brand contrast counts its sector once (18 Dec 2026). The old way, kept here word for word, is the reference.
import { describe, expect, it } from "vitest";
import { fxInput } from "./fixtures";
import { SIT, signalContrast } from "./stories";
import { activeSites, knows, traitsOf, type DataInput } from "./series";

/** signalContrast as it was until 18 Dec 2026: the sector's rows rebuilt for every brand. */
function oldContrast(i: DataInput, domain: string) {
  const s = i.sites.find(x => x.domain === domain), now = s ? i.history.filter(r => r.now && r.domain !== domain && activeSites(i, [s.sector]).some(a => a.domain === r.domain)) : [];
  const me = i.history.find(r => r.now && r.domain === domain);
  if (!s || !me) return { has: [], lacks: [] };
  const share = (k: string) => { const rs = now.filter(r => knows(k, r)); return rs.length ? { v: rs.filter(r => traitsOf(r).has(k)).length / rs.length, n: rs.length } : null; };
  const rows = i.headline.filter(h => knows(h.key, me)).map(h => ({ ...h, mine: traitsOf(me).has(h.key), sector: share(h.key) })).filter((x): x is typeof x & { sector: { v: number; n: number } } => !!x.sector);
  return {
    has: rows.filter(x => x.mine && x.sector.v < SIT.minority).sort((a, b) => a.sector.v - b.sector.v || a.key.localeCompare(b.key)).slice(0, SIT.picks),
    lacks: rows.filter(x => !x.mine && x.sector.v > SIT.majority).sort((a, b) => b.sector.v - a.sector.v || a.key.localeCompare(b.key)).slice(0, SIT.picks),
  };
}
/** A small repeatable generator, so the awkward inputs below are the same on every run. */
const rng = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

/** The fixture made awkward: some brands inactive, some with two current rows, some with none, one listed twice, AI-tagged rows mixed
 *  with untagged ones, and a headline signal listed twice. */
function awkward(seed: number, perSector: number): DataInput {
  const r = rng(seed), base = fxInput({ perSector });
  const sites = base.sites.map(s => ({ ...s, active: r() > 0.15 }));
  sites.push({ ...sites[3]! });
  const history = base.history.flatMap(row => {
    const x = r();
    const tagged = { ...row, ai_tags: r() > 0.5 ? { layout: { hero: r() > 0.5 ? "video" : "image" }, style: { tags: r() > 0.5 ? ["brutalism"] : ["quiet-minimalism"] } } : null } as typeof row;
    if (row.now && x < 0.08) return [];
    if (row.now && x < 0.2) return [tagged, { ...tagged, hero_media: tagged.hero_media ? null : "webgl", css_features: [] } as typeof row];
    return [tagged];
  });
  const headline = base.headline.length ? [...base.headline, base.headline[0]!] : base.headline;
  return { ...base, sites, history, headline };
}

describe("the per-brand contrast, counted once a sector", () => {
  it("says for every brand exactly what the old way said, on the plain fixture", () => {
    const i = fxInput();
    expect(i.headline.length).toBeGreaterThan(0);
    for (const s of i.sites) expect(signalContrast(i, s.domain), s.domain).toEqual(oldContrast(i, s.domain));
  });
  it("and on awkward inputs: inactive brands, two current rows, none, a brand listed twice, a signal listed twice", () => {
    let withPicks = 0, brands = 0;
    for (const seed of [1, 7, 42, 2026]) {
      const i = awkward(seed, 14);
      for (const d of [...new Set(i.sites.map(s => s.domain)), "not-in-the-panel.example"]) {
        const got = signalContrast(i, d), want = oldContrast(i, d);
        expect(got, `${seed} ${d}`).toEqual(want);
        brands++; if (got.has.length || got.lacks.length) withPicks++;
      }
    }
    expect(withPicks).toBeGreaterThan(brands / 4); // the comparison is over real answers, not empty ones
  });
  it("reads a changed input afresh", () => {
    const i = awkward(5, 10), d = i.sites.find(s => s.active)!.domain;
    signalContrast(i, d);
    const j = { ...i, history: i.history.filter(r => !(r.now && r.domain !== d && r.sector === i.sites.find(s => s.domain === d)!.sector)).concat(i.history.filter(r => r.now && r.domain === d).slice(0, 0)) };
    expect(signalContrast(j, d)).toEqual(oldContrast(j, d));
    i.history.push({ ...i.history.find(r => r.now && r.domain !== d)! }); // the same object, grown in place
    expect(signalContrast(i, d)).toEqual(oldContrast(i, d));
  });
  it("walks the history once a sector, not once a brand", () => {
    const i = fxInput({ perSector: 60 });
    let reads = 0;
    const counted = { ...i, history: new Proxy(i.history, { get(t, p, r) { if (p === Symbol.iterator || p === "filter" || p === "find") reads++; return Reflect.get(t, p, r); } }) } as DataInput;
    for (const s of counted.sites) signalContrast(counted, s.domain);
    const sectors = new Set(counted.sites.map(s => s.sector)).size;
    // One walk a sector for the counts, and one `find` a brand for its own current row (which stops at the first match).
    expect(reads).toBeLessThanOrEqual(sectors + counted.sites.length);
  });
});
