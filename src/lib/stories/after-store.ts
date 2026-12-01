// Story build · the steps after the store (lines, numbers, kept crops, retirements, folds, re-reads, pitches). Pure. On 30 Nov they took
// 4.65 s on a build that stored nothing, every build, because each re-read stories, edits, numbers and checks to find nothing to do.
// A part is skipped only when the build is "settled": every input it works from is unchanged since an earlier full build whose parts all
// ran and succeeded, under AFTER_SETTLED_MS ago (the same bound the quick check uses for a whole build), and this build stored nothing.
import type { BuildPrint } from "./quick";

export const AFTER_PARTS = ["lines", "numbers", "kept_crops", "retire", "folds", "reread", "pitches"] as const;
export type AfterPart = (typeof AFTER_PARTS)[number];
export const AFTER_SETTLED_MS = 2 * 3_600_000;
/** Stored in a full build's finish row as `after`: when its parts last all ran ok, and the prints they ran on. */
export type AfterMark = { at: string; print: BuildPrint; pitch: number | null; wire_drops: string | null };
/** Inputs that decide whether the parts have anything new to do. `wire` is left out: the parts that a wire item can change (folds,
 *  retirements, pitches through news refusals) are judged on this build's own plan below, never skipped on the print alone. */
const SETTLE_KEYS = ["events", "runs", "stories", "edits"] as const;

export function afterSettled(last: AfterMark | null, cur: BuildPrint | null, pitch: number | null, now: number): boolean {
  if (!last || !cur || SETTLE_KEYS.some(k => cur[k] == null || last.print[k] !== cur[k])) return false;
  if (pitch == null || last.pitch !== pitch) return false;
  const age = now - Date.parse(last.at);
  return Number.isFinite(age) && age >= 0 && age < AFTER_SETTLED_MS;
}

export type AfterFacts = { settled: boolean; inserted: number; laterLines: number; reversed: number; folds: number; checksRecorded: number; wireDrops: string | null; lastWireDrops: string | null; /** Newest pitch id before the build (0 = no pitch exists: nothing to answer); absent = unknown. */ pitch?: number | null };
/** Which parts run. Unsettled: every part runs exactly as before. Settled: a part runs only when this build gave it work. */
export function afterPlan(f: AfterFacts): Record<AfterPart, boolean> {
  const all = !f.settled || f.inserted > 0;
  return {
    lines: f.laterLines > 0,
    numbers: all,
    kept_crops: all,
    retire: f.reversed > 0 && (all || f.checksRecorded > 0),
    folds: f.folds > 0,
    reread: all || f.checksRecorded > 0,
    // 1 Dec · with no pitch stored there is nothing to answer, whatever the refusals did (the 3.8–7 s was the empty read waiting).
    pitches: f.pitch !== 0 && (all || f.wireDrops !== f.lastWireDrops),
  };
}
/** A short fingerprint of the build's news refusals (the only wire-driven input pitches read beyond the stored stories). */
export function dropsPrint(v: unknown): string {
  const s = JSON.stringify(v ?? null); let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(16);
}
export function afterMarkOf(detail: unknown): AfterMark | null {
  const a = (detail && typeof detail === "object" ? (detail as { after?: unknown }).after : null) as Record<string, unknown> | null;
  if (!a || typeof a["at"] !== "string" || !a["print"] || typeof a["print"] !== "object") return null;
  const p = a["print"] as Record<string, unknown>, num = (v: unknown) => (typeof v === "number" ? v : null);
  return { at: a["at"], print: { events: num(p["events"]), wire: num(p["wire"]), runs: num(p["runs"]), stories: typeof p["stories"] === "string" ? p["stories"] : null, edits: num(p["edits"]) }, pitch: num(a["pitch"]), wire_drops: typeof a["wire_drops"] === "string" ? a["wire_drops"] : null };
}
/** 1 Dec · numbers need the full numbering only when a story may lack one: a published story without a number (one indexed read), a
 *  story stored by this build, or edits moved since the last full build (an edit can publish a held story). */
export const numbersDue = (f: { unnumbered: boolean; inserted: number; editsMoved: boolean }) => f.unnumbered || f.inserted > 0 || f.editsMoved;
/** 1 Dec · the build's writer step starts only with the writer's minimum call room left (else it loads nothing). */
export const writerRoom = (deadline: number, now: number, minMs: number) => deadline - now >= minMs;
