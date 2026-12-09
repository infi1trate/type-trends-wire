// Shared paper header. Read's element order and classes are preserved verbatim.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { MORE_LABEL, MORE_MENU, READ_BAR, isDataView, readSectionOf, sectionById, sectionOf, type ViewId } from "@/lib/ia";
import { LENS_SECTORS } from "@/lib/sector-lens";
import { type BarItem } from "@/lib/shell";
import { sectorName } from "@/lib/labels";
import { GATE_ENABLED } from "@/lib/gate";
import { useLocationParts, useModeToggle, useSectorLens } from "./lens";
import { FreshnessLine } from "./Freshness";
import { BRAND_NAME } from "@/lib/brand";
import { Nameplate } from "@/components/brand/Motion";

/** One bar item (U3: the seven sections in ia.ts order; lib/ia.ts READ_BAR). Addresses are the sections' own. */
function BarLink({ b, active, onGo, terminal }: { b: (typeof READ_BAR)[number]; active: boolean; onGo: () => void; terminal?: HeaderProps["terminal"] }) {
  const cls = "inline-flex min-h-11 items-center";
  const aria = active ? ({ "aria-current": "page" } as const) : {};
  if (terminal) {
    const section = sectionById(b.id === "today" ? "live" : b.id);
    return <Link to="/terminal" search={{ panel: section.terminal, ...(terminal.sector ? { sector: terminal.sector } : {}) }} className={`${cls} shell-terminal-section`} activeOptions={{ exact: true }} activeProps={{ className: "" }} aria-keyshortcuts={section.key} aria-label={`${section.label} (${section.key})`} title={`${section.label} (${section.key})`} onClick={e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault(); terminal.onSelect(section.terminal); onGo();
    }} {...aria}><span className="shell-key-hint" aria-hidden="true">{section.key}</span>{b.label}</Link>;
  }
  switch (b.id) {
    case "today": return <Link to="/" className={cls} onClick={onGo} {...aria}>{b.label}</Link>;
    case "signals": return <Link to="/signals" className={cls} onClick={onGo} {...aria}>{b.label}</Link>;
    case "brands": return <Link to="/brands" className={cls} onClick={onGo} {...aria}>{b.label}</Link>;
    case "patterns": return <Link to="/patterns" className={cls} onClick={onGo} {...aria}>{b.label}</Link>;
    case "studies": return <Link to="/data" className={cls} onClick={onGo} {...aria}>{b.label}</Link>;
    case "digest": return <Link to="/digest" className={cls} onClick={onGo} {...aria}>{b.label}</Link>;
    case "tools": return <Link to="/tools" className={cls} onClick={onGo} {...aria}>{b.label}</Link>;
  }
}
/** One More item: a page link, the RSS feed, or the glossary overlay. */
function MoreLink({ m, current, onGo, onGlossary, terminal }: { m: (typeof MORE_MENU)[number]; current: boolean; onGo: () => void; onGlossary: () => void; terminal?: HeaderProps["terminal"] }) {
  const cls = "inline-flex min-h-11 items-center";
  const aria = current ? ({ "aria-current": "page" } as const) : {};
  switch (m.id) {
    case "tools": return terminal ? <BarLink b={READ_BAR.find(b => b.id === "tools")!} active={current} onGo={onGo} terminal={terminal} /> : <Link to="/tools" className={cls} onClick={onGo} {...aria}>{m.label}</Link>;
    case "glossary": return <button type="button" className={`${cls} cursor-pointer`} onClick={() => { onGo(); onGlossary(); }} aria-label="Open the glossary (?)">{m.label}</button>;
    case "story-rules": return <Link to="/what-we-show" hash="ed-w-story" className={cls} onClick={onGo}>{m.label}</Link>;
    case "what-we-show": return <Link to="/what-we-show" className={cls} onClick={onGo} {...aria}>{m.label}</Link>;
    case "rss": return <a href={m.href ?? "/morning/rss.xml"} className={cls} onClick={onGo}>{m.label}</a>;
  }
}
const moreCurrent = (id: string, path: string) => (id === "tools" && readSectionOf(path) === "tools") || (id === "what-we-show" && path === "/what-we-show");
/** U3 · the bar's More list (from 1024 px) leaves out what the bar already holds (Tools); the Menu sheet's More list keeps it. */
const BAR_MORE = MORE_MENU.filter(m => !m.narrow), SHEET_BAR = READ_BAR.filter(b => !b.wide);
/** More in the bar (from 1024 px): one button opening a short list on the ink slab. A disclosure, not a trap: Escape closes it and
 *  returns focus to the button, and it closes when focus or a click leaves it. */
function MoreMenu({ active, path, onGlossary }: { active: boolean; path: string; onGlossary: () => void }) {
  const [open, setOpen] = useState(false), wrap = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: Event) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("focusin", out); document.addEventListener("pointerdown", out);
    return () => { document.removeEventListener("focusin", out); document.removeEventListener("pointerdown", out); };
  }, [open]);
  const onKey = (e: React.KeyboardEvent) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
  return <div ref={wrap} className="relative" onKeyDown={onKey} data-shell-more="">
    <button ref={btn} type="button" className="inline-flex min-h-11 cursor-pointer items-center gap-1" aria-expanded={open} aria-controls="shell-more" data-current={active ? "" : undefined} onClick={() => setOpen(o => !o)}>
      {MORE_LABEL}<span aria-hidden="true">{open ? "▴" : "▾"}</span>
    </button>
    <ul id="shell-more" hidden={!open} className="c-slab shell-more absolute left-0 top-full z-50 grid min-w-[15rem] px-4 py-2" data-container="slab">
      {BAR_MORE.map(m => <li key={m.id}><MoreLink m={m} current={moreCurrent(m.id, path)} onGo={() => setOpen(false)} onGlossary={onGlossary} /></li>)}
    </ul>
  </div>;
}
/** The nameplate's date is the reader's own day (set in the browser after load): at 7 pm in New York a UTC date already read tomorrow. */
function ShellDate() {
  const [date, setDate] = useState<Date | null>(null);
  useEffect(() => { setDate(new Date()); }, []);
  return <p className="ed-kicker masthead-date">{date ? <time dateTime={`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`}>{date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</time> : <span aria-hidden="true">\u00a0</span>}</p>;
}

/** Tailwind classes for an item that sits in the bar from its breakpoint up (and in the Menu sheet below it). */
const INLINE_CLS: Record<BarItem, string> = { switch: "max-md:hidden", sections: "max-lg:hidden", lock: "max-lg:hidden" };
const SHEET_CLS: Record<BarItem, string> = { switch: "md:hidden", sections: "lg:hidden", lock: "lg:hidden" };


type HeaderProps = {
  barActive: string | null;
  sector: string;
  setSector: (s: string) => void;
  open: boolean;
  setOpen: (open: boolean | ((open: boolean) => boolean)) => void;
  openGlossary: () => void;
  dateline?: ReactNode;
  terminal?: { active: ViewId; onSelect: (v: ViewId) => void; sector?: string };
};
export function ShellHeader({ barActive, sector, setSector, open, setOpen, openGlossary, dateline, terminal }: HeaderProps) {
  const loc = useLocationParts(), mode = useModeToggle();
  // The Menu sheet is a disclosure, not a trap: Tab can leave it, and it closes when focus leaves the bar; Escape closes it and returns focus to Menu.
  const menuRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: FocusEvent) => { if (!(e.target as HTMLElement).closest?.(".shell-top")) setOpen(false); };
    document.addEventListener("focusin", out); return () => document.removeEventListener("focusin", out);
  }, [open]);
  useEffect(() => {
    if (!terminal || !open) return;
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); menuRef.current?.focus(); } };
    window.addEventListener("keydown", escape); return () => window.removeEventListener("keydown", escape);
  }, [terminal, open, setOpen]);
  const onBarKey = (e: React.KeyboardEvent) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); menuRef.current?.focus(); } };
  const today = !terminal && loc.pathname === "/";
  const home = <Link to="/" className="inline-flex min-h-11 shrink-0 items-center" aria-label={`${BRAND_NAME}, the front page`}><Nameplate today={today} /></Link>;
  const go = (e: React.MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); mode.go(); };

  const SectionNav = terminal ? "div" : "nav";
  const bar = <SectionNav {...(!terminal ? { "aria-label": "Sections" } : open ? { "aria-hidden": true, inert: true } : {})} className={`shell-sections min-w-0 flex-1 ${INLINE_CLS.sections}`}><ul className="no-scrollbar flex flex-row gap-x-5 overflow-x-auto">
    {READ_BAR.map(b => <li key={b.id}><BarLink b={b} active={barActive === b.id} onGo={() => setOpen(false)} {...(terminal ? { terminal: { ...terminal, ...(sector !== "all" ? { sector } : {}) } } : {})} /></li>)}
    <li><MoreMenu active={barActive === "more"} path={loc.pathname} onGlossary={openGlossary} /></li>
  </ul></SectionNav>;
  // Below 1024 px: the same items in the same order in the Menu sheet, More's list under its own label.
  const sheetNav = <SectionNav {...(!terminal ? { "aria-label": "Sections" } : {})} className={SHEET_CLS.sections}>
    <ul className="grid grid-cols-2 gap-x-6 sm:grid-cols-3">{SHEET_BAR.map(b => <li key={b.id}><BarLink b={b} active={barActive === b.id} onGo={() => setOpen(false)} {...(terminal ? { terminal: { ...terminal, ...(sector !== "all" ? { sector } : {}) } } : {})} /></li>)}</ul>
    <p className="shell-item mt-3" id="shell-sheet-more">{MORE_LABEL}</p>
    <ul className="grid grid-cols-2 gap-x-6 sm:grid-cols-3" aria-labelledby="shell-sheet-more">{MORE_MENU.map(m => <li key={m.id}><MoreLink m={m} current={terminal && m.id === "tools" ? barActive === "tools" : moreCurrent(m.id, loc.pathname)} onGo={() => setOpen(false)} onGlossary={openGlossary} {...(terminal ? { terminal: { ...terminal, ...(sector !== "all" ? { sector } : {}) } } : {})} /></li>)}</ul>
  </SectionNav>;
  // A page with its own Data view at the same address (?view=data) marks Terminal as current while it is shown.
  const dataView = !!terminal || (loc.pathname === "/signals/leading" && loc.search["view"] === "data") || isDataView(loc.pathname, loc.search);
  const modeSwitch = (cls: string) => <span role="group" aria-label="Mode" className={`shell-switch ${cls}`}>{dataView
    ? <><a href={mode.href} onClick={go} title="Switch to the Read view (`)">Read</a><a href={terminal ? `${loc.pathname}${loc.searchStr}` : `${loc.pathname}?view=data`} aria-current="page">Terminal</a></>
    : <><a href={loc.pathname} aria-current="page">Read</a><a href={mode.href} onClick={go} title="Switch to Terminal mode (`)">Terminal</a></>}</span>;
  const lock = (cls: string) => GATE_ENABLED ? <form method="post" action="/lock" className={`contents`}><button type="submit" className={`inline-flex min-h-11 cursor-pointer items-center ${cls}`}>Lock</button></form> : null;
  const navRows = <>
        <div className="ed-wrap shell-nav flex flex-nowrap items-center gap-x-5 py-1">
          {bar}
          <span className="ml-auto flex shrink-0 items-center gap-x-4">
            <label className="shell-sector flex shrink-0 items-center gap-2">
              <span className="ed-kicker max-xl:sr-only">Sector</span>
              <select value={sector} onChange={e => setSector(e.target.value)} className="ed-data min-h-11 max-w-[11rem] bg-transparent px-2" aria-label="Sector">
                {LENS_SECTORS.map(s => <option key={s} value={s}>{sectorName(s)}</option>)}
              </select>
            </label>
            {modeSwitch(INLINE_CLS.switch)}
            {lock(INLINE_CLS.lock)}
            <button ref={menuRef} type="button" className="shell-menu inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center px-2 lg:hidden" aria-expanded={open} aria-controls="shell-sheet" onClick={() => setOpen(o => !o)}>{open ? "Close" : "Menu"}</button>
          </span>
        </div>
        <div id="shell-sheet" hidden={!open} className="shell-sheet lg:hidden" data-shell-sheet="">
          <div className="ed-wrap shell-nav grid gap-y-3 pb-4 pt-2">
            {sheetNav}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">{modeSwitch(SHEET_CLS.switch)}{lock(SHEET_CLS.lock)}</div>
          </div>
        </div>
  </>;
  return (
      <header className="shell-top no-print" data-shell-row="bar" onKeyDown={onBarKey}>
        <div className={`ed-wrap masthead ${today ? "masthead-today" : ""}`}>
          {home}
          <div className="masthead-meta">
            {today && <ShellDate />}
            {dateline}
            <FreshnessLine />
          </div>
        </div>
        {terminal ? <nav aria-label="Sections" className="contents">{navRows}</nav> : navRows}
      </header>
  );
}
/** Where a sticky block that begins with the masthead should stick: the masthead's own height above the top edge, so the wordmark band
 *  scrolls away and the row under it (Sector, the switch, Menu) is what stays. Read's header is not sticky at all; on a phone a whole
 *  sticky header took about a third of the screen. */
export const tuckTop = (mastheadHeight: number) => `${-Math.max(0, Math.round(mastheadHeight))}px`;
/** Keeps a sticky block tucked by its masthead's height as that height changes (fonts, width, the freshness line wrapping). */
export function useMastheadTuck() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current, mast = el?.querySelector<HTMLElement>(".masthead");
    if (!el || !mast) return;
    // Phones: the part of the sticky block that stays in view, so table header rows can stick just under it (--tk-stuck).
    const set = () => { el.style.top = tuckTop(mast.offsetHeight); document.documentElement.style.setProperty("--tk-stuck", `${Math.max(0, Math.round(el.offsetHeight - mast.offsetHeight))}px`); };
    set();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(set);
    ro?.observe(mast); ro?.observe(el); window.addEventListener("resize", set);
    return () => { ro?.disconnect(); window.removeEventListener("resize", set); document.documentElement.style.removeProperty("--tk-stuck"); };
  }, []);
  return ref;
}
/** The wrapper scopes only the header to Read's light tokens; panels remain dark. */
export function TerminalHeader({ active, onSelect, onGlossary }: { active: ViewId; onSelect: (v: ViewId) => void; onGlossary: () => void }) {
  const [open, setOpen] = useState(false), [sector, setSector] = useSectorLens();
  return <div className="digest terminal-shell" data-mode="light">
    <ShellHeader barActive={sectionOf(active) === "live" ? "today" : sectionOf(active)} sector={sector} setSector={setSector} open={open} setOpen={setOpen} openGlossary={() => { setOpen(false); onGlossary(); }} terminal={{ active, onSelect }} />
  </div>;
}
