// Story build room · pure pieces of the build's load that make it cheaper without changing what it loads.
/** The build's candidate events are the desktop part of the every-viewport read (same rows, same order), so library_events is read once. */
export const desktopOf = <E extends { viewport?: string | null }>(all: readonly E[]): E[] => all.filter(e => e.viewport === "desktop");

/** Pages a range read `side` pages at a time instead of one after another; the rows come back in the same order as the one-by-one read
 *  and it stops at the first short page (and at `cap` rows, as before). */
export async function pagesSideBySide<T>(f: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, size = 500, side = 3, cap = 50_000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < cap; from += size * side) {
    const starts = Array.from({ length: side }, (_, i) => from + i * size).filter(s => s < cap);
    const got = await Promise.all(starts.map(s => f(s, s + size - 1)));
    for (const { data, error } of got) {
      if (error) throw error;
      out.push(...(data ?? []));
      if (!data || data.length < size) return out;
    }
  }
  return out;
}

/** Runs `work` over `items` with at most `side` running at once; results in input order. */
export async function bounded<I, O>(items: readonly I[], side: number, work: (x: I) => Promise<O>): Promise<O[]> {
  const out: O[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(side, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await work(items[i]!); } }));
  return out;
}
