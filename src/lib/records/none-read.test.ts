// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ row: null as null | { key: string; body: unknown; computed_at: string }, reads: 0 }));
vi.mock("../mcp/supabase", () => ({ supabaseAnon: () => ({ from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => { db.reads++; return { data: db.row, error: null }; } }; return q; } }) }));

describe("a stored “nothing” is an answer, not a missing row", () => {
  it("storedBy answers null from a young marker without computing again", async () => {
    const { storedBy } = await import("./store.server");
    db.row = { key: "digest:2026-W48", body: { none: true }, computed_at: new Date().toISOString() };
    let computed = 0;
    const issue = storedBy((w: string) => `digest:${w}`, async () => { computed++; return { v: 5 } as unknown; });
    expect(await issue("2026-W48")).toBeNull();
    expect(computed).toBe(0);
  });
  it("an old marker is computed again, like any old record; a real body is returned as it is", async () => {
    const { storedBy } = await import("./store.server");
    let computed = 0;
    db.row = { key: "digest:2026-W40", body: { none: true }, computed_at: "2026-01-01T00:00:00Z" };
    const a = storedBy((w: string) => `digest:${w}`, async () => { computed++; return null as unknown; });
    expect(await a("2026-W40")).toBeNull();
    expect(computed).toBe(1);
    db.row = { key: "digest:2026-W47", body: { v: 5, week: "2026-W47" }, computed_at: new Date().toISOString() };
    const b = storedBy((w: string) => `digest:${w}`, async () => { computed++; return null as unknown; });
    expect(await b("2026-W47")).toEqual({ v: 5, week: "2026-W47" });
    expect(computed).toBe(1);
  });
  it("a page that reads the row directly still sees no row", async () => {
    const { readRecord } = await import("./store.server");
    db.row = { key: "digest:2026-W48", body: { none: true }, computed_at: new Date().toISOString() };
    expect(await readRecord("digest:2026-W48")).toBeNull();
  });
});
