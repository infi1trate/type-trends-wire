// 21 Dec 2026 · the front page's server build is timed by part, and the times ride with the top read as a hidden marker the page
// review prints. This keeps three things true: every cold read of the build is timed, the marker is hidden, and it is only a marker.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const server = readFileSync("src/lib/front/front.server.ts", "utf8");
const view = readFileSync("src/components/read/FrontView.tsx", "utf8");
const review = readFileSync("crawler/src/review.js", "utf8");

describe("the front page says how long each part of its server build took", () => {
  it("times every part of the build from the build's start", () => {
    for (const part of ["imports", "leads", "pictures", "stories", "signals", "moving", "freshness", "series", "index", "studies", "archive", "lead_live"])
      expect(server, part).toContain(`mark("${part}", `);
    expect(server).toContain('took["total"] = Date.now() - now');
  });
  it("counts the requests the build itself sent, the most out at once, and each part's share", () => {
    expect(server).toContain("const meter = newRequestMeter(meterInScope());");            // a child: a job's own count stays whole
    expect(server).toContain("return withMeter(meter, () => buildCounted(sector, format, meter));");
    expect(server).toContain('countedPart(k, counts, f).finally(() => { took[k] = Date.now() - now; })');
    expect(server).toContain('took["reqs"] = meter.requests; took["most"] = meter.most;');
    expect(server).toContain("if (n > 0) took[`n_${k}`] = n;");
    // every timed part is handed over as a call still to be made, so its requests are counted as its own
    expect(server.match(/mark\("[a-z_]+", (?!\(\) =>)/g) ?? []).toEqual([]);
  });
  it("sends the newest build's times with the top read, with this read's own wait", () => {
    expect(server).toMatch(/const built = tookBy\.get\(lensKey\(k\)\);\s*return \{ \.\.\.top, took: built \? \{ \.\.\.built, wait: Date\.now\(\) - t0 \} : null \};/);
  });
  it("keeps no empty timers: this host's clock does not move on them (tried 22 Dec, read 0)", () => {
    expect(server).not.toContain("realTick");
    expect(server).not.toContain("real_");
  });
  it("shows a reader nothing: the marker is a hidden, empty element beside an unchanged body", () => {
    expect(view).toContain("<span hidden data-front-took={JSON.stringify(m.took)} />");
    expect(view).toContain("<FrontBody m={m} slots={laterSlots(m)} /></>");
    expect(view.match(/data-front-took/g)?.length).toBe(1);
  });
  it("the page review reads the marker as data (names and whole numbers) and prints one line", () => {
    expect(review).toContain('document.querySelector("[data-front-took]")');
    expect(review).toContain("export function partTimes(raw)");
    expect(review).toContain("server parts (ms): ${shot.took}");
  });
});
