// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { NONE_BODY, isNoneBody, presentRow, storedBody } from "./records";

const db = vi.hoisted(() => ({ rows: [] as { key: string; body: unknown; body_hash: string; bytes: number }[] }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: () => {
  const q = { select: () => q, update: () => q, in: () => Promise.resolve({ data: [], error: null }),
    upsert: (r: typeof db.rows) => { if (r.some(x => x.body == null)) return Promise.resolve({ data: null, error: { code: "23502" } }); db.rows.push(...r); return Promise.resolve({ data: null, error: null }); } };
  return q;
} } }));

describe("a record whose computation answered nothing", () => {
  it("is stored as the marker, never as NULL (the column refuses NULL and the old body stayed up)", async () => {
    const { writeRecords } = await import("./store.server");
    db.rows = [];
    // A finished week with no Digest issue computes null; it shared a batch with a real page.
    expect(await writeRecords([{ key: "digest:2026-W48", body: null, source: "wire" }, { key: "collections", body: { a: 1 }, source: "wire" }])).toEqual(["digest:2026-W48", "collections"]);
    expect(db.rows.find(r => r.key === "digest:2026-W48")!.body).toEqual(NONE_BODY);
    expect(db.rows.find(r => r.key === "collections")!.body).toEqual({ a: 1 });
    expect(db.rows.every(r => r.bytes > 0 && r.body_hash.length === 64)).toBe(true);
  });
  it("reads as no row, so a reader gets the live answer (nothing) and never the marker", () => {
    expect(presentRow({ key: "digest:2026-W48", body: { none: true }, computed_at: "2026-12-01T00:00:00Z" })).toBeNull();
    const real = { key: "collections", body: { none: true, more: 1 }, computed_at: "2026-12-01T00:00:00Z" };
    expect(presentRow(real)).toBe(real);
    expect(presentRow(null)).toBeNull();
  });
  it("only the exact marker counts", () => {
    expect(isNoneBody(NONE_BODY)).toBe(true);
    for (const b of [null, undefined, {}, [], { none: false }, { none: true, v: 5 }, "none", 0]) expect(isNoneBody(b)).toBe(false);
    expect(storedBody(null)).toEqual(NONE_BODY);
    expect(storedBody(undefined)).toEqual(NONE_BODY);
    expect(storedBody({ v: 5 })).toEqual({ v: 5 });
    expect(storedBody(0)).toBe(0);
  });
});
