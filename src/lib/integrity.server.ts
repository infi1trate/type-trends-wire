// Measurement integrity I/O (integrity.ts is the rule). `computeChecks` reads live captures anonymously and judges every given change;
// `recordChecks` appends a verdict row only when it differs from the newest one (insert-only `change_checks`, service role); readers use
// `checkedEvents`, which fails closed: when verdicts can't be read, no live change reaches the latest changes.
import type { supabaseAnon } from "./mcp/supabase";
import { applyMarks, captureOf, checkEvent, splitChecked, type Capture, type Check, type StoredVerdict } from "./integrity";
import type { Mark } from "./reread";
import { stableJson } from "./stable-json";

type Db = ReturnType<typeof supabaseAnon>;
type Ev = { id: number; domain: string; type: string; before?: unknown; after?: unknown; detected_at: string; page_type?: string | null; viewport?: string | null; source?: string | null; snapshot_id?: number | null; prev_snapshot_id?: number | null };
// The checked fields come from `library_snapshot_fields.check_fields` (one detoast of `signals` per capture, built in the database),
// fetched by id without a sort: selecting eight JSON paths and ordering by id read each capture's signals eight times and sorted
// ~2 MB on disk (371 ms per call); ids are listed first (index only), fields fetched by id, and rows ordered by id here.
const SNAP = "id,domain,page_type,viewport,captured_at,check_fields";
type Fields = { rendered: unknown; color: unknown; layout: unknown; h1: unknown; nav: unknown; prices: unknown; tech: unknown; ai_pricing: unknown };
type SnapRow = { id: number; domain: string; page_type: string; viewport: string; captured_at: string; check_fields: Partial<Fields> | null };
const AI = new Set(["imagery_shift", "aesthetic_shift"]);
const key = (d: string, p: string | null | undefined, v: string | null | undefined) => `${d}|${p ?? "home"}|${v ?? "desktop"}`;

/** Live captures per domain|page|viewport for these domains (signals read by JSON path; AI tags merged where asked). */
type Rpc = { rpc: (f: string, a?: Record<string, unknown>) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
/** Roadmap 3 · the same captures and tags from `story_build_captures`: keyset pages of 1,000 captures by id (requests = captures of
 *  the asked brands / 1,000), whatever the number of brands. */
async function captureRowsByFn(db: Db, domains: string[], tagDomains: ReadonlySet<string>): Promise<{ rows: SnapRow[]; tags: Map<number, Record<string, unknown>> }> {
  const rows: SnapRow[] = [], tags = new Map<number, Record<string, unknown>>(), tagged = domains.filter(d => tagDomains.has(d));
  for (let after = 0; ;) {
    const { data, error } = await (db as unknown as Rpc).rpc("story_build_captures", { p_domains: domains, p_tag_domains: tagged, p_after: after, p_limit: 1000 });
    if (error) throw error;
    const got = (data ?? []) as (SnapRow & { tags: unknown })[];
    for (const { tags: t, ...r } of got) { rows.push(r); if (t && typeof t === "object") tags.set(r.id, t as Record<string, unknown>); }
    if (got.length < 1000) break;
    after = got[got.length - 1]!.id;
  }
  return { rows, tags };
}
export async function liveCaptures(db: Db, domains: string[], tagDomains: ReadonlySet<string>, sectorOf: ReadonlyMap<string, string>, o: { fn?: boolean } = {}): Promise<Map<string, Capture[]>> {
  const byFn = o.fn && domains.length ? await captureRowsByFn(db, domains, tagDomains).catch(() => null) : null;
  const { rows, tags } = byFn ?? await captureRowsChunked(db, domains, tagDomains);
  rows.sort((a, b) => a.id - b.id);
  const out = new Map<string, Capture[]>();
  for (const r of rows) {
    const f = r.check_fields ?? {};
    const signals = { type: { rendered: f.rendered ?? null }, color: f.color ?? null, layout: f.layout ?? null, lexicon: { h1: f.h1 ?? null }, nav: f.nav ?? null, prices: f.prices ?? null, tech: f.tech ?? null, ai_pricing: f.ai_pricing ?? null } as Record<string, unknown>;
    const c = captureOf({ id: r.id, captured_at: r.captured_at, signals, tags: tags.get(r.id) ?? null }, { page_type: r.page_type, viewport: r.viewport, sector: sectorOf.get(r.domain) ?? "" });
    const k = key(r.domain, r.page_type, r.viewport); out.set(k, [...(out.get(k) ?? []), c]);
  }
  return out;
}
async function captureRowsChunked(db: Db, domains: string[], tagDomains: ReadonlySet<string>): Promise<{ rows: SnapRow[]; tags: Map<number, Record<string, unknown>> }> {
  // Story build room · the id lists of each 25-domain group are read side by side (at most six at once), not one group after another.
  const groups = Array.from({ length: Math.ceil(domains.length / 25) }, (_, i) => domains.slice(i * 25, i * 25 + 25));
  const ids = (await (await import("./stories/load-plan")).bounded(groups, 6, async group => {
    const got: number[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from("library_snapshots").select("id").eq("source", "live").in("domain", group).order("id").range(from, from + 999);
      if (error) throw error;
      got.push(...((data ?? []) as { id: number }[]).map(r => r.id));
      if (!data || data.length < 1000) break;
    }
    return got;
  })).flat();
  const rows: SnapRow[] = [], chunks = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100));
  for (let i = 0; i < chunks.length; i += 6) // at most six requests at once
    for (const { data, error } of await Promise.all(chunks.slice(i, i + 6).map(c => db.from("library_snapshot_fields").select(SNAP).in("id", c)))) {
      if (error) throw error;
      rows.push(...((data ?? []) as unknown as SnapRow[]));
    }
  rows.sort((a, b) => a.id - b.id);
  const wantTags = rows.filter(r => tagDomains.has(r.domain) && r.page_type === "home").map(r => r.id), tags = new Map<number, Record<string, unknown>>();
  for (let i = 0; i < wantTags.length; i += 200) {
    const { data, error } = await db.from("library_tags").select("snapshot_id,tags").in("snapshot_id", wantTags.slice(i, i + 200));
    if (error) throw error;
    for (const t of (data ?? []) as { snapshot_id: number; tags: unknown }[]) if (t.tags && typeof t.tags === "object") tags.set(t.snapshot_id, t.tags as Record<string, unknown>);
  }
  return { rows, tags };
}
/** Verdicts for these live changes, judged against every stored live capture of their page and viewport. */
export async function computeChecks(db: Db, events: Ev[], /** Roadmap 3 · every library_sites row's sector, when the caller has read the table (the story build); default one read here. */ sectors?: ReadonlyMap<string, string>, o: { fn?: boolean } = {}): Promise<Map<number, Check>> {
  const live = events.filter(e => (e.source ?? "live") === "live");
  if (!live.length) return new Map();
  let sectorOf = sectors;
  if (!sectorOf) {
    const { data: sites, error } = await db.from("library_sites").select("domain,sector").in("domain", [...new Set(live.map(e => e.domain))]);
    if (error) throw error;
    sectorOf = new Map((sites ?? []).map(s => [s.domain, s.sector]));
  }
  const caps = await liveCaptures(db, [...new Set(live.map(e => e.domain))], new Set(live.filter(e => AI.has(e.type)).map(e => e.domain)), sectorOf, o);
  return new Map(live.map(e => [e.id, checkEvent(e, caps.get(key(e.domain, e.page_type, e.viewport)) ?? [])]));
}
/** 1 Dec · judge a change once: stored verdicts (marks applied, as every reader sees them) for changes judged since their last capture,
 *  computeChecks for the rest. If the stored verdicts, judged times or capture times can't be read, every change is judged (as before). */
export async function computeChecksOnce(db: Db, events: Ev[], now = Date.now(), /** The story build's own (metered) service-role client for the judged times; default the shared one. */ admin?: Db, sectors?: () => Promise<ReadonlyMap<string, string>>, /** Roadmap 3 · ask through the database functions (the story build); each read falls back to the chunked one when its function fails. */ fn = false): Promise<{ checks: Map<number, Check>; judged: number[]; reused: number; known?: ChecksNow | null }> {
  const { REJUDGE_DAYS } = await import("./judge-once"), since = new Date(now - REJUDGE_DAYS * 864e5).toISOString();
  if (fn) {
    // One function call (a request per 1,000 changes) answers the stored verdicts, their marks and the newest capture of each change's page.
    const live = events.filter(e => (e.source ?? "live") === "live"), ids = live.map(e => e.id);
    let once: Promise<ChecksNow> | null = null, known: ChecksNow | null = null;
    const all = () => (once ??= checksNow(db, ids, since));
    const r = await checksOnce(events, {
      stored: async wanted => { try { const c = await all(); known = c; return appliedChecks(c); } catch { return latestChecks(db, wanted); } },
      judged: wanted => judgedRange(wanted, admin).catch(() => judgedTimes(db, wanted, admin)),
      newest: async domains => { try { const c = await all(), out = new Map<string, string>(); for (const e of live) { const v = c.newest.get(e.id); if (v) out.set(key(e.domain, e.page_type, e.viewport), v); } return out; } catch { return newestCaptures(db, domains, since); } },
      compute: async ev => computeChecks(db, ev, sectors ? await sectors() : undefined, { fn: true }),
    }, now);
    return { ...r, known };
  }
  return checksOnce(events, { stored: ids => latestChecks(db, ids), judged: ids => judgedTimes(db, ids, admin), newest: d => newestCaptures(db, d, since), compute: async ev => computeChecks(db, ev, sectors ? await sectors() : undefined) }, now);
}
export type OnceIO<E> = { stored: (ids: number[]) => Promise<Map<number, Check>>; judged: (ids: number[]) => Promise<Map<number, string>>; newest: (domains: string[]) => Promise<Map<string, string>>; compute: (events: E[]) => Promise<Map<number, Check>> };
/** The core of computeChecksOnce with its reads injected (tests run it in memory). */
export async function checksOnce<E extends Ev>(events: E[], io: OnceIO<E>, now: number): Promise<{ checks: Map<number, Check>; judged: number[]; reused: number }> {
  const live = events.filter(e => (e.source ?? "live") === "live");
  if (!live.length) return { checks: new Map(), judged: [], reused: 0 };
  const { judgePlan } = await import("./judge-once");
  let plan: { judge: number[]; reuse: number[] } | null = null, stored = new Map<number, Check>();
  try {
    const ids = live.map(e => e.id);
    const [st, judged, newest] = await Promise.all([io.stored(ids), io.judged(ids), io.newest([...new Set(live.map(e => e.domain))])]);
    stored = st; plan = judgePlan(live, new Set(st.keys()), judged, newest, now);
  } catch { plan = null; }
  if (!plan) { const all = await io.compute(events); return { checks: all, judged: [...all.keys()], reused: 0 }; }
  const want = new Set(plan.judge), fresh = want.size ? await io.compute(live.filter(e => want.has(e.id))) : new Map<number, Check>();
  return { checks: new Map(live.map(e => [e.id, fresh.get(e.id) ?? stored.get(e.id)!])), judged: plan.judge, reused: plan.reuse.length };
}
/** Roadmap 3 · what `story_build_checks` knows of these changes: the newest stored verdict (unmarked), the stored marks, and the newest
 *  live capture of each change's page after `since` (none asked when `since` is null). One request per 1,000 changes. */
export type ChecksNow = { base: Map<number, Check>; marks: Map<number, Record<string, Mark>>; newest: Map<number, string> };
/** The starts of the 1,000-row pages that hold at most `rows` rows (none for no rows). */
export const knownPages = (rows: number): number[] => Array.from({ length: Math.ceil(Math.max(0, rows) / 1000) }, (_, i) => i * 1000);
/** How many pages of one function are asked for at once when their number is known beforehand (the host sends six requests at a time). */
export const PAGES_AT_ONCE = 4;
export async function checksNow(db: Db, ids: number[], since: string | null): Promise<ChecksNow> {
  const out: ChecksNow = { base: new Map(), marks: new Map(), newest: new Map() }, want = [...new Set(ids)];
  if (!want.length) return out;
  // 13 Dec, 5:01 pm ET: a build after a crawl computed the rebrands afresh in 7.5 s (3.3 s before the functions) and ran out of time;
  // its pages went one after another although only 16 of the six lanes' requests were ever out. The function answers one row per
  // change at most, so the number of pages is known before asking: they go up to PAGES_AT_ONCE at a time (same requests, fewer waits).
  type Row = { event_id: number; verdict: StoredVerdict | null; pass_fields: string[] | null; fields: unknown; marks: { field: string; kind: Mark["kind"]; reason: string }[] | null; newest_capture: string | null };
  const { bounded } = await import("./stories/load-plan");
  const pages = await bounded(knownPages(want.length), PAGES_AT_ONCE, async f => {
    const { data, error } = await (db as unknown as Rpc).rpc("story_build_checks", { p_ids: want, ...(since ? { p_since: since } : {}) }).order("event_id").range(f, f + 999);
    if (error) throw error;
    return (data ?? []) as Row[];
  });
  for (const rows of pages) for (const r of rows) {
    if (r.verdict != null) out.base.set(r.event_id, { verdict: r.verdict, pass: r.pass_fields ?? [], fields: (r.fields ?? {}) as Check["fields"] });
    if (Array.isArray(r.marks) && r.marks.length) out.marks.set(r.event_id, Object.fromEntries(r.marks.map(m => [m.field, { kind: m.kind, reason: m.reason }])));
    if (r.newest_capture) out.newest.set(r.event_id, r.newest_capture);
  }
  return out;
}
/** The verdicts as every reader sees them: marks applied (latestChecks). */
export const appliedChecks = (c: ChecksNow): Map<number, Check> => new Map([...c.base].map(([id, x]) => [id, applyMarks(x, c.marks.get(id) ?? {})]));
/** Judged times of these changes read by id range, 1,000 rows a request (the ids of one window are one stretch of the table). */
async function judgedRange(ids: number[], admin?: Db): Promise<Map<number, string>> {
  const out = new Map<number, string>(), want = new Set(ids);
  if (!ids.length) return out;
  let lo = Infinity, hi = -Infinity; for (const id of ids) { if (id < lo) lo = id; if (id > hi) hi = id; }
  const supabaseAdmin = admin ?? (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  for (let f = 0; ; f += 1000) {
    const { data, error } = await supabaseAdmin.from("change_judged").select("event_id,judged_at").gte("event_id", lo).lte("event_id", hi).order("event_id").range(f, f + 999);
    if (error) throw error;
    for (const r of (data ?? []) as { event_id: number; judged_at: string }[]) if (want.has(r.event_id)) out.set(r.event_id, r.judged_at);
    if (!data || data.length < 1000) break;
  }
  return out;
}
async function judgedTimes(db: Db, ids: number[], admin?: Db): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  void db; // judged times are service-role only (1 Dec security fix)
  const supabaseAdmin = admin ?? (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabaseAdmin.from("change_judged").select("event_id,judged_at").in("event_id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const r of (data ?? []) as { event_id: number; judged_at: string }[]) out.set(r.event_id, r.judged_at);
  }
  return out;
}
export async function newestCaptures(db: Db, domains: string[], since: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < domains.length; i += 200) for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("library_snapshots").select("domain,page_type,viewport,captured_at").eq("source", "live").in("domain", domains.slice(i, i + 200)).gt("captured_at", since).order("id").range(from, from + 999);
    if (error) throw error;
    for (const r of (data ?? []) as { domain: string; page_type: string; viewport: string; captured_at: string }[]) {
      const k = key(r.domain, r.page_type, r.viewport), had = out.get(k);
      if (!had || Date.parse(r.captured_at) > Date.parse(had)) out.set(k, r.captured_at);
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}
/** 1 Dec · stamp the changes this build judged with the time it began judging (a capture landing after it reads as newer) (after their verdicts are recorded), oldest first until `deadline`; a failed chunk is
 *  logged and the rest are judged again next build. Returns how many were stamped. */
export async function stampJudged(admin: Db, ids: number[], judgedAt: string, deadline: number, clock: () => number = Date.now): Promise<number> {
  const { stampChunks } = await import("./judge-once");
  let n = 0;
  for (const c of stampChunks(ids)) {
    if (clock() > deadline) break;
    const { error } = await admin.from("change_judged").upsert(c.map(event_id => ({ event_id, judged_at: judgedAt })) as never, { onConflict: "event_id" });
    if (error) { console.error("change_judged stamp failed", (error as { code?: string }).code ?? "error"); break; }
    n += c.length;
  }
  return n;
}
export type CheckRow = { event_id: number; verdict: StoredVerdict; pass_fields: string[]; fields: unknown };
type MarkRow = { event_id: number; field: string; kind: Mark["kind"]; reason: string };
/** I3 · stored marks per change (library_event_marks). */
export async function storedMarks(db: Db, ids: number[]): Promise<Map<number, Record<string, Mark>>> {
  const out = new Map<number, Record<string, Mark>>(), want = [...new Set(ids)];
  for (let i = 0; i < want.length; i += 200) {
    const { data, error } = await db.from("library_event_marks").select("event_id,field,kind,reason").in("event_id", want.slice(i, i + 200));
    if (error) throw error;
    for (const r of (data ?? []) as MarkRow[]) out.set(r.event_id, { ...(out.get(r.event_id) ?? {}), [r.field]: { kind: r.kind, reason: r.reason } });
  }
  return out;
}
async function latestBase(db: Db, ids: number[]): Promise<Map<number, Check>> {
  const out = new Map<number, Check>(), want = [...new Set(ids)];
  for (let i = 0; i < want.length; i += 200) {
    // D1b · one index probe per change (change_checks_latest_for): the DISTINCT ON view read every older copy of each check (77k rows
    // for 200 changes, 2–3.3 s), so the anonymous reader's three-second limit cut the rebrands list and it was never stored.
    const { data, error } = await db.rpc("change_checks_latest_for", { _ids: want.slice(i, i + 200) });
    if (error) throw error;
    for (const r of (data ?? []) as unknown as CheckRow[]) out.set(r.event_id, { verdict: r.verdict, pass: r.pass_fields ?? [], fields: (r.fields ?? {}) as Check["fields"] });
  }
  return out;
}
/** Newest verdict per change, with its I3 marks applied (a re-read or failed measurement is never a change). */
export async function latestChecks(db: Db, ids: number[]): Promise<Map<number, Check>> {
  const [base, marks] = await Promise.all([latestBase(db, ids), storedMarks(db, ids)]);
  return new Map([...base].map(([id, c]) => [id, applyMarks(c, marks.get(id) ?? {})]));
}
const baseOf = (c: Check): Check => c.base ?? c;
// D1 Part 3 · compared key-order-free: the stored fields come back from the database with their keys reordered, so the plain text
// compare read every verdict as changed and each story build appended ~479 identical rows (99% of change_checks by 23 Nov).
export const sameCheck = (a: Check, b: Check) => a.verdict === b.verdict && stableJson([...a.pass].sort()) === stableJson([...b.pass].sort()) && stableJson(a.fields) === stableJson(b.fields);
const same = sameCheck;
/** Append a row for each change whose unmarked verdict differs from its newest stored one, and each new mark (insert-only, never
 *  replaced); returns how many verdict rows were written. */
export async function recordChecks(admin: Db, checks: ReadonlyMap<number, Check>, /** Roadmap 3 · the stored verdicts and marks the build's load has just read (the same two reads); default they are read here. */ known?: Pick<ChecksNow, "base" | "marks"> | null): Promise<number> {
  const [have, marked] = known ? [known.base, known.marks] : await Promise.all([latestBase(admin, [...checks.keys()]), storedMarks(admin, [...checks.keys()])]);
  const rows: CheckRow[] = [...checks].map(([id, c]) => [id, baseOf(c)] as const).filter(([id, c]) => { const h = have.get(id); return !h || !same(h, c); })
    .map(([id, c]) => ({ event_id: id, verdict: c.verdict as StoredVerdict, pass_fields: c.pass, fields: c.fields }));
  for (let i = 0; i < rows.length; i += 200) { const { error } = await admin.from("change_checks").insert(rows.slice(i, i + 200) as never); if (error) throw new Error("change_checks_insert_failed"); }
  const marks: MarkRow[] = [...checks].flatMap(([id, c]) => Object.entries(c.marks ?? {}).filter(([f]) => !marked.get(id)?.[f]).map(([field, m]) => ({ event_id: id, field, kind: m.kind, reason: m.reason })));
  for (let i = 0; i < marks.length; i += 200) { const { error } = await admin.from("library_event_marks").upsert(marks.slice(i, i + 200) as never, { onConflict: "event_id,field", ignoreDuplicates: true }); if (error) throw new Error("event_marks_insert_failed"); }
  return rows.length;
}
/** Latest changes part and the Data view's unconfirmed list for changes read on a page. Fails closed (no live change) when verdicts can't be read;
 *  P2c: `failed` then says so, so a caller that keeps or stores what it builds (a count, a record) can refuse a result missing them. */
export async function checkedEvents<E extends { id: number; type: string; before?: unknown; after?: unknown; source?: string | null }>(db: Db, events: E[]) {
  try { if (import.meta.env.DEV && await (await import("./dev-late.server")).devFail("checks")) throw new Error("dev_fail"); return { ...splitChecked(events, await latestChecks(db, events.map(e => e.id))), failed: false }; }
  catch { return { tape: events.filter(e => e.source && e.source !== "live"), unconfirmed: [], rereads: [], failed: true }; }
}
