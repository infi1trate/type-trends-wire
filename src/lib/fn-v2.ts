// Roadmap 3 · turn 5 (18 Dec 2026). The `_v2` database functions open a capture's stored reading once (the first versions fetched and
// decompressed it again for every field they picked). A reader asks the `_v2` function first, then the first version when that fails;
// its own chunked reads come after both, where they did before. A fallback shows in the request counts under the old function's name.
export async function v2First<T>(name: string, call: (fn: string) => Promise<T>): Promise<T> {
  try { return await call(`${name}_v2`); } catch { return call(name); }
}
