// V2 · a written text may refer back to an earlier story once ("in sale mode in No. 90 as well"). The writer's sheet carried that
// story as a continuity line; the sheet stored for the standards desk left the lines out, so the numbers item held the story for "90"
// (census:sale:2026-W49, 29 Nov). The desk now reads the sheet the writer had.
import { describe, expect, it } from "vitest";
import { checklist, type ReviewInput } from "./standards";
import { withBuildContinuity, type ReviewCtx } from "./review.server";
import { continuityLines, withContinuity, type PriorStory } from "../stories/voice-guide";

const now = Date.parse("2026-11-30T02:00:00Z");
const prior: PriorStory[] = [
  { id: "census:sale:2026-W47", number: 90, headline: "Thirty homepages are in sale mode", at: "2026-11-18T12:00:00Z", signal_keys: ["census:sale"], domains: ["brooklinen.com", "casper.com"], state: "published" },
  { id: "x", number: 91, headline: "Another story on another signal", at: "2026-11-19T12:00:00Z", signal_keys: ["motion:entry"], domains: ["vercel.com"], state: "published" },
  { id: "held", number: 92, headline: "A held story on the same signal", at: "2026-11-20T12:00:00Z", signal_keys: ["census:sale"], domains: [], state: "held" },
];
const story = { id: "census:sale:2026-W49", signal_keys: ["census:sale"], domains: ["brooklinen.com", "casper.com", "bose.com"] };
const base = { type: "roundup", kind: "Roundup", sector: null, brands: [], changes: [], copy: [], headline_call: null, dates: [], rebrand: false,
  numbers: [{ text: "34 of 470 tracked homepages whose headline or buttons we can read", basis: "measured" }], lines: [{ text: "Casper · “Shop sale” (button)", basis: "measured" }] };
const input = (sheet: unknown): ReviewInput => ({
  id: story.id, number: null, type: "roundup", basis: "measured", kicker: "Census", headline: "Black Friday fits on a button", deck: "Fishwife puts Black Friday on a button.",
  body: ["Sale copy appears on 34 of 470 homepages.", "Casper keeps the button to “Shop sale”. Both were in sale mode in No. 90 as well."], howWeKnow: "We counted sale copy.",
  numbers: [], picture: null, facts: [], sheet: sheet as never, domains: [], brands: [], news: null, quietEvent: null, sourceIds: [], written: true,
} as unknown as ReviewInput);
const numbers = (i: ReviewInput) => checklist(i).find(x => x.id === "numbers")!;
const ctx = (p?: ReviewCtx["prior"]) => ({ input: { now: new Date(now).toISOString() }, ctx: {}, ...(p ? { prior: p } : {}) }) as unknown as ReviewCtx;

describe("V2 · the standards desk reads the sheet the writer had", () => {
  it("held the story before: 90 was on no sheet", () => expect(numbers(input(base))).toMatchObject({ result: "fail", detail: "not on the facts sheet: 90" }));
  it("passes it with the continuity lines on the sheet", () => expect(numbers(input(withContinuity(base, continuityLines(story, prior, now, d => d)))).result).toBe("pass"));
  it("still fails a story number no earlier story on its signal or brands carries", () => {
    const i = input(withContinuity(base, continuityLines(story, prior, now, d => d)));
    expect(numbers({ ...i, body: [...i.body, "The same shift as No. 91."] })).toMatchObject({ result: "fail", detail: "not on the facts sheet: 91" });
    // A held story is not on the ledger either.
    expect(numbers({ ...i, body: [...i.body, "As in No. 92."] }).result).toBe("fail");
  });
  it("leaves a sheet without continuity lines exactly as it was", () => { expect(withContinuity(base, [])).toBe(base); });
});

describe("V2 · the build's context adds the lines to the stored sheet", () => {
  it("adds them from the build's reader of earlier stories, read once per context", async () => {
    let reads = 0;
    const r = ctx(async () => { reads++; return prior; });
    const a = await withBuildContinuity(base, story, r), b = await withBuildContinuity(base, { ...story, id: "other", signal_keys: ["motion:entry"], domains: [] }, r);
    expect((a as { continuity?: string[] }).continuity).toHaveLength(1);
    expect((a as { continuity?: string[] }).continuity![0]).toContain("No. 90");
    expect((b as { continuity?: string[] }).continuity![0]).toContain("No. 91");
    expect(reads).toBe(1);
    expect(numbers(input(a)).result).toBe("pass");
  });
  it("without a reader, or when the read fails, the sheet is unchanged (the numbers item then holds, as before)", async () => {
    expect(await withBuildContinuity(base, story, ctx())).toBe(base);
    expect(await withBuildContinuity(base, story, ctx(async () => { throw new Error("down"); }))).toBe(base);
  });
});
