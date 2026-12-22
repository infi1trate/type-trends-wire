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
  it("sends the newest build's times with the top read, with this read's own wait", () => {
    expect(server).toMatch(/const built = tookBy\.get\(lensKey\(k\)\);\s*return \{ \.\.\.top, took: built \? \{ \.\.\.built, \.\.\.real, wait: Date\.now\(\) - t0 \} : null \};/);
  });
  it("takes real time only where it holds no read back: after the reads are sent, and around the model on a build", () => {
    // the empty wait inside the build comes after every read has been started
    expect(server.indexOf("const readsP = Promise.all([")).toBeGreaterThan(0);
    expect(server.indexOf('await realTick(); took["real_sent"]')).toBeGreaterThan(server.indexOf('mark("studies", '));
    expect(server.indexOf('await realTick(); took["real_sent"]')).toBeLessThan(server.indexOf("= await readsP;"));
    // a model this instance already holds is answered without any wait
    expect(server).toMatch(/let m = fronts\.peek\(k\), real: Record<string, number> = \{\};\s*if \(!m\) \{/);
    expect(server.match(/realTick\(\)/g)?.length).toBe(3);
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
