// Roadmap 3 · C1 · tables the story build reads once and hands down give the same answers as each part's own read.
import { describe, expect, it } from "vitest";
import { panelGrewAtFrom } from "../census.server";
import { fetchRealRuns, okRunRefs, runOutputIds } from "../real-runs";
import { readerRuns, realRuns } from "../run-gap";

describe("the newest panel_since from rows already read", () => {
  const rows = [
    { active: true, panel_since: "2026-11-01T10:00:00+00:00" },
    { active: true, panel_since: "2026-11-30T12:00:00.5+00:00" },
    { active: true, panel_since: "2026-11-30T12:00:00.50001+00:00" },
    { active: false, panel_since: "2026-12-05T00:00:00+00:00" },
    { active: true, panel_since: null },
  ];
  it("is the latest instant among active panel brands, as the database orders it", () => {
    expect(panelGrewAtFrom(rows)).toBe("2026-11-30T12:00:00.50001+00:00");
    expect(panelGrewAtFrom([...rows].reverse())).toBe("2026-11-30T12:00:00.50001+00:00");
  });
  it("is null when no brand is in the panel", () => { expect(panelGrewAtFrom([{ active: false, panel_since: "2026-12-05T00:00:00+00:00" }, { active: true, panel_since: null }])).toBeNull(); });
});

describe("the runs read once", () => {
  let requests = 0;
  const table = (rows: Record<string, unknown>[]) => { const q: Record<string, unknown> = {}; for (const m of ["select", "eq", "lte", "in", "order", "limit"]) q[m] = () => q; q["range"] = () => { requests++; return Promise.resolve({ data: rows, error: null }); }; q["then"] = (ok: (v: unknown) => unknown) => { requests++; return Promise.resolve({ data: rows, error: null }).then(ok); }; return q; };
  const db = { from: (t: string) => table(t === "forecast_runs" ? [{ id: 19, computed_at: "2026-12-13T09:30:00+00:00", panel_step_id: 4 }, { id: 18, computed_at: "2026-12-06T09:30:00+00:00", panel_step_id: 4 }, { id: 17, computed_at: "2026-12-05T09:30:00+00:00", panel_step_id: null }] : t === "weekly_briefs" ? [{ run_id: 19 }] : t === "chart_cards" ? [{ run_id: 18 }] : []) } as never;
  it("gives the real runs and the reader's run that two separate reads gave, in half the requests", async () => {
    requests = 0;
    const separate = await fetchRealRuns(db, { extra: [17] }), ok0 = await okRunRefs(db), reader0 = readerRuns(ok0, await fetchRealRuns(db, { runs: ok0 })), before = requests;
    requests = 0;
    const ok = await okRunRefs(db), outputs = await runOutputIds(db, ok.map(r => r.id));
    expect(realRuns(ok, outputs, [17])).toEqual(separate);
    expect(readerRuns(ok, realRuns(ok, outputs))).toEqual(reader0);
    expect(requests).toBe(4);
    expect(before).toBe(8);
  });
});
