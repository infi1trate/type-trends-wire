// Roadmap 3 · the stored build inputs' reads and writes (rules in build-inputs.ts). Service role only. Never throws: an unreadable
// print or store means every input is computed as before, and a failed save only means it is computed again next build.
import { sourcesOf, type InputPrint, type Sources, type StoredInput, type StoredKey } from "./build-inputs";

type Db = { from: (t: string) => any; rpc: (f: string, a?: Record<string, unknown>) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
export type BuildStore = { sources: Sources | null; stored: Map<string, StoredInput> };
export const NO_STORE: BuildStore = { sources: null, stored: new Map() };
/** Two requests, side by side: every source table's print, and every stored input. */
export async function readBuildStore(admin: unknown): Promise<BuildStore> {
  const db = admin as Db;
  const [src, rows] = await Promise.all([
    Promise.resolve(db.rpc("story_build_sources")).then((r: { data: unknown; error: unknown }) => (r.error ? null : sourcesOf(r.data)), () => null),
    Promise.resolve(db.from("story_build_inputs").select("key,print,value").limit(100)).then((r: { data: { key: string; print: unknown; value: unknown }[] | null; error: unknown }) => (r.error ? [] : r.data ?? []), () => []),
  ]);
  return { sources: src, stored: new Map((rows as { key: string; print: unknown; value: unknown }[]).map(r => [r.key, { print: r.print, value: r.value }])) };
}
export async function saveBuildInput(admin: unknown, key: StoredKey, print: InputPrint, value: unknown): Promise<boolean> {
  try {
    const { error } = await (admin as Db).from("story_build_inputs").upsert({ key, print, value, at: new Date().toISOString() }, { onConflict: "key" });
    if (error) console.error("story_build_inputs save failed", key, (error as { code?: string }).code ?? "error");
    return !error;
  } catch { return false; }
}
