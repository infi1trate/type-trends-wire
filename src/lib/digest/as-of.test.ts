// A written issue keeps its week: as-of run and panel across a panel step between two weeks, the restated line, frozen sheets and owed().
import { describe, expect, it } from "vitest";
import { panelAt, restatedFor, runAsOf, withFrozen, FROZEN_V, type Frozen } from "./as-of";
import { editionParts, numbersLine, type EditionRows, type EditionStory } from "./edition";
import { digestHash, digestSheet, issueOf } from "./writer";
import { owed, writeDigests, type DigestIO, type DigestMeta } from "./writer.server";
import { weekRange } from "./week";

// Memory fixture: 300 brands joined before W47; 266 joined at the step, Sat 28 Nov 9:18 pm ET, inside W48.
const STEP = { at: "2026-11-29T02:18:02Z", brands_before: 300, brands_after: 566 };
const sites = [...Array.from({ length: 300 }, () => ({ active: true, panel_since: "2026-11-01T00:00:00Z" })), ...Array.from({ length: 266 }, () => ({ active: true, panel_since: STEP.at }))];
const runs = [{ id: 13, at: "2026-11-15T15:33:42Z" }, { id: 15, at: "2026-11-16T00:39:32Z" }, { id: 16, at: "2026-11-22T09:30:41Z" }, { id: 17, at: "2026-11-29T09:30:28Z" }];
const W47 = weekRange("2026-W47")!, W48 = weekRange("2026-W48")!;

describe("as of the week's end", () => {
  it("each week reads the run current at its end", () => {
    expect(runAsOf(runs, weekRange("2026-W46")!.endIso)?.id).toBe(13); // weeks end at UTC midnight: run 15 (16 Nov 00:39) is after W46
    expect(runAsOf(runs, W47.endIso)?.id).toBe(16);
    expect(runAsOf(runs, W48.endIso)?.id).toBe(17);
    expect(runAsOf(runs, "2026-11-01T00:00:00Z")).toBeNull();
  });
  it("the panel at the week's end: 300 for W47, 566 for W48", () => {
    expect(panelAt(sites, W47.endIso)).toBe(300);
    expect(panelAt(sites, W48.endIso)).toBe(566);
    expect(panelAt([{ active: false, panel_since: "2026-11-01T00:00:00Z" }, { active: true, panel_since: null }], W48.endIso)).toBe(0);
  });
  it("the restated line only on the week that contains the step", () => {
    expect(restatedFor(STEP, W47.startIso, W47.endIso)).toBeNull();
    expect(restatedFor(STEP, W48.startIso, W48.endIso)).toContain("566 homepages, up from 300");
    const parts = numbersLine({ brands: 566, confirmed: 68, unconfirmed: 111, ledger: null, restated: restatedFor(STEP, W48.startIso, W48.endIso) });
    expect(parts.map(p => p.text)).toContain(restatedFor(STEP, W48.startIso, W48.endIso));
    expect(numbersLine({ brands: 300, confirmed: 1, unconfirmed: 0, ledger: null }).some(p => p.text.startsWith("Restated"))).toBe(false);
  });
});

const story: EditionStory = { id: "move:1", number: 1, type: "move", basis: "measured", score: 50, happened_at: "2026-11-18T10:00:00+00:00", kicker: "Move · Coinbase", headline: "Coinbase drops the video",
  deck: "Hero, video to still.", body: ["Coinbase replaced its hero video with a still."], domains: ["coinbase.com"], sector: "fintech", signal_keys: ["ai_positioning:ai_core"], facts: [] };
const asOfSeries = { "ai_positioning:ai_core": [{ q: "2025Q1", s: 0.197, n: 120 }, { q: "2026Q1", s: 0.259, n: 200 }, { q: "2026Q4", s: 0.294, n: 280 }] };
const todaySeries = { "ai_positioning:ai_core": [{ q: "2025Q1", s: 0.19, n: 300 }, { q: "2026Q1", s: 0.25, n: 400 }, { q: "2026Q4", s: 0.297, n: 520 }] };
const rows = (o: Partial<EditionRows> = {}): EditionRows => ({ week: "2026-W47", stories: [story], retired: [], pictures: {}, series: asOfSeries, numbers: { brands: 300, confirmed: 3, unconfirmed: 1, ledger: null }, texts: [], study: null, ...o });

describe("a frozen issue", () => {
  const asOf = issueOf(rows())!;
  const frozen: Frozen = { v: FROZEN_V, hash: digestHash(asOf.sheet), sheet: asOf.sheet, series: asOfSeries, numbers: { brands: 300, confirmed: 3, unconfirmed: 1, ledger: null } };
  it("reads its stored chart, numbers and fingerprint, not today's", () => {
    const today = rows({ series: todaySeries, numbers: { brands: 566, confirmed: 9, unconfirmed: 4, ledger: null } });
    expect(issueOf(today)!.edition.hash).not.toBe(frozen.hash);
    const r = issueOf(withFrozen(today, frozen))!;
    expect(r.edition.hash).toBe(frozen.hash);
    expect(r.sheet).toEqual(frozen.sheet);
    expect(r.edition.numbers.map(p => p.text)).toContain("300 brands tracked");
    expect(r.edition.chart?.last.s).toBe(0.294);
  });
  it("is never owed again; an unfrozen checked text whose as-of sheet moved is owed", () => {
    const now = Date.parse("2026-11-30T18:00:00Z");
    const m = (o: Partial<DigestMeta>): DigestMeta => ({ week: "2026-W47", facts_hash: "0a8a41491a5a47", passed: true, created_at: "2026-11-30T17:18:12Z", attempts: 1, failures: [], log: [], ...o });
    expect(owed({ week: "2026-W47", hash: "1902f9ec6ed51b" }, [m({})], now)).toBe(true);
    expect(owed({ week: "2026-W47", hash: "1902f9ec6ed51b" }, [m({ frozen: true })], now)).toBe(false);
  });
  it("an unchecked fallback freezes nothing", async () => {
    const frozenCalls: unknown[] = [], now = Date.parse("2026-11-30T18:00:00Z");
    const io: DigestIO = { metas: async () => [], runs: () => true, call: async () => ({ raw: "{}", cost: 0 }), insert: async () => true, freeze: async (_r, f) => { frozenCalls.push(f); return true; } };
    const sheet = digestSheet(editionParts(rows())!);
    await writeDigests([{ week: "2026-W47", sheet, hash: digestHash(sheet), subject: ["Coinbase"], fallback: { headline: "H", deck: "D", argument: ["A"], changes: ["C"], chart_caption: "", use: "" }, freeze: { series: asOfSeries, numbers: frozen.numbers } }], io, { names: [] }, { deadline: now + 120_000, now: () => now });
    expect(frozenCalls).toHaveLength(0);
  });
});
