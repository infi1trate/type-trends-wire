// Carousel flags per snapshot (carousel.ts), read anonymously from the public signals column. Failures read as "no carousel", so a page
// never breaks on the label (the engine then judges the change as before).
import type { supabaseAnon } from "./mcp/supabase";
import { carouselEventIds, inheritedCarousel, type FlagCapture } from "./carousel";
import { chunked, pooled } from "./pooled";
import { v2First } from "./fn-v2";

type Db = ReturnType<typeof supabaseAnon>;
/** Snapshot ids on a carousel, 200 ids a request. A live capture with no `hero_carousel` key takes the value of the nearest later flagged
 *  capture of the same brand, page and viewport (E2f, inheritedCarousel); archive captures are judged only on their own key. */
export async function carouselSnapshots(db: Db, ids: (number | null | undefined)[], /** Roadmap 3 · `fn`: ask `story_build_carousel` (the same rule in the database, a request per 1,000 carousel captures); the reads below when it fails. */ o: { fn?: boolean } = {}): Promise<Set<number>> {
  const want = [...new Set(ids.filter((x): x is number => typeof x === "number"))];
  if (o.fn) try {
    return await v2First("story_build_carousel", async fn => {
      const out = new Set<number>();
      for (let f = 0; want.length; f += 1000) {
        const { data, error } = await (db as unknown as { rpc: (n: string, a: Record<string, unknown>) => any }).rpc(fn, { p_ids: want }).order("id").range(f, f + 999); // eslint-disable-line @typescript-eslint/no-explicit-any
        if (error) throw error;
        for (const r of (data ?? []) as { id: number }[]) out.add(r.id);
        if ((data ?? []).length < 1000) break;
      }
      return out;
    });
  } catch { /* the chunked reads below */ }
  type Row = { id: number; domain: string; page_type: string; viewport: string; captured_at: string; source: string; hc?: unknown };
  const rows: Row[] = [];
  const chunks = Array.from({ length: Math.ceil(want.length / 200) }, (_, i) => want.slice(i * 200, i * 200 + 200));
  for (let i = 0; i < chunks.length; i += 6) // at most six requests at once
    for (const { data, error } of await Promise.all(chunks.slice(i, i + 6).map(c => db.from("library_snapshot_fields").select("id,domain,page_type,viewport,captured_at,source,hc:hero_carousel").in("id", c)))) {
      if (error) throw error;
      rows.push(...((data ?? []) as unknown as Row[]));
    }
  const page = (r: Pick<Row, "domain" | "page_type" | "viewport">) => `${r.domain}|${r.page_type}|${r.viewport}`;
  const flag = (r: Row) => (typeof r.hc === "boolean" ? r.hc : null);
  const missing = rows.filter(r => flag(r) === null && r.source === "live");
  const keyed: FlagCapture[] = [];
  if (missing.length) {
    // The flag is read through `library_snapshot_fields.hero_carousel`, which the carousel index covers (no detoast of every capture).
    // Inheriting can only make a capture a carousel where the page has a flagged-true capture, so only those brands are read in full.
    const asked = new Set(missing.map(r => r.domain)), from = missing.map(r => r.captured_at).sort()[0]!, flagged = new Set<string>();
    for (let off = 0; ; off += 1000) {
      // 17 Dec 2026 · ordered by time first, on purpose. Ordered by id alone, the database's reusable plan walked the primary key and
      // tested the flag on every capture ever stored, opening each one's whole reading to do it: 988 ms a page on average (703 pages
      // in 16 hours, the slowest statement per call in the database). The carousel index is (flag, source, captured_at), so this
      // order reads only flagged captures, already in order (5 ms for the same page). `id` stays as the tie-break for paging.
      const { data, error } = await db.from("library_snapshot_fields").select("domain").eq("source", "live").gt("captured_at", from).eq("hero_carousel", true).order("captured_at").order("id").range(off, off + 999);
      if (error) throw error;
      for (const r of (data ?? []) as { domain: string }[]) if (asked.has(r.domain)) flagged.add(r.domain);
      if (!data || data.length < 1000) break;
    }
    // The flagged brands' captures, 25 brands a read, six reads at once (pooled.ts). This whole function was the story build's "texts"
    // phase (3.1 s on average, 10–11 Dec 2026; the snapshot texts took 0.5 s and the stored calls 0.3 s), and inside it these reads and
    // the scan above ran one request after another. Which of the two is the longer was not measured; the scan pages by offset and stays.
    const parts = await pooled(chunked([...flagged], 25), 6, async group => {
      const got: FlagCapture[] = [];
      for (let off = 0; ; off += 1000) {
        const { data, error } = await db.from("library_snapshot_fields").select("id,domain,page_type,viewport,captured_at,source,hc:hero_carousel")
          .in("domain", group).eq("source", "live").gt("captured_at", from).not("hero_carousel", "is", null).order("id").range(off, off + 999);
        if (error) throw error;
        for (const r of (data ?? []) as unknown as Row[]) got.push({ id: r.id, page: page(r), at: r.captured_at, flag: flag(r) });
        if (!data || data.length < 1000) break;
      }
      return got;
    });
    for (const part of parts) keyed.push(...part);
  }
  // Archive captures never inherit (their page key is their own id).
  return inheritedCarousel(rows.map(r => ({ id: r.id, page: r.source === "live" ? page(r) : `archive|${r.id}`, at: r.captured_at, flag: flag(r) })), keyed);
}
/** Event ids whose change is a carousel rotation. Never throws. */
export async function carouselIds(db: Db, events: { id: number; type: string; before?: unknown; after?: unknown; snapshot_id?: number | null; prev_snapshot_id?: number | null }[]): Promise<number[]> {
  try { return [...carouselEventIds(events, await carouselSnapshots(db, events.flatMap(e => [e.snapshot_id, e.prev_snapshot_id])))]; } catch { return []; }
}
