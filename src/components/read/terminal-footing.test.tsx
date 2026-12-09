// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { SECTIONS, keyView, resolveKey, stepTab } from "@/lib/ia";
import { renderInRouter } from "@/test/router-harness";
import { TabRow } from "@/components/terminal/Chrome";
import { TerminalHeader, tuckTop } from "./ShellHeader";
import { ReadShell } from "./ReadShell";

const src = (p: string) => readFileSync(p, "utf8");
describe("Terminal footing", () => {
  it("shares the seven section links, one sector select and the same switch slots", async () => {
    const r = await renderInRouter(() => <TerminalHeader active="overview" onSelect={() => {}} onGlossary={() => {}} />, "/terminal?panel=overview");
    expect(r.container.querySelectorAll("header")).toHaveLength(1);
    expect(r.container.querySelectorAll('nav[aria-label="Sections"]')).toHaveLength(1);
    const bar = r.container.querySelector(".shell-sections")!;
    const links = [...bar.querySelectorAll(":scope > ul > li > a")];
    expect(links.map(a => a.getAttribute("aria-label"))).toEqual(SECTIONS.map(s => `${s.label} (${s.key})`));
    expect(links.map(a => a.getAttribute("href"))).toEqual(SECTIONS.map(s => `/terminal?panel=${s.terminal}`));
    expect(links.filter(a => a.getAttribute("aria-current") === "page").map(a => a.getAttribute("aria-label"))).toEqual(["Signals (F2)"]);
    expect(bar.querySelectorAll('[aria-hidden="true"].shell-key-hint')).toHaveLength(7);
    expect(r.container.querySelectorAll('select[aria-label="Sector"]')).toHaveLength(1);
    expect(r.container.querySelectorAll('.shell-nav > span > [role="group"][aria-label="Mode"]')).toHaveLength(1);
    const terminalSwitch = r.container.querySelector('.shell-nav > span > .shell-switch')!;
    expect([...terminalSwitch.children].map(a => [a.textContent, a.getAttribute("aria-current")])).toEqual([["Read", null], ["Terminal", "page"]]);
    r.unmount();
    const read = await renderInRouter(() => <ReadShell label="Signals"><p>panel</p></ReadShell>, "/signals");
    const readSwitch = read.container.querySelector('.shell-nav > span > .shell-switch')!;
    expect([...readSwitch.children].map(a => [a.textContent, a.getAttribute("aria-current")])).toEqual([["Read", "page"], ["Terminal", null]]);
    expect(readSwitch.previousElementSibling?.className).toBe(terminalSwitch.previousElementSibling?.className);
    expect(readSwitch.nextElementSibling?.className).toBe(terminalSwitch.nextElementSibling?.className);
  });
  it("sheet links select the terminal tab and close the disclosure", async () => {
    const select = vi.fn();
    const r = await renderInRouter(() => <TerminalHeader active="overview" onSelect={select} onGlossary={() => {}} />, "/terminal?panel=overview");
    const menu = r.container.querySelector<HTMLButtonElement>(".shell-menu")!;
    fireEvent.click(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(r.container.querySelector('#shell-sheet a[aria-label="Brands (F3)"]')!);
    expect(select).toHaveBeenCalledWith("library");
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    // Modified clicks stay real links, rather than changing the current panel.
    const tools = r.container.querySelector('.shell-sections a[aria-label="Tools (F7)"]')!;
    tools.addEventListener("click", e => e.preventDefault(), { once: true });
    fireEvent.click(tools, { ctrlKey: true });
    expect(select).toHaveBeenCalledTimes(1);
  });
  it("TabRow has only roving tabs and Keys, not a second lens or mode control", () => {
    const keys = vi.fn(), select = vi.fn();
    const r = render(<TabRow active="type" onSelect={select} onKeys={keys} />);
    expect(r.container.querySelectorAll('select, a, [role="group"]')).toHaveLength(0);
    expect(r.container.textContent).not.toMatch(/READ ⇄|SHOWING|←|SECTOR/);
    expect(r.getByRole("tab", { name: "TYPE" }).tabIndex).toBe(0);
    expect(r.getByRole("tab", { name: "COLOR" }).tabIndex).toBe(-1);
    fireEvent.click(r.getByRole("tab", { name: "COLOR" }));
    expect(select).toHaveBeenCalledWith("color");
    fireEvent.click(r.getByRole("button", { name: /^Keys/ }));
    expect(keys).toHaveBeenCalledOnce();
  });
  it("both terminal consumers use the shared header and no fixed phone keys", () => {
    const terminal = src("src/routes/terminal.tsx"), data = src("src/components/dataview/DataShell.tsx");
    for (const s of [terminal, data]) {
      expect(s).toContain("<TerminalHeader");
      expect(s).not.toMatch(/MobileKeys|TopBar|pb-11/);
    }
    expect(src("src/components/terminal/Chrome.tsx")).not.toMatch(/MobileKeys|READ ⇄|SHOWING/);
    expect(terminal.indexOf("Skip to the panel")).toBeLessThan(terminal.indexOf("<TerminalHeader"));
    expect(terminal).toContain("md:h-dvh md:overflow-hidden");
    expect(terminal).toContain("md:overflow-y-auto");
  });
  it("the sticky block tucks the wordmark band away: only the row under it stays on a scrolled phone", () => {
    expect(tuckTop(125)).toBe("-125px");
    expect(tuckTop(88.4)).toBe("-88px");
    expect(tuckTop(0)).toBe("0px");
    expect(tuckTop(-3)).toBe("0px");
    const terminal = src("src/routes/terminal.tsx");
    expect(terminal).toContain("stick = useMastheadTuck()");
    expect(terminal).toContain('<div ref={stick} className="sticky top-0 z-30 shrink-0">');
  });
  it("keeps F1–F7, mode, tab, console and glossary key targets", () => {
    for (const s of SECTIONS) expect(keyView(resolveKey(s.key)!)).toBe(s.terminal);
    for (const [key, action] of [["`", "mode"], ["[", "prev-tab"], ["]", "next-tab"], ["ArrowLeft", "prev-tab"], ["ArrowRight", "next-tab"], ["/", "console"], ["?", "glossary"]]) {
      expect(resolveKey(key!)?.target).toEqual({ action });
    }
    expect(stepTab("type", 1)).toBe("color");
    expect(stepTab("type", -1)).toBe("overview");
  });
});
