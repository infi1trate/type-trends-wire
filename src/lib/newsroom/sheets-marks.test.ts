// @vitest-environment node
import { describe, expect, it } from "vitest";
import { storeSheets } from "./review-pass.server";

describe("the build's sheets step reports what it did", () => {
  it("marks the list read and the number of sheets to rebuild, and writes nothing when no story waits", async () => {
    const marks: Record<string, number> = {};
    const n = await storeSheets({} as never, {} as never, Date.now() + 1000, (k, v) => { marks[k] = v; });
    expect(n).toBe(0);
    expect(marks["ids"]).toBe(0);
    expect(typeof marks["lists_ms"]).toBe("number");
    expect("built" in marks).toBe(false); // it stopped before rebuilding anything
  });
  it("runs the same without a mark", async () => {
    expect(await storeSheets({} as never, {} as never, Date.now() + 1000)).toBe(0);
  });
});
