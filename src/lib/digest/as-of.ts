// A WRITTEN ISSUE KEEPS ITS WEEK. Pure: which forecast run and panel an issue is computed as of, the R2b line when a panel step falls
// inside the week, and the frozen sheet a checked text was written from (stored once in digest_sheets, insert-only). An issue with no
// frozen sheet is computed as of its week's end; a frozen one reads its stored chart series, numbers and fingerprint.
import { restatedLine, type StepFacts } from "../restatement";
import type { DigestSheet } from "./writer";
import type { EditionRows } from "./edition";

export const FROZEN_V = 1;
export type Frozen = { v: typeof FROZEN_V; hash: string; sheet: DigestSheet; series: EditionRows["series"]; numbers: EditionRows["numbers"] };
export const isFrozen = (x: unknown): x is Frozen => !!x && typeof x === "object" && (x as { v?: unknown }).v === FROZEN_V && typeof (x as { hash?: unknown }).hash === "string";
/** The run current at the cutoff: the newest ok run computed before it (null when none). */
export function runAsOf<R extends { id: number; at: string }>(runs: readonly R[], cutoffIso: string): R | null {
  const t = Date.parse(cutoffIso);
  return [...runs].filter(r => Date.parse(r.at) < t).sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id - a.id)[0] ?? null;
}
/** The panel at the cutoff: active brands that had joined it before then. */
export const panelAt = (sites: readonly { active: boolean; panel_since: string | null }[], cutoffIso: string) =>
  sites.filter(s => s.active && !!s.panel_since && Date.parse(s.panel_since) < Date.parse(cutoffIso)).length;
/** The R2b line for an issue whose week contains a panel step (null otherwise). */
export function restatedFor(step: StepFacts | null | undefined, startIso: string, endIso: string): string | null {
  if (!step) return null;
  const t = Date.parse(step.at);
  return t >= Date.parse(startIso) && t < Date.parse(endIso) ? restatedLine(step, Date.parse(endIso) - 1) : null;
}
/** The rows a frozen issue is assembled from: its stored chart series and numbers in place of today's. */
export const withFrozen = (r: EditionRows, f: Frozen): EditionRows => ({ ...r, series: f.series, numbers: f.numbers, frozen: f });
