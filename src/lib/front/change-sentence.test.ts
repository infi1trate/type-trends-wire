import { describe, expect, it } from "vitest";
import { changeSentence, changeStamp } from "./change-sentence";

const ev = (type: string, before: unknown, after: unknown, page_type: string | null = "home") => ({ type, before, after, page_type, summary: null }) as never;
describe("changeSentence (Pack 3: nameless, one sentence per change type)", () => {
  it("grid", () => expect(changeSentence(ev("layout_change", { grid_max_cols: 3 }, { grid_max_cols: 5 }, "product"))).toBe("Product page grid now runs to 5 columns, up from 3."));
  it("hero media", () => expect(changeSentence(ev("layout_change", { hero_media: "video" }, { hero_media: "image" }, "changelog"))).toBe("Changelog page now opens on a still picture, where it showed a video."));
  it("headline", () => expect(changeSentence(ev("message_pivot", { headline: "See the full picture of your health. Year after year." }, { headline: "See today what could happen tomorrow" }))).toBe("Homepage headline now reads “See today what could happen tomorrow”."));
  it("pricing without price lists", () => expect(changeSentence(ev("pricing_change", {}, {}, "pricing"))).toBe("Pricing page changed."));
  it("aesthetic", () => expect(changeSentence(ev("aesthetic_shift", { aesthetic: ["minimalism", "swiss_grid"] }, { aesthetic: ["corporate_polish", "minimalism"] }))).toBe("Now reads as corporate polish and minimalism; it read as minimalism and swiss grid."));
  it("unknown type still a sentence", () => expect(changeSentence(ev("whatever", {}, {}))).toBe("Homepage changed."));
  it("never a comma list or name · field", () => {
    for (const t of ["palette_shift", "type_change", "theme_flip", "layout_change", "redesign", "imagery_shift", "pricing_change", "new_surface", "stack_change", "nav_change"]) {
      const s = changeSentence(ev(t, {}, {}, "pricing")); expect(s).toMatch(/^[A-Z].*\.$/); expect(s).not.toContain(" · "); expect(s).not.toMatch(/\(.+ page\)/);
    }
  });
});
describe("changeStamp", () => {
  it("one day", () => expect(changeStamp({ detected_at: "2026-11-28T10:00:00Z" })).toEqual({ day: "28 Nov", range: null }));
  it("range goes to title only; later date shown", () => { const s = changeStamp({ detected_at: "2026-11-26T00:00:00Z", seen: { before: "2026-11-13T00:00:00Z", after: "2026-11-25T00:00:00Z" } }); expect(s.day).toBe("25 Nov"); expect(s.range).toMatch(/^between 13 and 25 Nov$/); });
});
