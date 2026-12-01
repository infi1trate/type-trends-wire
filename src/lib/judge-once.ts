// Judge a change once (1 Dec). Pure: which live changes the story build must judge afresh and which keep their stored verdict.
// A change is judged again when it has no stored verdict, no judged time (change_judged), a judged time older than REJUDGE_DAYS (keeps
// the newer-captures read to a few days) or than RULES_SINCE (the rules changed), or a live capture of its page and viewport newer than its judged time (checkEvent reads them all).
export const REJUDGE_DAYS = 3;
/** Judged times before this do not count. When the judging rules change (integrity.ts: checkEvent and what it reads), set this to a
 *  time a little AFTER the planned release, so no verdict made under the old rules is kept: until that time passes every build judges
 *  everything, as before judge-once, and from then on only what the new rules have not judged. Without it a rule fix would take up to
 *  REJUDGE_DAYS to reach every change. The test in judge-once.test.ts fails when integrity.ts changes and this has not been looked at. */
export const RULES_SINCE = "2026-12-01T00:00:00Z";
export const captureKey = (d: string, p: string | null | undefined, v: string | null | undefined) => `${d}|${p ?? "home"}|${v ?? "desktop"}`;
type Ev = { id: number; domain: string; page_type?: string | null; viewport?: string | null };
/** `newest`: newest live capture time per captureKey since `sinceOf(now)` (keys with none absent). */
export function judgePlan(events: readonly Ev[], stored: ReadonlySet<number>, judged: ReadonlyMap<number, string>, newest: ReadonlyMap<string, string>, now: number, rulesSince: string = RULES_SINCE): { judge: number[]; reuse: number[] } {
  const judge: number[] = [], reuse: number[] = [], floor = Math.max(now - REJUDGE_DAYS * 864e5, Date.parse(rulesSince));
  for (const e of events) {
    const j = judged.get(e.id), jt = j ? Date.parse(j) : NaN, c = newest.get(captureKey(e.domain, e.page_type, e.viewport));
    const fresh = stored.has(e.id) && Number.isFinite(jt) && jt >= floor && !(c && Date.parse(c) > jt);
    (fresh ? reuse : judge).push(e.id);
  }
  return { judge, reuse };
}
/** The judged ids to stamp, oldest first (ids rise with detection), as chunks for the upsert. */
export const stampChunks = (ids: readonly number[], size = 500): number[][] => {
  const s = [...new Set(ids)].sort((a, b) => a - b);
  return Array.from({ length: Math.ceil(s.length / size) }, (_, i) => s.slice(i * size, i * size + size));
};
