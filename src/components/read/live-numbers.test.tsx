import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { LiveItem } from "./FrontLive";
import { FRONT_SHOWS_NUMBERS, toFront } from "@/lib/front/front";
import { st, NOW } from "@/lib/front/fixtures";

describe("live column rows", () => {
  it("print no story number on Today while FRONT_SHOWS_NUMBERS is off", () => {
    expect(FRONT_SHOWS_NUMBERS).toBe(false);
    const { container } = render(<ul><LiveItem s={toFront(st("a", { number: 48 }) as never)} now={NOW} /></ul>);
    expect(container.textContent).not.toContain("48");
  });
  it("with the switch flipped on, show the story's permanent number, linking to the story", () => {
    const s = toFront(st("a", { number: 48 }) as never);
    const { container } = render(<ul><LiveItem s={s} now={NOW} numbers /></ul>);
    const n = container.querySelector("[data-story-number]");
    expect(n?.textContent).toBe("No. 48");
    expect(n?.closest("a")?.getAttribute("href")).toBe(s.href);
  });
  it("with the switch flipped on, show a dot when a story has no number yet", () => {
    const { container } = render(<ul><LiveItem s={toFront(st("b", { number: null }) as never)} now={NOW} numbers /></ul>);
    // S1: the dot sits in the figure's place with the "No." label held invisibly, so its title lines up with numbered rows.
    expect(container.querySelector("[data-story-number] .ledger-no-fig")?.textContent).toBe("·");
    expect(container.querySelector<HTMLElement>("[data-story-number] .ledger-no-label")?.style.visibility).toBe("hidden");
  });
});
