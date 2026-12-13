// The request meter counts what a client sends and the most that were out at once (Roadmap 3: what a job's reads cost).
import { describe, it, expect } from "vitest";
import { meteredFetch, newRequestMeter, requestTarget } from "./supabase";

describe("meteredFetch", () => {
  it("counts every request, tracks the most out at once, and comes back to zero", async () => {
    const m = newRequestMeter(), gates: (() => void)[] = [];
    const inner = (() => new Promise<Response>(r => gates.push(() => r(new Response("ok"))))) as unknown as typeof fetch;
    const f = meteredFetch(m, inner);
    const first = [f("https://x/1"), f("https://x/2"), f("https://x/3")];
    expect(m).toMatchObject({ requests: 3, out: 3, most: 3 });
    gates.splice(0).forEach(g => g()); await Promise.all(first);
    expect(m.out).toBe(0);
    const later = f("https://x/4"); gates.splice(0).forEach(g => g()); await later;
    expect(m).toMatchObject({ requests: 4, out: 0, most: 3 });
  });
  it("a failed request still leaves the count of requests out correct, and the failure is passed on", async () => {
    const m = newRequestMeter(), f = meteredFetch(m, (async () => { throw new Error("down"); }) as unknown as typeof fetch);
    await expect(f("https://x")).rejects.toThrow("down");
    expect(m).toMatchObject({ requests: 1, out: 0, most: 1 });
  });
  it("counts requests by what they read", async () => {
    const m = newRequestMeter(), f = meteredFetch(m, (async () => new Response("ok")) as unknown as typeof fetch);
    await f("https://p.supabase.co/rest/v1/library_events?select=id&order=id");
    await f(new URL("https://p.supabase.co/rest/v1/library_events?select=id&offset=500"));
    await f("https://p.supabase.co/rest/v1/rpc/library_state");
    await f("https://p.supabase.co/auth/v1/user");
    expect(m.by).toEqual({ library_events: 2, "rpc:library_state": 1, other: 1 });
    expect(requestTarget({ url: "https://p.supabase.co/rest/v1/forecasts?run_id=eq.18" })).toBe("forecasts");
    expect(requestTarget(null)).toBe("other");
  });
});
