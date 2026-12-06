// A few at once. The hosted runtime (Cloudflare Workers) opens six outgoing connections per request at most, so a long list of small
// reads is neither run one after another (the studies' input read ~34 snapshot chunks in a row, 6 Dec 2026) nor all at once.

/** Run `work` over `items`, at most `n` at once; results come back in the items' order. The first failure stops new work and rejects. */
export async function pooled<T, R>(items: readonly T[], n: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0, failed = false;
  const lane = async () => {
    while (!failed) {
      const i = next++;
      if (i >= items.length) return;
      try { out[i] = await work(items[i]!, i); } catch (e) { failed = true; throw e; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(Math.floor(n) || 1, items.length)) }, lane));
  return out;
}
/** `items` in runs of `size` (the last one shorter). */
export const chunked = <T>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
