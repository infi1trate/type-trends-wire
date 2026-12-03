// How often the sweep rewrites a record against how long a page will serve it. A record must fall due early enough that the
// sweep reaches it before it turns urgent (urgent records jump the queue and take the story build's turn).
import { describe, expect, it } from "vitest";
import { PAGES, PER_BRAND, SHARED, SWEEP_SOON_MS, everyOf, isUrgent, maxAgeOf } from "./records";

const HOUR = 3_600_000;
describe("record cadence", () => {
  it("every record falls due at least an hour before it turns urgent", () => {
    for (const [kind, a] of Object.entries({ ...SHARED, ...PER_BRAND, ...PAGES })) {
      expect(a.every, kind).toBeLessThanOrEqual(a.maxAge - SWEEP_SOON_MS - HOUR);
      expect(isUrgent(a.every, a.maxAge), kind).toBe(false);
    }
  });
  it("the studies, which take a whole sweep pass each, are rewritten every three hours and served for six", () => {
    for (const key of ["data-index", "data-story:which-sector-changes-its-mind"]) {
      expect(everyOf(key)).toBe(3 * HOUR);
      expect(maxAgeOf(key)).toBe(6 * HOUR);
    }
  });
});
