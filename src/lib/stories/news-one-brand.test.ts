// 19 Dec 2026 · the story build's candidates step took 16 s (of a build that has 21 s) on the morning after a full crawl: the
// quiet-changes check asked `newsMatches` (every tracked brand) for each item read in four weeks, once per change it checked, to
// learn whether ONE brand was named. `newsNames` asks about that brand only. These tests hold the answers equal to the old code.
import { describe, expect, it } from "vitest";
import { nameUses, newsMatcher, newsMatches, newsNames, titleWithoutHosts, type NewsMatcher, type WireIn } from "./candidates";
import { mentionCheck, QUIET_WINDOW_DAYS } from "./quiet";
import { isOutletItem } from "../wire-sources";

const rnd = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const SITES = [
  { domain: "stripe.com", name: "Stripe" }, { domain: "mother.ly", name: "Mother" }, { domain: "notion.so", name: "Notion" }, { domain: "linear.app", name: "Linear" },
  { domain: "figma.com", name: "Figma" }, { domain: "apple.com", name: "Apple" }, { domain: "arc.net", name: "Arc" }, { domain: "the-browser-company.com", name: "The Browser Company" },
  { domain: "notion.so", name: "Notion Labs" }, // the same address listed twice, under another name
  { domain: "é-clair.fr", name: "Éclair" }, { domain: "a.co", name: null }, { domain: "webflow.com", name: "Webflow" },
  ...Array.from({ length: 40 }, (_, k) => ({ domain: `brand${k}.com`, name: `Brand${k}` })),
];
const WORDS = ["Stripe", "stripe.com", "Mother", "Mother Design", "Notion", "Notion Labs", "Linear", "linear", "Figma", "Figma designs", "Apple", "apple.com", "Arc", "Éclair", "Webflow", "webflow.sysdig.com", "@notion", "https://stripe.com/blog", "Brand7", "Brand12 Studio", "New", "Brand", "Identity", "for", "the", "a", "Redesign", "redesigns", "its", "logo", "homepage", "and", "With", "Rebrand", "launches", "—", "of", ":", "Typeface", "In", "By"];
const text = (r: () => number, n: number) => Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]!).join(" ");
const m: NewsMatcher = newsMatcher(SITES, ["hero_media:video", "theme:dark"]);
const DOMAINS = [...new Set(SITES.map(s => s.domain)), "not-tracked.com"];

/** `nameUses` as it stood until 19 Dec 2026, verbatim. */
function oldNameUses(re: RegExp, t: string): { longer: string | null }[] {
  const CAP_WORD = /^\s+(\p{Lu}[\p{L}\p{N}&'’-]*)/u, CAP_BEFORE = /[\p{L}\p{N},;)'’]\s+(\p{Lu}[\p{L}\p{N}&'’-]*)\s+$/u;
  const out: { longer: string | null }[] = [];
  for (const x of t.matchAll(new RegExp(re.source, "giu"))) {
    const i = x.index ?? 0, end = i + x[0].length, next = CAP_WORD.exec(t.slice(end)), prev = CAP_BEFORE.exec(t.slice(0, i));
    out.push({ longer: next ? `${x[0]} ${next[1]}` : prev ? `${prev[1]} ${x[0]}` : null });
  }
  return out;
}

describe("whether an item names one brand", () => {
  it("answers as the all-brands matcher does, for every brand, on 600 generated items (plain, title case, with and without an excerpt)", () => {
    const r = rnd(20261219); let named = 0, asked = 0;
    for (let k = 0; k < 600; k++) {
      const title = text(r, 3 + Math.floor(r() * 9)), excerpt = r() < 0.5 ? null : text(r, 5 + Math.floor(r() * 20));
      const all = newsMatches(m, title, excerpt).domains;
      for (const d of DOMAINS) { const one = newsNames(m, d, title, excerpt); expect(one, `${d} in “${title}” / “${excerpt}”`).toBe(all.includes(d)); asked++; if (one) named++; }
    }
    expect(named).toBeGreaterThan(300); expect(asked - named).toBeGreaterThan(3000); // both answers are exercised
  });
  it("a brand that is not tracked is never named; an address listed twice is named when either listing is", () => {
    expect(newsNames(m, "not-tracked.com", "Stripe redesigns its logo")).toBe(false);
    expect(newsMatches(m, "Notion Labs unveils a new identity").domains).toContain("notion.so");
    expect(newsNames(m, "notion.so", "Notion Labs unveils a new identity")).toBe(true);
    expect(newsNames(m, "mother.ly", "Mother Design rebrands a bank")).toBe(newsMatches(m, "Mother Design rebrands a bank").domains.includes("mother.ly"));
  });
  it("name uses read the same as before, call after call on the same pattern (it is run from the start each time)", () => {
    const r = rnd(7);
    for (const b of m.brands) for (const re of b.names) for (let k = 0; k < 12; k++) {
      const t = titleWithoutHosts(text(r, 4 + Math.floor(r() * 12)));
      expect(nameUses(re, t)).toEqual(oldNameUses(re, t));
      expect(re.lastIndex).toBe(0);
    }
    // a pattern that is not global is compiled as before
    expect(nameUses(/(?<![\p{L}\p{N}])Stripe(?![\p{L}\p{N}])/iu, "Stripe and Stripe Atlas")).toEqual(oldNameUses(/(?<![\p{L}\p{N}])Stripe(?![\p{L}\p{N}])/iu, "Stripe and Stripe Atlas"));
  });
});

describe("the quiet-changes mention check", () => {
  const r = rnd(42), now = "2026-12-19T15:00:00.000Z", day = 864e5;
  const wire: WireIn[] = Array.from({ length: 900 }, (_, k) => ({ id: k + 1, title: text(r, 3 + Math.floor(r() * 9)), url: `https://example.com/${k}`, source: ["It's Nice That", "Brand New", "Bluesky", "Hacker News"][k % 4]!, source_kind: (["rss", "rss", "bluesky", "hn"] as const)[k % 4]!,
    published_at: new Date(Date.parse(now) - Math.floor(r() * 40 * day)).toISOString(), excerpt: r() < 0.5 ? null : text(r, 5 + Math.floor(r() * 20)) }) as unknown as WireIn);
  /** `mentionCheck` as it stood until 19 Dec 2026, verbatim. */
  const old = (mm: NewsMatcher, w: readonly WireIn[], domain: string, at: string) => {
    const t = Date.parse(at), from = new Date(t - QUIET_WINDOW_DAYS * day).toISOString(), to = new Date(Math.min(Date.parse(now), t + QUIET_WINDOW_DAYS * day)).toISOString();
    const inside = w.filter(x => x.published_at >= from && x.published_at <= to);
    const mention = inside.filter(x => newsMatches(mm, x.title, x.excerpt).domains.includes(domain)).sort((a, b) => a.published_at.localeCompare(b.published_at))[0] ?? null;
    const outletNames = [...new Set(inside.filter(isOutletItem).map(x => x.source))].sort((a, b) => a.localeCompare(b));
    return { outlets: outletNames.length, outletNames, from, to, mention };
  };
  it("gives the same outlets, window and first mention as before, for every brand and several dates", () => {
    let found = 0;
    for (const d of DOMAINS) for (const back of [0, 3, 11, 25]) {
      const at = new Date(Date.parse(now) - back * day).toISOString(), a = mentionCheck(m, wire, d, at, now);
      expect(a).toEqual(old(m, wire, d, at));
      if (a.mention) found++;
    }
    expect(found).toBeGreaterThan(20);
  });
  it("tests the one brand asked about and no other (it asked every brand for every item: 747 times the work)", () => {
    let others = 0;
    const counted: NewsMatcher = { ...m, brands: m.brands.map(b => b.domain === "stripe.com" ? b : { ...b, domainRe: { test: () => { others++; return false; } } as unknown as RegExp }) };
    const a = mentionCheck(counted, wire, "stripe.com", now, now);
    expect(others).toBe(0);
    expect(a).toEqual(old(m, wire, "stripe.com", now));
  });
});
