// The request meter counts what a client sends and the most that were out at once (Roadmap 3: what a job's reads cost).
import { describe, it, expect } from "vitest";
import { meterDetail, meteredFetch, newRequestMeter, requestTarget } from "./supabase";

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
  it("keeps the milliseconds per target, the slowest request and the last one, and a build's meter counts what its load's meter counts", async () => {
    const build = newRequestMeter(), load = newRequestMeter(build);
    let now = 0; const clock = () => now;
    const slow = (ms: number) => (async () => { now += ms; return new Response("ok"); }) as unknown as typeof fetch;
    await meteredFetch(load, slow(300), clock)("https://p.supabase.co/rest/v1/library_tags?x=1");
    await meteredFetch(load, slow(100), clock)("https://p.supabase.co/rest/v1/library_tags?x=2");
    await meteredFetch(build, slow(2000), clock)("https://p.supabase.co/rest/v1/stories?select=id");
    expect(load).toMatchObject({ requests: 2, by: { library_tags: 2 }, ms: { library_tags: 400 }, slowest: { target: "library_tags", ms: 300 }, last: { target: "library_tags", ms: 100 } });
    expect(build).toMatchObject({ requests: 3, out: 0, by: { library_tags: 2, stories: 1 }, ms: { library_tags: 400, stories: 2000 }, slowest: { target: "stories", ms: 2000 }, last: { target: "stories", ms: 2000 } });
    expect(meterDetail(build)).toEqual({ build_requests: 3, build_most_at_once: 1, all_req_library_tags: 2, all_req_stories: 1, req_ms_library_tags: 400, req_ms_stories: 2000, req_slowest: "stories", req_slowest_ms: 2000 });
    expect(meterDetail(newRequestMeter())).toEqual({ build_requests: 0, build_most_at_once: 0 });
  });
});
