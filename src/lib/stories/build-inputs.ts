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
/** Stored steadiness in the order the build asks for it now; null when any asked pair is missing or malformed (compute again). */
export function steadyInOrder<S extends { field: string; scope: string }>(value: unknown, needs: readonly { field: string; scope: string }[]): S[] | null {
  if (!Array.isArray(value)) return null;
  const by = new Map<string, S>();
  for (const x of value as S[]) { if (!x || typeof x.field !== "string" || typeof x.scope !== "string" || typeof (x as { steady?: unknown }).steady !== "boolean" || typeof (x as { changed?: unknown }).changed !== "number" || typeof (x as { both?: unknown }).both !== "number") return null; by.set(`${x.field}|${x.scope}`, x); }
  const out = needs.map(n => by.get(`${n.field}|${n.scope}`));
  return out.every((x): x is S => !!x) ? out : null;
}
