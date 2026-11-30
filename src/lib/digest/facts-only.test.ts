import { describe, expect, it } from "vitest";
import { isFactFailure } from "./writer";
describe("--facts-only freeze rule", () => {
  it("blocks on numbers, brands and quotes not on the sheet", () => {
    for (const f of ["number not on the sheet: 42", "brand not on the sheet: Acme", "quote not on the sheet: “x”", "quarter not on the sheet: Q3 2025"]) expect(isFactFailure(f)).toBe(true);
  });
  it("sets aside voice rules newer than the text", () => {
    for (const f of ["voice: tracked homepages", "voice: a quarter label in prose", "a moving share called flat: the facts give its momentum as 1.3 points a quarter"]) expect(isFactFailure(f)).toBe(false);
  });
});
