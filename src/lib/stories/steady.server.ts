// W3a Part E · what a forecast run "read" for an AI field, per homepage: the newest usable AI reading (not low confidence, not blocked)
// of a live desktop home capture taken and tagged at or before the run. Read-only (anonymous public reads), for the story build, the data
// desk's daily run and the proof.
import { chunked, pooled } from "../pooled";
import { AI_FIELDS, fieldValue, steadiness, type AiField, type FieldReading, type Readings, type Steadiness } from "./steady";

type Db = { from: (t: string) => any; rpc?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const CHUNK = 150;
type Snap = { id: number; domain: string; captured_at: string };
type Tag = { snapshot_id: number; created_at: string; tags: Record<string, unknown> | null; carried_from?: string | null };

/** Requests at once (the hosted runtime opens six connections per request at most). */
export const STEADY_AT_ONCE = 6;
/** Readings for two run times at once (one read of the captures and their tags up to the later run).
 *  8 Dec 2026 · the domain chunks and the tag chunks are read six at once (src/lib/pooled.ts) instead of one after another. With
 *  forecast run 18 (6 Dec) the story build began asking for steadiness on every full build, and the read was about 60 requests in a
 *  row (566 brands' home captures, then their tags 150 ids at a time): 3.7 s on average, the second half of the build's load, and a
 *  request more every week. Same captures in the same order, same tags. */
export async function runReadings(db: Db, domains: readonly string[], runs: readonly string[]): Promise<Map<string, Readings>> {
  const latest = [...runs].sort().at(-1)!;
  const snaps: Snap[] = (await pooled(chunked(domains, CHUNK), STEADY_AT_ONCE, async part => {
    const got: Snap[] = [];
    for (let f = 0; ; f += 1000) {
      const r = await db.from("library_snapshots").select("id,domain,captured_at").in("domain", part).eq("source", "live").eq("page_type", "home").eq("viewport", "desktop").lte("captured_at", latest).order("id").range(f, f + 999);
      if (r.error) throw r.error;
      got.push(...(r.data ?? []));
      if ((r.data ?? []).length < 1000) break;
    }
    return got;
  })).flat();
  const tags = new Map<number, Tag>();
  const tagParts = await pooled(chunked(snaps.map(s => s.id), CHUNK), STEADY_AT_ONCE, async part => {
    const r = await db.from("library_tags").select("snapshot_id,created_at,tags,carried_from").in("snapshot_id", part);
    if (r.error) throw r.error;
    return (r.data ?? []) as Tag[];
  });
  for (const t of tagParts.flat()) tags.set(t.snapshot_id, t);
  const out = new Map<string, Readings>();
  for (const at of runs) {
    const best = new Map<string, { s: Snap; t: Tag }>();
    for (const s of snaps) {
      const t = tags.get(s.id);
      // T2 · a carried reading (copied from an earlier capture whose crops were the same) is not a fresh reading: the fresh one it came from
      // stands for the homepage instead, with its own date.
      if (!t || !t.tags || t.carried_from || s.captured_at > at || t.created_at > at) continue;
      if (t.tags["low_confidence"] === true || (t.tags["blocked_reason"] != null && t.tags["blocked_reason"] !== "")) continue;
      const b = best.get(s.domain);
      if (!b || s.captured_at > b.s.captured_at) best.set(s.domain, { s, t });
    }
    const m = new Map<string, Partial<Record<AiField, FieldReading>>>();
    for (const [d, { s, t }] of best) { const x: Partial<Record<AiField, FieldReading>> = {}; for (const f of AI_FIELDS) { const v = fieldValue(t.tags!, f); if (v != null) x[f] = { value: v, at: s.captured_at }; } m.set(d, x); }
    out.set(at, m);
  }
  return out;
}
/** Roadmap 3 · the same readings from the database's own choice (`story_build_readings(p_at)`: one row per homepage, the newest usable
 *  fresh reading at or before the run), one request per 1,000 homepages per run whatever the number of captures. `runReadings` above
 *  asks one request per 150 homepages and one per 150 captures (about 60 requests at 566 brands, more every week). Every homepage is
 *  returned; the caller reads only the ones it asks about, as before. */
export const READINGS_PAGE = 1000;
export async function runReadingsByRun(db: Db, runs: readonly string[]): Promise<Map<string, Readings>> {
  const got = await Promise.all(runs.map(async at => {
    const m = new Map<string, Partial<Record<AiField, FieldReading>>>();
    for (let f = 0; ; f += READINGS_PAGE) {
      const r = await db.rpc("story_build_readings", { p_at: at }).order("domain").range(f, f + READINGS_PAGE - 1);
      if (r.error) throw r.error;
      const rows = (r.data ?? []) as { domain: string; captured_at: string; tags: Record<string, unknown> }[];
      for (const row of rows) { const x: Partial<Record<AiField, FieldReading>> = {}; for (const fl of AI_FIELDS) { const v = fieldValue(row.tags, fl); if (v != null) x[fl] = { value: v, at: row.captured_at }; } m.set(row.domain, x); }
      if (rows.length < READINGS_PAGE) break;
    }
    return [at, m] as const;
  }));
  return new Map(got);
}
/** Steadiness of the given (field, scope) pairs between two runs. `sites` maps each active domain to its sector. `byRun`: read through
 *  `runReadingsByRun` (the story build, once the database has the function); default the chunked reads. */
export async function steadyFor(db: Db, pairs: readonly { field: AiField; scope: string }[], sites: ReadonlyMap<string, string>, early: string, late: string, o: { byRun?: boolean } = {}): Promise<Steadiness[]> {
  if (!pairs.length) return [];
  const scopes = new Set(pairs.map(p => p.scope)), inScope = (d: string) => scopes.has("all") || scopes.has(sites.get(d) ?? "");
  const domains = [...sites.keys()].filter(inScope);
  const rs = o.byRun && db.rpc ? await runReadingsByRun(db, [early, late]) : await runReadings(db, domains, [early, late]);
  return pairs.map(p => steadiness(p.field, p.scope, domains.filter(d => p.scope === "all" || sites.get(d) === p.scope), rs.get(early)!, rs.get(late)!));
}
