// SIMILAR BRANDS, pure: the tracked brands nearest to one brand by measured overlap. Jaccard overlap of headline signals on each
// brand's latest capture, counting measured signals only (AI estimates never make two brands "similar"). Below SIMILAR_MIN a brand
// is not called similar; ties go to the same sector, then by name. Fewer than SIMILAR_ENOUGH clear the bar → say so, never pad.
import { brandPath } from "./ia";

/** Minimum Jaccard overlap (shared ÷ either) of measured headline signals for a brand to be called similar. */
export const SIMILAR_MIN = 0.6;
/** …and at least this many shared signals, so one common signal (say, system fonts) never makes two brands similar on its own. */
export const SIMILAR_MIN_SHARED = 2;
export const SIMILAR_MAX = 6;
/** Below this many similar brands the page says so instead of listing a short, padded set. */
export const SIMILAR_ENOUGH = 3;

export type SimilarSite = { domain: string; name: string | null; sector: string; traits: string[] };
export type SimilarBrand = { domain: string; name: string; sector: string; sameSector: boolean; overlap: number; shared: string[]; href: string };
export type SimilarResult = { items: SimilarBrand[]; enough: boolean; basis: number; line: string };

export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let i = 0; for (const x of a) if (b.has(x)) i++;
  const u = a.size + b.size - i;
  return u ? i / u : 0;
}
/** The signals similarity is measured on: headline-tier, measured-basis signals the brand shows on its latest capture. */
export const comparable = (traits: readonly string[], eligible: ReadonlySet<string>) => new Set(traits.filter(t => eligible.has(t)));

const nameOf = (s: SimilarSite) => s.name ?? s.domain;
/** Each brand's comparable signals, made once for a list of brands and a set of eligible signals, and where each domain first sits in
 *  the list. 18 Dec 2026 · the sweep asks for every brand's similar brands against the same list: until now each ask rebuilt every
 *  brand's set and every pair's shared list (566 × 566 of each, about 2 s of computing a pass, growing with the square of the panel). */
const comparableCache = new WeakMap<readonly SimilarSite[], { sig: string; n: number; sets: Set<string>[]; first: Map<string, number> }>();
function comparables(sites: readonly SimilarSite[], eligible: ReadonlySet<string>) {
  const sig = [...eligible].sort().join("\u0001");
  let c = comparableCache.get(sites);
  if (!c || c.sig !== sig || c.n !== sites.length) {
    const first = new Map<string, number>();
    sites.forEach((s, k) => { if (!first.has(s.domain)) first.set(s.domain, k); });
    comparableCache.set(sites, c = { sig, n: sites.length, sets: sites.map(s => comparable(s.traits, eligible)), first });
  }
  return c;
}
export function similarBrands(domain: string, sites: readonly SimilarSite[], eligible: ReadonlySet<string>, o: { min?: number; max?: number } = {}): SimilarResult {
  const min = o.min ?? SIMILAR_MIN, max = o.max ?? SIMILAR_MAX;
  const c = comparables(sites, eligible), at = c.first.get(domain);
  const self = at === undefined ? undefined : sites[at];
  const mine = at === undefined ? new Set<string>() : c.sets[at]!;
  const items: SimilarBrand[] = [];
  if (mine.size) for (let k = 0; k < sites.length; k++) {
    const s = sites[k]!;
    if (s.domain === domain) continue;
    // The overlap first, as a count; the list of shared signals is built only for a brand that clears the bar.
    const t = c.sets[k]!;
    let i = 0; for (const x of mine) if (t.has(x)) i++;
    const u = mine.size + t.size - i, overlap = u ? i / u : 0;
    if (!(overlap >= min) || i < SIMILAR_MIN_SHARED) continue;
    items.push({ domain: s.domain, name: nameOf(s), sector: s.sector, sameSector: !!self && s.sector === self.sector, overlap, shared: [...mine].filter(x => t.has(x)).sort(), href: brandPath(s.domain) });
  }
  items
    .sort((a, b) => b.overlap - a.overlap || Number(b.sameSector) - Number(a.sameSector) || a.name.localeCompare(b.name) || a.domain.localeCompare(b.domain))
    .splice(max);
  const enough = items.length >= SIMILAR_ENOUGH, pctMin = Math.round(min * 100);
  const line = !mine.size ? "No measured headline signal on this brand's latest capture yet, so there is nothing to compare."
    : enough ? `The ${items.length} tracked brands sharing the most measured headline signals with it (at least ${pctMin}% overlap and ${SIMILAR_MIN_SHARED} shared signals).`
    : items.length === 0 ? `No tracked brand shares at least ${pctMin}% (and ${SIMILAR_MIN_SHARED} or more) of its measured headline signals, so none is called similar.`
    : `Only ${items.length} tracked ${items.length === 1 ? "brand shares" : "brands share"} at least ${pctMin}% (and ${SIMILAR_MIN_SHARED} or more) of its measured headline signals; we show ${items.length === 1 ? "it" : "them"} rather than pad the list.`;
  return { items, enough, basis: mine.size, line };
}
