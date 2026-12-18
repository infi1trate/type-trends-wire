// Snapshot texts for the seasonal check (promo.ts): headline, sub-headline and button labels, read anonymously from public lexicon fields.
import type { supabaseAnon } from "./mcp/supabase";
import { PROMO_COLS, promoTexts, seasonalEventIds } from "./promo";
import { chunked, pooled } from "./pooled";
import { v2First } from "./fn-v2";

type Db = ReturnType<typeof supabaseAnon>;
/** Texts per snapshot id, 200 ids a request, six requests at once (8 Dec 2026: they were read one after another, about 3 s of the
 *  story build's load; same ids, same texts). */
export async function snapshotTexts(db: Db, ids: (number | null | undefined)[], /** Roadmap 3 · `fn`: ask `story_build_texts` (a request per 1,000 captures); the chunked reads when it fails. */ o: { fn?: boolean } = {}): Promise<Map<number, string[]>> {
  const want = [...new Set(ids.filter((x): x is number => typeof x === "number"))], out = new Map<number, string[]>();
  if (o.fn) try {
    return await v2First("story_build_texts", async fn => {
      const got = new Map<number, string[]>();
      for (let f = 0; want.length; f += 1000) {
        const { data, error } = await (db as unknown as { rpc: (n: string, a: Record<string, unknown>) => any }).rpc(fn, { p_ids: want }).order("id").range(f, f + 999); // eslint-disable-line @typescript-eslint/no-explicit-any
        if (error) throw error;
        for (const r of (data ?? []) as { id: number; lx_h1?: unknown; lx_h2?: unknown; lx_ctas?: unknown }[]) got.set(r.id, promoTexts(r));
        if ((data ?? []).length < 1000) break;
      }
      return got;
    });
  } catch { /* the chunked reads below */ }
  const parts = await pooled(chunked(want, 200), 6, async part => {
    const { data, error } = await db.from("library_snapshots").select(`id,${PROMO_COLS}`).in("id", part);
    if (error) throw error;
    return (data ?? []) as unknown as { id: number; lx_h1?: unknown; lx_h2?: unknown; lx_ctas?: unknown }[];
  });
  for (const r of parts.flat()) out.set(r.id, promoTexts(r));
  return out;
}
/** Event ids whose change happened on a seasonal capture. Failures read as "not seasonal" so a page never breaks on the label. */
export async function seasonalIds(db: Db, events: { id: number; snapshot_id?: number | null; prev_snapshot_id?: number | null }[]): Promise<number[]> {
  try { return [...seasonalEventIds(events, await snapshotTexts(db, events.flatMap(e => [e.snapshot_id, e.prev_snapshot_id])))]; } catch { return []; }
}
