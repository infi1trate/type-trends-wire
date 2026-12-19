// @vitest-environment node
// "Request a render" adds a homepage that is not queued yet only under the public queue caps, and fails closed.
import { describe, expect, it, vi } from "vitest";
import { PUBLIC_QUEUE_MAX_PENDING, PUBLIC_QUEUE_MAX_PER_DAY } from "../crawl-requests";

const state: { have: string[]; pending: number | null; day: number | null; countError: boolean; saved: { url: string }[] } = { have: [], pending: 0, day: 0, countError: false, saved: [] };
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: () => ({
  select: (_c: string, o?: { head?: boolean }) => o?.head
    ? { eq: async () => ({ count: state.pending, error: state.countError ? { message: "x" } : null }), gte: async () => ({ count: state.day, error: null }) }
    : { in: async (_k: string, urls: string[]) => ({ data: urls.filter(u => state.have.includes(u)).map(url => ({ url })), error: null }) },
  upsert: async (rows: { url: string }[]) => { state.saved.push(...rows); return { error: null }; },
}) } }));
import { queueRenders } from "./watch.server";

const reset = (p: Partial<typeof state> = {}) => Object.assign(state, { have: [], pending: 0, day: 0, countError: false, saved: [] }, p);

describe("queueRenders under the public queue caps", () => {
  it("adds new homepages while the queue has room", async () => {
    reset();
    expect(await queueRenders(["a.com", "b.com"])).toEqual(["a.com", "b.com"]);
    expect(state.saved.map(r => r.url)).toEqual(["https://a.com/", "https://b.com/"]);
  });
  it("adds nothing new once either cap is reached, and names only what is already queued", async () => {
    reset({ pending: PUBLIC_QUEUE_MAX_PENDING, have: ["https://a.com/"] });
    expect(await queueRenders(["a.com", "b.com"])).toEqual(["a.com"]);
    expect(state.saved).toEqual([]);
    reset({ day: PUBLIC_QUEUE_MAX_PER_DAY });
    expect(await queueRenders(["b.com"])).toEqual([]);
    expect(state.saved).toEqual([]);
  });
  it("fails closed when the counts cannot be read", async () => {
    reset({ pending: null }); expect(await queueRenders(["b.com"])).toEqual([]);
    reset({ countError: true }); expect(await queueRenders(["b.com"])).toEqual([]);
    expect(state.saved).toEqual([]);
  });
  it("a homepage already queued needs no room", async () => {
    reset({ pending: PUBLIC_QUEUE_MAX_PENDING, have: ["https://a.com/"] });
    expect(await queueRenders(["a.com"])).toEqual(["a.com"]);
  });
});
