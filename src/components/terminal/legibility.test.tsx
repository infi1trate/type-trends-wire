// @vitest-environment jsdom
// Terminal phase 2 · legibility: plain column words on screen, old CSV names in copies, the keys sheet from the one key registry.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { KEY_MAP, SECTIONS } from "@/lib/ia";
import { glossaryEntry } from "@/lib/glossary";
import { tableCells } from "@/components/dataview/CopyCsv";
import { KeysSheet } from "./KeysSheet";
import { TabRow } from "./Chrome";

const src = (p: string) => readFileSync(p, "utf8");
describe("Terminal legibility", () => {
  it("copied CSV keeps the old column names while the screen shows the new words", () => {
    document.body.innerHTML = `<table><thead><tr><th data-csv="CATi">CATEGORY<button>i</button></th><th>RANK<button>i</button></th></tr></thead><tbody><tr><td>DISPLAY</td><td>1</td></tr></tbody></table>`;
    expect(tableCells(document.querySelector("table")!)).toEqual({ head: ["CATi", "RANKi"], rows: [["DISPLAY", "1"]] });
  });
  it("renamed columns carry their old CSV names and no short label remains on screen", () => {
    const type = src("src/components/terminal/TypeIndex.tsx"), spread = src("src/components/terminal/Spread.tsx");
    for (const [label, csv] of [["CATEGORY", "CATi"], ["VARIABLE", "VFi"], ["RANK CHANGE · 7 DAYS", "POP Δ7Di"], ["TRENDING RANK", "TRNDi"], ["LAST 28 DAYS", "28Di"]]) {
      expect(type).toContain(`data-csv="${csv}"><Hd>${label}<Info`);
    }
    for (const [label, csv] of [["VANGUARD", "V%i"], ["MAINSTREAM", "M%i"], ["CURATED", "C%i"]]) expect(spread).toContain(`data-csv="${csv}"><Hd>${label}<Info`);
    expect(spread).toContain('data-csv="ΔWKi"');
    expect(type).not.toMatch(/"DISP"|>CAT<|>VF<|>TRND<|"F2 SUPPLY/);
    expect(src("src/components/terminal/Today.tsx")).not.toContain('title="TODAY"');
  });
  it("renamed glossary entries still resolve and match the new words", () => {
    expect(glossaryEntry("v-share")?.term).toBe("Vanguard share");
    expect(glossaryEntry("delta-week")?.term).toBe("Week change");
    expect(glossaryEntry("projection")?.term).toBe("In 4 quarters (range)");
    expect(glossaryEntry("pop-28d")?.term).toBe("Rank change · 28 days");
  });
  it("the keys sheet lists the seven sections from the registry, keeps old keys collapsed and closes on Esc with focus back on Keys", () => {
    const keys = vi.fn(), close = vi.fn(), gloss = vi.fn();
    const row = render(<TabRow active="type" onSelect={() => {}} onKeys={keys} />);
    const btn = row.container.querySelector<HTMLButtonElement>("[data-keys-button]")!;
    const r = render(<KeysSheet onClose={close} onGlossary={gloss} />);
    for (const s of SECTIONS) expect(r.getByRole("dialog").textContent).toContain(s.label);
    const older = r.container.querySelector("details")!;
    expect(older.open).toBe(false);
    for (const k of KEY_MAP.filter(k => k.alias)) expect(older.textContent).toContain(k.label);
    expect(document.activeElement?.textContent).toMatch(/ESC/);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
    r.unmount();
    expect(document.activeElement).toBe(btn);
  });
});
