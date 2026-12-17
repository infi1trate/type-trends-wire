// Roadmap 3 · a build re-reads only what changed. Each stored input (service-role `story_build_inputs`, one row per input) carries the
// print it was computed against: for every table the input reads, how many rows were ever written to it and its newest row
// (`story_build_sources()`, one request for all tables), plus whatever else the result depends on (the two forecast runs, the panel).
// A stored input is used only when today's print is the same text; anything else (no print, no row, a different print, an unreadable
// value) means compute it as before. Pure.
import { stableJson } from "../stable-json";

/** Raise when a stored input's shape or the rule behind it changes: every stored row made before is then computed again. */
export const INPUT_VERSION = 1;
export type Sources = { writes: Record<string, number>; newest: Record<string, number | string | null> };
export function sourcesOf(v: unknown): Sources | null {
  const o = v as { writes?: unknown; newest?: unknown } | null;
  if (!o || typeof o !== "object" || !o.writes || typeof o.writes !== "object" || !o.newest || typeof o.newest !== "object") return null;
  return { writes: o.writes as Record<string, number>, newest: o.newest as Record<string, number | string | null> };
}
/** The tables each stored input is computed from. A write to any of them (insert, update or delete) moves the input's print. */
export const INPUT_TABLES = {
  // The newest usable AI reading per homepage at each run: captures and their tags (a tag row can be re-stamped after it is written).
  steady: ["library_snapshots", "library_tags"],
  // The live rebrands without their wire match: measured changes, their checks and marks, the captures and tags they cite, the brands
  // and the Google font list (the forecast run is in the print's extra; the wire is matched at build time and is not a source).
  rebrands: ["library_events", "change_checks", "library_event_marks", "library_snapshots", "library_tags", "library_sites", "font_catalog"],
  // Roadmap 3 part 2 · the studies' shared input (data-stories/data.server.ts), stored by the stored-pages sweep only. The brand list
  // is not a source by its write count (the table is rewritten far more often than it changes): its content print rides in the extra.
  // The changes a study may count: measured changes, their verdicts and marks, and the captures' carousel flags.
  "study:truth": ["library_events", "change_checks", "library_event_marks", "library_snapshots"],
  // Every home desktop capture's brand, time and source; and the skeleton flag and palette of the captures the history rows cite.
  "study:stamps": ["library_snapshots"],
  "study:snaps": ["library_snapshots"],
} as const satisfies Record<string, readonly string[]>;
export type StoredKey = keyof typeof INPUT_TABLES;
export type InputPrint = { v: number; src: Record<string, [number, number | string | null]> } & Record<string, unknown>;
/** The print of one input now, or null when a table's count is not known (the input is then neither reused nor stored). */
export function inputPrint(key: StoredKey, sources: Sources | null, extra: Record<string, unknown> = {}): InputPrint | null {
  if (!sources) return null;
  const src: InputPrint["src"] = {};
  for (const t of INPUT_TABLES[key]) { const w = sources.writes[t]; if (typeof w !== "number" || !Number.isFinite(w)) return null; src[t] = [w, sources.newest[t] ?? null]; }
  return { ...extra, v: INPUT_VERSION, src };
}
export type StoredInput = { print: unknown; value: unknown };
/** The stored value, only when it was computed against exactly this print. */
export const reusable = (hit: StoredInput | undefined, print: InputPrint | null): hit is StoredInput => !!hit && print != null && hit.value != null && stableJson(hit.print) === stableJson(print);
// Roadmap 3 turn 4 · a stored input too large for one row is kept in pieces: its JSON text cut into strings, one row each under
// `<key>:<n>` with the same print, and a small head row under `<key>` naming how many. It is read back only when the head and every
// piece it names carry today's print; rows left over from a larger value are never read, because the head's count decides.
/** The most pieces one input is cut into (a larger value is not stored). */
export const PIECES_MAX = 24;
export const pieceKey = <K extends string>(key: K, n: number) => `${key}:${n}` as `${K}:${number}`;
const utf8 = (v: unknown) => new TextEncoder().encode(JSON.stringify(v ?? null)).length;
/** The value's JSON text in strings that are each at most `maxBytes` as stored; null when that takes more than PIECES_MAX. */
export function inPieces(value: unknown, maxBytes: number): string[] | null {
  const text = JSON.stringify(value ?? null);
  for (let step = Math.max(1, Math.floor(maxBytes / 2)); step >= 1; step = Math.floor(step / 2)) {
    if (Math.ceil(text.length / step) > PIECES_MAX) return null;
    const parts: string[] = [];
    for (let k = 0; k < text.length; k += step) parts.push(text.slice(k, k + step));
    if (parts.every(p => utf8(p) <= maxBytes)) return parts;
  }
  return null;
}
export const piecesHead = (n: number) => ({ $pieces: n });
/** The stored value of `key` against this print: the row's own value, or the value put together from its pieces. Undefined when the
 *  head or any piece is missing, carries another print, is not text, or the text does not parse. */
export function storedWhole(key: string, rows: ReadonlyMap<string, StoredInput>, print: InputPrint | null): unknown {
  const head = rows.get(key);
  if (!reusable(head, print)) return undefined;
  const n = (head.value as { $pieces?: unknown } | null)?.$pieces;
  if (n === undefined) return head.value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > PIECES_MAX) return undefined;
  let text = "";
  for (let k = 0; k < n; k++) { const p = rows.get(pieceKey(key, k)); if (!reusable(p, print) || typeof p.value !== "string") return undefined; text += p.value; }
  try { return JSON.parse(text) as unknown; } catch { return undefined; }
}
/** Stored steadiness in the order the build asks for it now; null when any asked pair is missing or malformed (compute again). */
export function steadyInOrder<S extends { field: string; scope: string }>(value: unknown, needs: readonly { field: string; scope: string }[]): S[] | null {
  if (!Array.isArray(value)) return null;
  const by = new Map<string, S>();
  for (const x of value as S[]) { if (!x || typeof x.field !== "string" || typeof x.scope !== "string" || typeof (x as { steady?: unknown }).steady !== "boolean" || typeof (x as { changed?: unknown }).changed !== "number" || typeof (x as { both?: unknown }).both !== "number") return null; by.set(`${x.field}|${x.scope}`, x); }
  const out = needs.map(n => by.get(`${n.field}|${n.scope}`));
  return out.every((x): x is S => !!x) ? out : null;
}
/** Stored rebrands, only when every row has the fields the build reads; null otherwise (compute again). */
export function rebrandsStored<R>(value: unknown): R[] | null {
  if (!Array.isArray(value)) return null;
  for (const x of value as Record<string, unknown>[]) if (!x || typeof x["id"] !== "string" || typeof x["domain"] !== "string" || x["source"] !== "live" || typeof x["confirmed_at"] !== "string" || !Array.isArray(x["event_ids"]) || !x["before"] || !x["after"]) return null;
  return value as R[];
}
/** A stored forecast run's rows never change, so they are kept per run id in one of eight slots (a newer run takes over an old slot;
 *  two runs of one build sharing a slot only means one of them is read each build). The print says which run and how many rows. */
export const RUN_SLOTS = 8;
export const runSlot = (runId: number) => `run:${((runId % RUN_SLOTS) + RUN_SLOTS) % RUN_SLOTS}`;
export const runPrint = (runId: number, rows: number) => ({ v: INPUT_VERSION, run: runId, rows });
/** The stored rows of exactly this run; null when the slot holds another run, another version, no rows or a malformed row. */
export function runRowsStored<R>(hit: StoredInput | undefined, runId: number): R[] | null {
  const p = hit?.print as { v?: unknown; run?: unknown; rows?: unknown } | null | undefined, v = hit?.value;
  if (!p || p.v !== INPUT_VERSION || p.run !== runId || !Array.isArray(v) || !v.length || p.rows !== v.length) return null;
  for (const x of v as Record<string, unknown>[]) if (!x || typeof x["dimension"] !== "string" || typeof x["value"] !== "string" || typeof x["scope"] !== "string" || typeof x["status"] !== "string") return null;
  return v as R[];
}
