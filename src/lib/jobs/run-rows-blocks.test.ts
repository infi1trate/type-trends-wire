// 20 Dec 2026 · `loadRunRows` read 1,000 rows a page in id order, one page after another, and stopped at 20,000 rows. Fourteen days
// held 32,029 rows, so the health run and the desk's job lines saw nothing newer than five days ago. It now reads blocks of ids from
// the first row of the window to the newest row, six at a time.
import { describe, expect, it, vi } from "vitest";
import { loadRunRows, RUN_BLOCKS_MAX } from "./runs.server";

type Row = { id: number; at: string; job: string; phase: "start" | "finish"; start_id: number | null; ok: boolean | null; ms: number | null; note: string | null; detail?: unknown };
const NOW = Date.parse("2026-12-20T14:30:00.000Z"), DAY = 864e5;
/** `n` rows ending now, `perDay` a day, ids from `firstId` with a hole every 211th id. */
function table(n: number, perDay: number, firstId = 1): Row[] {
  const out: Row[] = []; let id = firstId;
  for (let k = 0; k < n; k++, id++) {
    if (id % 211 === 0) id++;
    const at = new Date(NOW - (n - 1 - k) * (DAY / perDay)).toISOString(), start = k % 2 === 0;
    out.push({ id, at, job: ["wire-sampler", "ai-worker", "records-refresh", "story-build"][k % 4]!, phase: start ? "start" : "finish", start_id: start ? null : id - 1, ok: start ? null : true, ms: start ? null : 1200, note: null, detail: { big: "x".repeat(40) } });
  }
  return out;
}
function fake(rows: Row[], o: { tests?: number[]; failAt?: number } = {}) {
  const log: string[] = [], track = { out: 0, most: 0 }; let n = 0;
  const from = (t: string) => {
    let cols = "*", lim = Infinity, desc = false; const f: ((r: Row) => boolean)[] = []; const said: string[] = [];
    const run = async () => {
      const me = ++n; log.push(`${t} ${said.join(" ")}`.trim()); track.out++; track.most = Math.max(track.most, track.out);
      await new Promise(r => setTimeout(r, 1)); track.out--;
      if (o.failAt === me) return { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } };
      if (t === "job_run_notes") return { data: (o.tests ?? []).map(run_id => ({ run_id })), error: null };
      const got = rows.filter(r => f.every(p => p(r))).sort((a, b) => desc ? b.id - a.id : a.id - b.id).slice(0, Math.min(lim, 1000));
      return { data: got.map(r => Object.fromEntries(cols.split(",").map(c => [c, (r as Record<string, unknown>)[c]]))), error: null };
    };
    const q: Record<string, unknown> = {
      select: (c: string) => { cols = c; return q; },
      gte: (c: keyof Row, v: string | number) => { f.push(r => (r[c] as string | number) >= v); said.push(`${c}>=${typeof v === "number" ? v : "since"}`); return q; },
      lt: (c: keyof Row, v: string | number) => { f.push(r => (r[c] as string | number) < v); said.push(`${c}<${v}`); return q; },
      eq: () => q,
      order: (_c: string, x?: { ascending?: boolean }) => { desc = x?.ascending === false; if (desc) said.push("newest"); return q; },
      limit: (k: number) => { lim = k; return q; },
      range: () => { throw new Error("no offset pages: a page at offset N walks N rows, and the old reading stopped at 20,000"); },
      then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => run().then(ok, no),
    };
    return q;
  };
  return { db: { from } as never, log, track };
}

describe("the job rows the health run and the desk read", () => {
  it("reads every row of the window, oldest first, the newest included (32,029 rows; the old reading stopped at 20,000)", async () => {
    const all = table(64_369, 2_288), since = new Date(NOW - 14 * DAY).toISOString(), want = all.filter(r => r.at >= since);
    expect(want.length).toBeGreaterThan(32_000);
    const { db, log, track } = fake(all);
    const got = await loadRunRows(db, { days: 14, now: NOW });
    expect(got.length).toBe(want.length);
    expect(got.map(r => r.id)).toEqual(want.map(r => r.id));
    expect(got.at(-1)!.at).toBe(new Date(NOW).toISOString()); // the newest row: what the old reading never reached
    expect(Object.keys(got[0]!).sort()).toEqual(["at", "id", "job", "ms", "note", "ok", "phase", "start_id"]); // never the detail
    const blocks = log.filter(l => /^job_runs id>=\d+ id<\d+ at>=since$/.test(l));
    expect(blocks.length).toBe(Math.floor((want.at(-1)!.id - want[0]!.id) / 1000) + 1);
    expect(log.length).toBe(blocks.length + 3); // the first id of the window, the newest id, the test notes
    expect(track.most).toBeLessThanOrEqual(6); expect(track.most).toBeGreaterThan(1);
  });
  it("an empty window costs the two id questions and the notes; rows marked as tests are left out", async () => {
    const old = table(500, 100).map(r => ({ ...r, at: new Date(Date.parse(r.at) - 30 * DAY).toISOString() }));
    const a = fake(old);
    expect(await loadRunRows(a.db, { days: 14, now: NOW })).toEqual([]);
    expect(a.log.length).toBe(3);
    const rows = table(2_500, 500), b = fake(rows, { tests: [rows[10]!.id, rows[2_400]!.id] });
    const got = await loadRunRows(b.db, { days: 14, now: NOW });
    expect(got.length).toBe(2_498);
    expect(got.some(r => r.id === rows[10]!.id || r.id === rows[2_400]!.id)).toBe(false);
  });
  it("a failed block fails the reading (never a short list taken for the whole)", async () => {
    await expect(loadRunRows(fake(table(9_000, 1_000), { failAt: 5 }).db, { days: 14, now: NOW })).rejects.toThrow("job_runs_read_failed");
    await expect(loadRunRows(fake(table(9_000, 1_000), { failAt: 1 }).db, { days: 14, now: NOW })).rejects.toThrow("job_runs_read_failed");
  });
  it("past the most blocks one reading takes, the newest are kept and it says so", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // few rows spread over far more ids than a reading takes: the newest ids are the ones read
      const rows = [...table(40, 1_000, 1), ...table(40, 1_000, (RUN_BLOCKS_MAX + 40) * 1000)].map((r, k) => ({ ...r, at: new Date(NOW - (80 - k) * 1000).toISOString() }));
      const { db, log } = fake(rows);
      const got = await loadRunRows(db, { days: 14, now: NOW });
      expect(log.filter(l => l.includes("id<")).length).toBe(RUN_BLOCKS_MAX);
      expect(got.map(r => r.id)).toEqual(rows.slice(40).map(r => r.id));
      expect(said).toHaveBeenCalledOnce();
    } finally { said.mockRestore(); }
  });
});
