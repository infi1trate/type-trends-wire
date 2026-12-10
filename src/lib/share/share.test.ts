import { describe, expect, it } from "vitest";
import { shareScene, parseSharePath, sharePath, SHARE_SIZE, TITLE_LADDER, balanced, fitTitle, CARD_PAD } from "./scene";
import { withShare, shareImageFor, frontShareImage, CARD_VERSION } from "./meta";
import { issueOgScene, editionOgScene } from "../digest/og";
import { auditOgScene } from "../agency/og";
import { textWidth, type Prim } from "../chart/card";

// The longest published headline, the longest stored headline of any status and the longest tracked brand name (16 Nov 2026).
const LONGEST_HEADLINE = "apple.com changed its palette to Off-white and light grey, Muted dark indigo, Vivid purple";
const LONGEST_ANY = "Work from anywhere | Sr. Software Quality Analyst USD 23–31 USD/hr contract with Shrine Development Reviewing specs and Figma flows for gaps and testability";
const LONGEST_BRAND = "daylightcomputer.com";
const LONG_DECK = "theverge.com shifted its imagery (AI estimate): Abstract shapes, Lifestyle photography, Product UI shots → People photography, Product photography, Product UI shots. Confirmed 14 Nov.";

type T = Extract<Prim, { k: "text" }>;
const texts = (prims: Prim[]) => prims.filter((p): p is T => p.k === "text");
function inside(scene: { w: number; h: number; prims: Prim[] }) {
  for (const t of texts(scene.prims)) {
    const f = { face: t.face ?? "mono", weight: t.weight }, wd = textWidth(t.text, t.size, f), left = t.anchor === "end" ? t.x - wd : t.x;
    expect(left, t.text).toBeGreaterThanOrEqual(0); expect(left + wd, t.text).toBeLessThanOrEqual(scene.w - 47);
    expect(t.y, t.text).toBeLessThanOrEqual(scene.h);
  }
}
/** Every drawn line is made of whole words of the source (a trailing "…" marks where it stopped). */
function wholeWords(lines: string[], source: string) {
  // fit() drops trailing punctuation before its "…", so the word before a cut is compared without its comma.
  const bare = (w: string) => w.replace(/[,;:·–—-]+$/, "");
  const words = new Set(source.toUpperCase().split(/\s+/).flatMap(w => [w, bare(w)])), lower = new Set(source.split(/\s+/).flatMap(w => [w, bare(w)]));
  for (const l of lines) for (const w of l.replace(/…$/, "").split(/\s+/).filter(Boolean)) expect(words.has(w) || lower.has(w), `"${w}" in "${l}"`).toBe(true);
}

describe("share cards", () => {
  for (const [name, title] of [["longest headline", LONGEST_HEADLINE], ["longest stored title", LONGEST_ANY], ["longest brand", LONGEST_BRAND]] as const)
    it(`${name}: nothing overflows and nothing is cut mid-word`, () => {
      const s = shareScene({ kicker: "Move · Layout · Consumer tech · 16 Nov 2026", title, deck: LONG_DECK, figure: { value: "26%", label: "of tracked homepages show it, all sectors, latest forecast" }, path: `/brands/${LONGEST_BRAND}` });
      expect({ w: s.w, h: s.h }).toEqual(SHARE_SIZE);
      inside(s);
      const t = texts(s.prims);
      wholeWords(t.filter(x => x.face === "display" && x.weight === 900 && x.text !== "26%").map(x => x.text), title);
      wholeWords(t.filter(x => x.size === 28 && x.face === "text" && !x.text.includes("tracked")).map(x => x.text.replace(/ to /g, " ")), LONG_DECK.replace(/ → /g, " "));
    });
  // The owner's note on the first Weekly Slug (9 Dec 2026): the card was mostly empty pink with the headline at 44. The title is the picture now.
  const titles = (prims: Prim[]) => texts(prims).filter(x => x.face === "display" && x.weight === 900);
  const HEADLINES = ["The proof wall holds its ground", "Arc and Krea put type in the picture", "Groq trades its greys for reds", "Agents get headline billing", "Black Friday fits on a button", "Sale mode fits on a button"];
  it("a published headline is drawn at 128 px, on two balanced lines, with its deck kept", () => {
    for (const title of HEADLINES) {
      const s = shareScene({ kicker: "Roundup · 2 Dec 2026", title, deck: "Type-only visuals are getting less common in consumer apps and AI.", path: "/stories/x" }), t = titles(s.prims);
      expect(t.every(x => x.size === 128), title).toBe(true);
      expect(t.length, title).toBeLessThanOrEqual(2);
      expect(t.map(x => x.text).join(" "), title).toBe(title.toUpperCase());
      if (t.length === 2) { const [a, b] = t.map(x => textWidth(x.text, 128, { face: "display", weight: 900 })); expect(Math.min(a!, b!) / Math.max(a!, b!), title).toBeGreaterThan(0.6); }
      expect(texts(s.prims).some(x => x.face === "text"), title).toBe(true);
      inside(s);
    }
  });
  it("the title takes the largest size that fits and nothing it draws meets the deck, the figure or the foot", () => {
    const cases: Parameters<typeof shareScene>[0][] = [
      { kicker: "K", title: "Groq", deck: "Latest: Groq trades its greys for reds", figure: { value: "7", label: "confirmed moves on record for Groq" }, path: "/brands/groq.com" },
      { kicker: "K", title: LONGEST_HEADLINE, deck: LONG_DECK, path: "/x" },
      { kicker: "K", title: LONGEST_ANY, deck: LONG_DECK, path: "/x" },
      { kicker: "K", title: LONGEST_ANY, deck: LONG_DECK, figure: { value: "26%", label: "of tracked homepages show it" }, path: "/x" },
      { kicker: "K", title: "The live newsroom for how brands look and sound on the web", deck: null, path: "" },
    ];
    for (const c of cases) {
      const s = shareScene(c), t = titles(s.prims).filter(x => x.text !== c.figure?.value), size = t[0]!.size, rung = TITLE_LADDER.find(r => r.size === size)!;
      expect(t.every(x => x.size === size)).toBe(true);
      expect(t.length).toBeLessThanOrEqual(rung.max);
      const rects = s.prims.filter((p): p is Extract<Prim, { k: "rect" }> => p.k === "rect"), foot = Math.max(...rects.filter(r => r.h === 3).map(r => r.y));
      const lastBase = Math.max(...t.map(x => x.y)) + size * 0.986, deckTop = Math.min(foot, ...texts(s.prims).filter(x => x.face === "text" && x.x === CARD_PAD).map(x => x.y)), card = rects.find(r => r.h > 100 && r.h < 200);
      expect(lastBase, c.title).toBeLessThanOrEqual((card ? card.y : deckTop) - 8);
      for (const x of texts(s.prims).filter(x => x.face === "text")) expect(x.y + 36, x.text).toBeLessThanOrEqual(foot);
      inside(s);
    }
  });
  it("a larger title is tried first, and two lines are balanced without changing a word", () => {
    expect(fitTitle("Proof wall", 1088, () => 300, 2)).toMatchObject({ size: 128, lines: ["PROOF WALL"], deck: 2 });
    expect(fitTitle("Proof wall", 1088, () => 60, 2).size).toBe(44);
    expect(fitTitle("The proof wall holds its ground", 1088, d => (d === 2 ? 100 : 230), 2)).toMatchObject({ size: 128, deck: 1 });
    expect(balanced(["THE PROOF WALL HOLDS ITS", "GROUND"], 128, 2000)).toEqual(["THE PROOF WALL", "HOLDS ITS GROUND"]);
    expect(balanced(["ONE"], 128, 1088)).toEqual(["ONE"]);
    expect(balanced(["A LINE THAT WAS", "CUT AT A WORD…"], 128, 1088)).toEqual(["A LINE THAT WAS", "CUT AT A WORD…"]);
  });
  it("a Digest issue without a chart draws its headline large over its own deck; with a chart it keeps the chart card", () => {
    const base = { name: "The Digest", number: 4, dates: { label: "30 November – 6 December" }, text: { headline: "Sale mode fits on a button", deck: "Fishwife puts Black Friday on a button; Bose gives it the headline." }, cover: { id: "census:sale:2026-W49", number: 119, subject: "Sale mode" } };
    const plain = editionOgScene({ ...base, chart: null } as never);
    expect(titles(plain.prims).every(x => x.size === 128)).toBe(true);
    expect(titles(plain.prims).map(x => x.text).join(" ")).toBe("SALE MODE FITS ON A BUTTON");
    expect(texts(plain.prims).some(x => x.face === "text" && x.text.startsWith("Fishwife puts"))).toBe(true);
    inside(plain);
    const series = [{ q: "2026Q1", s: 0.1 }, { q: "2026Q2", s: 0.12 }, { q: "2026Q3", s: 0.14 }];
    const charted = editionOgScene({ ...base, chart: { storyId: base.cover.id, name: "Sale mode", series } } as never);
    // Since 10 Dec the chart version shares the frame: the headline at 96 or more, then the chart on its card, nothing past the foot.
    expect(titles(charted.prims).every(x => x.size >= 96)).toBe(true);
    expect(titles(charted.prims).map(x => x.text).join(" ")).toBe("SALE MODE FITS ON A BUTTON");
    const chartCard = charted.prims.filter((p): p is Extract<Prim, { k: "rect" }> => p.k === "rect").find(r => r.h >= 150 && r.h < 300 && r.w > 1000);
    expect(chartCard).toBeTruthy();
    expect(Math.max(...titles(charted.prims).map(x => x.y + x.size * 0.986))).toBeLessThan(chartCard!.y - 40);
    inside(charted);
    // A chart that belongs to another story is not the cover's picture: the headline is.
    expect(titles(editionOgScene({ ...base, chart: { storyId: "other", name: "x", series } } as never).prims).every(x => x.size === 128)).toBe(true);
  });
  it("card addresses carry the drawing's version, and the front page's carries the day", () => {
    expect(shareImageFor("story", "move:1")).toBe(`/share/story/move%3A1.png?v=${CARD_VERSION}`);
    expect(frontShareImage(new Date("2026-12-09T14:00:00Z"))).toBe(`/share/front/2026-12-09.png?v=${CARD_VERSION}`);
    expect(parseSharePath("front/2026-12-09.png")).toEqual({ kind: "front", id: "2026-12-09", format: "png" });
  });
  it("the existing Digest and audit drawers hold the longest title and brand", () => {
    inside(auditOgScene([LONGEST_BRAND, "businessinsider.com", "teenage.engineering", "a.co", "b.co", "c.co"], "2026-11-16"));
    const issue = { cover: { headline: LONGEST_HEADLINE, lead: null, card: null }, name: "The Digest", number: 1, dates: { label: "9–15 Nov 2026" }, dataThrough: "15 Nov 2026" };
    const scene = issueOgScene(issue as never);
    inside(scene);
    wholeWords(texts(scene.prims).filter(x => x.size === 44).map(x => x.text), LONGEST_HEADLINE);
  });
  it("parses share paths and refuses unknown kinds", () => {
    expect(parseSharePath("brand/neon.com.png")).toEqual({ kind: "brand", id: "neon.com", format: "png" });
    expect(parseSharePath("pattern/imagery%3Acollage.svg")).toEqual({ kind: "pattern", id: "imagery:collage", format: "svg" });
    expect(parseSharePath("nope/x.png")).toBeNull(); expect(parseSharePath("brand/x.gif")).toBeNull();
    expect(sharePath("story", "move:1")).toBe("/share/story/move%3A1.png");
  });
  it("head tags carry one absolute 1200×630 image on og and twitter", () => {
    const m = withShare("/share/brand/neon.com.png", [{ title: "t" }, { name: "twitter:card", content: "summary" }]);
    expect(m.filter(x => x.name === "twitter:card")).toEqual([{ name: "twitter:card", content: "summary_large_image" }]);
    const og = m.find(x => x.property === "og:image")!.content!, tw = m.find(x => x.name === "twitter:image")!.content!;
    expect(og).toBe(tw); expect(og).toMatch(/^https:\/\/slug\.global\/share\/brand\/neon\.com\.png$/);
  });
});
