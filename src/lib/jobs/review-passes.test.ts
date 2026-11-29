// The scheduled review-passes route answers first; the review pass, then the writer pass when review was quiet, run after the answer.
import { describe, expect, it } from "vitest";
import { QUIET_QUICK_MS, REVIEW_AFTER_ANSWER_MS, afterAnswer, quietReview, reviewThenWriter, type ReviewOut } from "./review-passes.server";
import { HOST_AFTER_ANSWER_MS } from "./wire-followups";
import { REVIEW_PASS_MS } from "../newsroom/review-pass";
import * as wp from "../stories/writer-pass";

const quiet: ReviewOut = { ran: false, why: "nothing waiting", items: [], ms: 80 };
const setup = (review: ReviewOut, reviewTakesMs = 300) => {
  let t = 5000;
  const seen = { review: [] as (number | undefined)[], writer: [] as number[], handed: [] as Promise<unknown>[] };
  const deps = { review: async (limitMs?: number) => { seen.review.push(limitMs); t += reviewTakesMs; return review; }, writer: async (t0: number) => { seen.writer.push(t0); return null; }, now: () => t };
  return { seen, deps, waitUntil: (p: Promise<unknown>) => { seen.handed.push(p); } };
};
describe("review passes run after the answer", () => {
  it("with waitUntil the route answers before any work and hands everything to the host", async () => {
    const s = setup(quiet), r = await reviewThenWriter(s.deps, { waitUntil: s.waitUntil });
    expect(r).toEqual({ review: null, writer: "handed" }); expect(s.seen.handed).toHaveLength(1);
    expect(await s.seen.handed[0]).toBe("reviewed, then the writer pass");
    expect(s.seen.review).toEqual([REVIEW_AFTER_ANSWER_MS]); expect(s.seen.writer).toEqual([5000]);   // the writer's window starts at the hand-over
  });
  it("the review pass is told a limit inside the host's window, shorter than its own default", () => {
    expect(REVIEW_AFTER_ANSWER_MS).toBeLessThan(HOST_AFTER_ANSWER_MS); expect(REVIEW_AFTER_ANSWER_MS).toBeLessThan(REVIEW_PASS_MS);
    expect(REVIEW_AFTER_ANSWER_MS).toBeGreaterThanOrEqual(20_000);
  });
  it("a review pass with stories, drafts or a busy clock keeps the window: no writer pass", async () => {
    for (const busy of [{ ...quiet, items: [{}] }, { ...quiet, drafts: { n: 1 } }, { ...quiet, why: "another review pass is running" }, { ...quiet, why: "not now: wire-followups starts within 40 s" }]) {
      const s = setup(busy as ReviewOut);
      expect(await afterAnswer(s.deps)).toBe("reviewed"); expect(s.seen.writer).toEqual([]);
    }
    expect(quietReview({ why: "held", items: [] })).toBe(true);
  });
  it("a quiet review pass that was slow leaves no room: no writer pass", async () => {
    const s = setup(quiet, QUIET_QUICK_MS + 1);
    expect(await afterAnswer(s.deps)).toBe("reviewed"); expect(s.seen.writer).toEqual([]);
  });
  it("work that throws ends quietly", async () => {
    const s = setup(quiet); s.deps.review = async () => { throw new Error("boom"); };
    expect(await afterAnswer(s.deps)).toBe("failed");
  });
  it("without waitUntil review runs before the answer with its own default, and the writer pass does not run", async () => {
    const s = setup(quiet), r = await reviewThenWriter(s.deps, {});
    expect(r.writer).toBe("not run: no waitUntil"); expect(r.review).toEqual(quiet); expect(s.seen.review).toEqual([undefined]); expect(s.seen.writer).toEqual([]);
  });
  it("a host whose waitUntil throws: the work already started is finished once, never run twice", async () => {
    const s = setup(quiet), r = await reviewThenWriter(s.deps, { waitUntil: () => { throw new Error("no"); } });
    expect(r).toEqual({ review: null, writer: "ran before the answer" }); expect(s.seen.review).toEqual([REVIEW_AFTER_ANSWER_MS]); expect(s.seen.writer).toHaveLength(1);
  });
  it("the writer pass's window is the time the host keeps work alive after an answer", () => {
    expect(wp.HOST_MS).toBe(HOST_AFTER_ANSWER_MS);
  });
  it("a writer pass that was cut off (a start row and no finish) backs the next passes off", () => {
    const now = Date.parse("2026-11-27T02:40:00Z"), starts = [{ id: 1, at: "2026-11-27T02:28:02Z" }, { id: 2, at: "2026-11-27T02:33:01Z" }, { id: 3, at: "2026-11-27T02:39:30Z" }];
    expect(wp.cutOffAgoMs(starts, new Set([]), now)).toBe(now - Date.parse("2026-11-27T02:33:01Z"));
    expect(wp.cutOffAgoMs(starts, new Set([1, 2]), now)).toBeNull();
    expect(wp.passStandDown({ held: false, safeMode: false, buildRunning: false, passRunning: false, lastNoRoomAgoMs: wp.sooner(null, wp.cutOffAgoMs(starts, new Set([]), now)) })).toBe(wp.BACKING_OFF);
    expect(wp.sooner(5, null)).toBe(5); expect(wp.sooner(null, null)).toBeNull(); expect(wp.sooner(9, 4)).toBe(4);
    expect(wp.backsOff("writer pass · failed: boom")).toBe(true);
  });
});
