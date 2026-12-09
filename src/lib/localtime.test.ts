import { describe, expect, it } from "vitest";
import { clockText, utcClock, zoneText } from "./localtime";

describe("Terminal clock times", () => {
  // 03:30 UTC on 9 Dec is still 8 Dec in New York: the local day differs from the UTC day.
  const iso = "2026-12-09T03:30:00Z";
  it("UTC text is what panels showed before", () => {
    expect(utcClock(iso, "time")).toBe("03:30");
    expect(utcClock(iso, "day-time")).toBe("9 Dec 03:30");
  });
  it("UTC zone gives the same text", () => {
    expect(clockText(iso, "time", "en-GB", "UTC")).toBe("03:30");
    expect(clockText(iso, "day-time", "en-GB", "UTC")).toBe("9 Dec 03:30");
  });
  it("New York crosses midnight back to the day before", () => {
    expect(clockText(iso, "time", "en-US", "America/New_York")).toBe("22:30");
    expect(clockText(iso, "day-time", "en-US", "America/New_York")).toBe("8 Dec 22:30");
  });
  it("names the zone once", () => {
    expect(zoneText("en-US", "America/New_York", new Date(iso))).toBe("EST");
    expect(zoneText("en-US", "UTC", new Date(iso))).toBe("UTC");
  });
  it("a locale with its own numerals still gives a clock, not NaN", () => {
    expect(clockText("2026-12-09T13:12:00Z", "day-time", "ar-EG", "Africa/Cairo")).toBe("9 Dec 15:12");
    expect(clockText("2026-12-09T13:12:00Z", "time", "fa-IR", "Asia/Tehran")).toBe("16:42");
  });
});
