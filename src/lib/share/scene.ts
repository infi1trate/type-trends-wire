// One 1200×630 share card for the page types that had none (front page, story, brand, pattern, collection, Morning Line, sector report),
// drawn with the chart-card primitives in vibes. The title is the picture: Big Shoulders 900 straight on the pink page at the largest
// of 128, 96 or 44 px that fits, under a one-line kicker and over the deck, the address and the drawn mark. A page with a figure shows
// it on the yellow card. Titles wrap at words (two lines are balanced) and end in "…" at a word.
// (Before 9 Dec 2026 the title sat at 44 on an ink plate and most of the card was empty pink: the owner's note on the first Weekly Slug.)
import { fit, wrap, txt, vibesCard, VIBES, D7, D9, T4, CARD_HOST, textWidth, type Prim } from "../chart/card";

export const SHARE_SIZE = { w: 1200, h: 630 } as const;
export const SHARE_KINDS = ["front", "story", "brand", "pattern", "collection", "morning", "sector"] as const;
export type ShareKind = (typeof SHARE_KINDS)[number];
export type ShareCard = { kicker: string; title: string; deck?: string | null; figure?: { value: string; label: string } | null; path: string };
export const CARD_PAD = 56;
const PAD = CARD_PAD, DECK_STEP = 36, FIGURE_H = 136;
/** Title sizes, largest first: line step, most lines, and where the capitals sit in the line box (top of caps and baseline, as a share of the size). */
export const TITLE_LADDER = [{ size: 128, step: 112, max: 3 }, { size: 96, step: 83, max: 4 }, { size: 44, step: 50, max: 6 }] as const;
const CAP_TOP = 0.195, BASE = 0.986;
/** The furniture every card shares: pink page, kicker and rule at the top, rule, address and mark at the foot. Returns the free band. */
export function cardFrame(w: number, h: number, kicker: string, address: string): { prims: Prim[]; top: number; foot: number; inner: number } {
  const inner = w - PAD * 2, rule = PAD + 44, foot = h - PAD - 56;
  const prims: Prim[] = [{ k: "rect", x: 0, y: 0, w, h, fill: VIBES.bg },
    txt(PAD, PAD, fit(kicker.toUpperCase(), 28, inner, D7), 28, D7, VIBES.ink), { k: "rect", x: PAD, y: rule, w: inner, h: 3, fill: VIBES.ink },
    { k: "rect", x: PAD, y: foot, w: inner, h: 3, fill: VIBES.ink }, txt(PAD, foot + 20, fit(address, 28, inner - 180, D7), 28, D7, VIBES.ink),
    { k: "mark", x: w - PAD, y: foot + 12, h: 44, anchor: "end" }];
  return { prims, top: rule + 3 + 22, foot, inner };
}
/** Two lines of about the same length, so a headline never ends on one stranded word. Other line counts are left as wrapped. */
export function balanced(lines: string[], size: number, width: number): string[] {
  if (lines.length !== 2 || lines[1]!.endsWith("…")) return lines;
  const words = lines.join(" ").split(" "); let best = lines, gap = Math.abs(textWidth(lines[0]!, size, D9) - textWidth(lines[1]!, size, D9));
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" "), b = words.slice(i).join(" "), wa = textWidth(a, size, D9), wb = textWidth(b, size, D9);
    if (wa <= width && wb <= width && Math.abs(wa - wb) < gap) { best = [a, b]; gap = Math.abs(wa - wb); }
  }
  return best;
}
/** The height a title's capitals take: first cap top to last baseline. */
const titleHeight = (n: number, size: number, step: number) => (n - 1) * step + Math.round((BASE - CAP_TOP) * size);
/**
 * The title as large as the band allows. `room(deckLines)` is the height left for it with that many deck lines kept; a larger title is
 * worth one deck line. Past the smallest size it is cut at a word.
 */
export function fitTitle(title: string, inner: number, room: (deckLines: number) => number, deckWanted: number): { lines: string[]; size: 128 | 96 | 44; step: number; deck: number } {
  const text = title.toUpperCase(), decks = deckWanted > 1 ? [deckWanted, 1] : [deckWanted];
  for (const { size, step, max } of TITLE_LADDER) {
    const lines = wrap(text, size, inner, max + 1, D9);
    // A size at which a word would be cut (one word wider than the card) is not a fit.
    if (lines.length > max || lines.join(" ") !== text.split(/\s+/).filter(Boolean).join(" ")) continue;
    // At 96 a title that needs every line may take the deck's place: four lines of headline say more than one cut line of deck.
    for (const deck of size === 96 && deckWanted > 0 ? [...decks, 0] : decks) if (titleHeight(lines.length, size, step) <= room(deck)) return { lines: balanced(lines, size, inner), size, step, deck };
  }
  const { size, step } = TITLE_LADDER[2], deck = Math.min(deckWanted, 1), n = Math.max(1, Math.floor((room(deck) - Math.round((BASE - CAP_TOP) * size)) / step) + 1);
  return { lines: wrap(text, size, inner, n, D9), size, step, deck };
}
/** Draws a fitted title with its capitals starting at `top`; returns the y of its last baseline. */
export function drawTitle(prims: Prim[], t: { lines: string[]; size: 128 | 96 | 44; step: number }, top: number): number {
  const y0 = top - Math.round(CAP_TOP * t.size);
  t.lines.forEach((line, n) => prims.push(txt(PAD, y0 + n * t.step, line, t.size, D9, VIBES.ink)));
  return top + titleHeight(t.lines.length, t.size, t.step);
}
/** The deck, sitting on the foot rule: a short title leaves its air between the title and the deck, never under the deck. */
export function drawDeck(prims: Prim[], deck: string | null | undefined, lines: number, inner: number, foot: number) {
  if (!deck || lines < 1) return;
  // Newsreader has no arrow; the atlas would draw "?" for it.
  const ls = wrap(deck.replace(/\s*→\s*/g, " to "), 28, inner, lines, T4);
  ls.forEach((l, n) => prims.push(txt(PAD, foot - 22 - (ls.length - n) * DECK_STEP, l, 28, T4, VIBES.ink)));
}
const deckBlock = (lines: number) => (lines > 0 ? 22 + lines * DECK_STEP + 24 : 20);

export function shareScene(c: ShareCard): { w: number; h: number; prims: Prim[] } {
  const { w, h } = SHARE_SIZE, { prims, top, foot, inner } = cardFrame(w, h, c.kicker, `${CARD_HOST}${c.path}`);
  const figure = c.figure ? FIGURE_H + 28 + 8 : 0;
  const t = fitTitle(c.title, inner, deck => foot - top - deckBlock(deck) - figure, c.deck ? 2 : 0);
  const end = drawTitle(prims, t, top);
  if (c.figure) {
    const y = end + 28, value = fit(c.figure.value, 96, 420, D9), vw = textWidth(value, 96, D9);
    prims.push(...vibesCard(PAD, y, inner - 6, FIGURE_H));
    prims.push(txt(PAD + 24, y + Math.round((FIGURE_H - 96) / 2) - 8, value, 96, D9, VIBES.ink));
    const ls = wrap(c.figure.label, 28, inner - vw - 96, 3, T4), ly = y + Math.round((FIGURE_H - ls.length * DECK_STEP) / 2) - 4;
    ls.forEach((l, n) => prims.push(txt(PAD + 48 + vw, ly + n * DECK_STEP, l, 28, T4, VIBES.ink)));
  }
  drawDeck(prims, c.deck, t.deck, inner, foot);
  return { w, h, prims };
}
/** /share/<kind>/<id>.png → [kind, id] (id decoded; the front page's id is "today"). */
export function parseSharePath(splat: string): { kind: ShareKind; id: string; format: "png" | "svg" } | null {
  const m = /^([a-z]+)\/(.+)\.(png|svg)$/.exec(splat);
  if (!m || !(SHARE_KINDS as readonly string[]).includes(m[1]!)) return null;
  let id: string;
  try { id = decodeURIComponent(m[2]!); } catch { return null; }
  if (!id || id.length > 200) return null;
  return { kind: m[1] as ShareKind, id, format: m[3] as "png" | "svg" };
}
export const sharePath = (kind: ShareKind, id: string) => `/share/${kind}/${encodeURIComponent(id)}.png`;
