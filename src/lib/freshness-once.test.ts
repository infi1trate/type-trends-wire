// @vitest-environment node
// 26 Dec 2026 · the freshness facts are read in one request (`freshness_facts`) with the ten present reads as the fallback. These
// tests hold the two readers to the same ten values and the same payload on the same stored rows. No network, no database.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const T = (s: string) => `2026-12-${s}+00:00`;
const tables: Record<string, Row[]> = {
  ingest_runs: [
    { job: "ingest-wire", started_at: T("26T14:45:02.052"), finished_at: T("26T14:45:09.5") },
    { job: "ingest-wire", started_at: T("26T14:30:01.9"), finished_at: T("26T14:30:07") },
    { job: "ingest-gfonts", started_at: T("26T05:00:03"), finished_at: null },
  ],
  forecast_runs: [
    { id: 1, status: "ok", computed_at: T("05T06:00:00"), panel_step_id: null },
    { id: 2, status: "ok", computed_at: T("12T06:00:00"), panel_step_id: 7 },
    { id: 3, status: "error", computed_at: T("19T06:00:00"), panel_step_id: null },
    { id: 4, status: "ok", computed_at: T("19T06:10:00"), panel_step_id: null },
  ],
  weekly_briefs: [{ run_id: 2 }],
  chart_cards: [{ run_id: 2 }, { run_id: 4 }, { run_id: 3 }],
  forecast_calls: [{ id: 1, run_id: 4 }, { id: 2, run_id: 4 }, { id: 3, run_id: 3 }],
  job_steps: [
    { job: "forecast", run_key: "4", step: "structure", position: 0, status: "done", attempts: 1, queued_at: T("19T06:10:01"), started_at: T("19T06:11:00"), finished_at: T("19T06:12:00"), lease_until: null, detail: null },
    { job: "forecast", run_key: "4", step: "designer-kit", position: 1, status: "pending", attempts: 0, queued_at: T("19T06:10:01"), started_at: null, finished_at: null, lease_until: null, detail: null },
    { job: "forecast", run_key: "2", step: "structure", position: 0, status: "done", attempts: 1, queued_at: T("12T06:00:01"), started_at: T("12T06:01:00"), finished_at: T("12T06:02:00"), lease_until: null, detail: "ok" },
  ],
  stories: [{ created_at: T("25T10:00:00") }, { created_at: T("26T09:00:00.123456") }],
  site_crops: [{ last_seen_at: T("26T03:00:00") }, { last_seen_at: T("24T03:00:00") }],
  library_snapshots: [
    { source: "live", run_id: "lib-vanguard-20261226", received_at: T("26T08:00:00") },
    { source: "live", run_id: "lib-check-20261226", received_at: T("26T12:00:00") },
    { source: "archive", run_id: "lib-vanguard-20261226b", received_at: T("26T13:00:00") },
  ],
  outside_series: [
    { run_id: "r1", captured_at: T("25T07:00:00") },
    { run_id: "r2", captured_at: T("26T07:00:00") }, { run_id: "r2", captured_at: T("26T07:00:00") },
  ],
};
const health = { ingest: { "ingest-wire": { last_run_at: T("26T14:45:02.052"), last_ok_at: T("26T14:45:02.052"), last_ok: true, failures_since_ok: 0 } }, library_check_at: T("26T12:00:00"),
  crawl_runs: [{ status: "finished", started_at: T("20T02:00:00"), finished_at: T("20T04:00:00") }], brief: { week: "2026-W52", created_at: T("21T09:00:00"), card_at: null } };
/** What `freshness_facts('lib-vanguard-')` answers for the rows above, written out by hand. */
const facts = {
  health,
  wire: { started_at: T("26T14:45:02.052"), finished_at: T("26T14:45:09.5") },
  gfonts: { started_at: T("26T05:00:03"), finished_at: null },
  producthunt: null,
  ok_runs: [{ id: 4, computed_at: T("19T06:10:00"), panel_step_id: null }, { id: 2, computed_at: T("12T06:00:00"), panel_step_id: 7 }, { id: 1, computed_at: T("05T06:00:00"), panel_step_id: null }],
  run_outputs: [2, 2, 4, 4],
  job_steps: tables["job_steps"],
  story_at: T("26T09:00:00.123456"), crop_seen_at: T("26T03:00:00"), vanguard_at: T("26T08:00:00"),
  indicators: { last_run_at: T("26T07:00:00"), points: 2 },
};

let requests = 0;
let once: () => { data: unknown; error: unknown } = () => ({ data: facts, error: null });
/** A small stand-in for the query builder: filters, orders, range/limit, an exact head count, then the rows. */
function from(table: string) {
  let rows = [...(tables[table] ?? [])], head = false, cols: string[] | null = null;
  const orders: { col: string; asc: boolean }[] = [];
  const sort = () => rows.sort((a, b) => { for (const o of orders) { const x = a[o.col] as never, y = b[o.col] as never; if (x !== y) return (x < y ? -1 : 1) * (o.asc ? 1 : -1); } return 0; });
  const q = {
    select: (c: string, o: { head?: boolean } = {}) => { head = !!o.head; cols = c === "*" ? null : c.split(","); return q; },
    eq: (c: string, v: unknown) => { rows = rows.filter(r => r[c] === v); return q; },
    in: (c: string, vs: unknown[]) => { rows = rows.filter(r => vs.includes(r[c])); return q; },
    like: (c: string, v: string) => { rows = rows.filter(r => String(r[c]).startsWith(v.replace(/%$/, ""))); return q; },
    order: (col: string, o: { ascending?: boolean } = {}) => { orders.push({ col, asc: o.ascending !== false }); return q; },
    range: (f: number, t: number) => { sort(); rows = rows.slice(f, t + 1); return q; },
    limit: (n: number) => { sort(); rows = rows.slice(0, n); return q; },
    then: (ok: (v: { data: Row[] | null; count: number | null; error: null }) => unknown, fail?: (e: unknown) => unknown) => {
      sort(); requests++;
      return Promise.resolve(head ? { data: null, count: rows.length, error: null } : { data: cols ? rows.map(r => Object.fromEntries(cols!.map(c => [c, r[c]]))) : rows, count: null, error: null }).then(ok, fail);
    },
  };
  return q;
}
const db = { from, rpc: (fn: string) => { requests++; return Promise.resolve(fn === "freshness_facts" ? once() : fn === "health_facts" ? { data: health, error: null } : { data: null, error: { message: `no ${fn}` } }); } };
vi.mock("./mcp/supabase", () => ({ supabaseAnon: () => db }));

const { readOnce, readEach, build } = await import("./freshness.server");

beforeEach(() => { requests = 0; once = () => ({ data: facts, error: null }); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-26T15:00:00Z")); });

describe("freshness facts in one request", () => {
  it("readOnce and readEach give the same ten values", async () => {
    const a = await readOnce(), b = await readEach();
    expect(a).toHaveLength(10);
    expect(a).toEqual(b);
    expect(a[4].map(r => r.id)).toEqual([2, 4]);
    expect(a[9]).toEqual({ last_run_at: T("26T07:00:00"), points: 2 });
  });
  it("readOnce sends exactly one request", async () => {
    await readOnce();
    expect(requests).toBe(1);
  });
  it("the payload built from the one request equals the payload built from the present reads, apart from now", async () => {
    const a = await build();
    expect(requests).toBe(1);
    once = () => ({ data: null, error: { message: "function not found" } });
    const b = await build();
    expect(requests).toBeGreaterThan(2);
    expect({ ...a, now: "" }).toEqual({ ...b, now: "" });
    expect(a.rows.length).toBeGreaterThan(0);
  });
  it("build falls back to the present reads when the function answers an error", async () => {
    once = () => ({ data: null, error: { message: "permission denied" } });
    const p = await build();
    expect(p.rows.length).toBeGreaterThan(0);
    expect(p.line.text).toMatch(/\S/);
    expect(requests).toBeGreaterThan(2);
  });
  it.each([["null", null], ["a string", "x"], ["an array", []], ["a number", 3]])("build falls back to the present reads when the function answers %s", async (_n, data) => {
    once = () => ({ data, error: null });
    await expect(readOnce()).rejects.toThrow();
    const p = await build();
    expect(p.rows.length).toBeGreaterThan(0);
    expect(requests).toBeGreaterThan(2);
  });
});
