import { KeyNav } from "@/components/a4/KeyNav";
// Read owns the page, lens note, print frame and overlays; ShellHeader owns the unchanged masthead, nav and Menu sheet.
import { PrintFrame, PrintMark } from "./PrintFrame";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "@tanstack/react-router";
import { readBarOf, readKeyHref, type SectionId } from "@/lib/ia";
import { lensLine } from "@/lib/shell";
import { sectorName } from "@/lib/labels";
import { Glossary } from "@/components/terminal/Glossary";
// 22 Dec 2026 · the methodology panel is loaded when a reader opens it, not with every Read page. Its text is assembled at load from
// the rulebooks themselves (the MCP's methodology, the ledger, the tiers, the story rules, and through those the story engine's
// candidates and the writer): about 110 ms of the 280 ms of code a fresh server loaded before any Read page, and the same code in
// every reader's browser. The panel is only ever opened by a reader's action (state set in an effect or a click), never drawn by
// the server, so nothing a reader sees on arrival changes.
const Methodology = lazy(() => import("@/components/terminal/Methodology").then(m => ({ default: m.Methodology })));
import { useLocationParts, useModeToggle, useSectorLens } from "./lens";
import { ShellHeader } from "./ShellHeader";

/** `fixedSector`: the page is about one sector (a sector report); the lens shows it and changing it moves to that sector's page. */
/** `dateline`: the front page's date and clock beside the wordmark; `segmented`: show the Read / Terminal switch as a two-part control. */
type Props = { children: ReactNode; label: string; section?: SectionId | null; lens?: boolean; note?: string | null; sub?: ReactNode; fixedSector?: { value: string; onChange: (s: string) => void } | undefined; dateline?: ReactNode; segmented?: boolean | undefined };

const pad2 = (n: number) => String(n).padStart(2, "0");
/** The red live dot with the UTC time. Client clock only (the server renders "UTC" alone, so hydration always matches). */
export function ShellClock() {
  const [t, setT] = useState<number | null>(null);
  useEffect(() => { setT(Date.now()); const id = window.setInterval(() => setT(Date.now()), 15_000); return () => window.clearInterval(id); }, []);
  const d = t === null ? null : new Date(t);
  return <span className="shell-item inline-flex min-h-11 items-center gap-2" data-shell-clock="">
    <span className="shell-dot tk-tick-dot" aria-hidden="true" />
    <span>{d ? <time dateTime={d.toISOString()}>{pad2(d.getUTCHours())}:{pad2(d.getUTCMinutes())} UTC</time> : "UTC"}</span>
  </span>;
}

// P1 · shell first: a route draws the shell at once and the page's full view arrives later inside it. A view's own shell then
// renders only its children (no second bar); its lens note, which may depend on the data, is handed up to the shell already drawn.
const ShellCtx = createContext<null | { setNote: (n: string | null | undefined) => void }>(null);
export function ReadShell(p: Props) {
  return useContext(ShellCtx) ? <ShellInside note={p.note}>{p.children}</ShellInside> : <ReadShellFrame {...p} />;
}
function ShellInside({ note, children }: { note?: string | null | undefined; children: ReactNode }) {
  const outer = useContext(ShellCtx)!;
  useEffect(() => { if (note === undefined) return; outer.setNote(note); return () => outer.setNote(undefined); }, [note, outer]);
  return <>{children}</>;
}
function ReadShellFrame({ children, label, section, lens = false, note: ownNote = null, sub, fixedSector, dateline }: Props) {
  const [handed, setHanded] = useState<string | null | undefined>(undefined), note = ownNote ?? handed ?? null;
  const ctx = useRef({ setNote: (n: string | null | undefined) => setHanded(n) }).current;
  const loc = useLocationParts();
  // The bar lights up by address (Studies and the explainer pages have their own item); a page that names its section keeps it.
  const barActive = section === null ? null : loc.pathname.startsWith("/data") ? "studies" : section === undefined ? readBarOf(loc.pathname) : section === "live" ? "today" : section;
  const [lensSector, setLensSector] = useSectorLens(), mode = useModeToggle(), router = useRouter();
  const sector = fixedSector?.value ?? lensSector, setSector = fixedSector?.onChange ?? setLensSector;
  const [open, setOpen] = useState(false), [overlay, setOverlay] = useState<null | "glossary" | "method">(null), [anchor, setAnchor] = useState<string | null>(null);
  const close = useCallback(() => { setOverlay(null); setAnchor(null); if (/^#[mg]-/.test(window.location.hash)) history.replaceState(history.state, "", window.location.pathname + window.location.search); }, []);
  // "#g-<id>" opens the glossary and "#m-<section>" the methodology, in Read mode too.
  useEffect(() => {
    const on = () => { const h = decodeURIComponent(window.location.hash.slice(1)); if (h.startsWith("m-")) { setAnchor(h); setOverlay("method"); } else if (h.startsWith("g-")) { setAnchor(h); setOverlay("glossary"); } };
    on(); window.addEventListener("hashchange", on); return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (e.key === "Escape") { close(); setOpen(false); return; }
      if (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
      if (e.key === "`") { e.preventDefault(); mode.go(); }
      // A4 · "?" opens the keys panel (KeyNav); the glossary stays in More.
      // U3 · the terminal's keys in Read: 1–7 open the seven sections, / goes to search (the page's own search field, else the directory's).
      else { const href = readKeyHref(e.key, !!document.querySelector('input[type="search"]')); if (href === "focus-search") { e.preventDefault(); document.querySelector<HTMLInputElement>('input[type="search"]')?.focus(); } else if (href) { e.preventDefault(); const search = e.key === "/"; void router.navigate({ href }).then(() => { if (search) requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[type="search"]')?.focus()); }); } }
    };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [mode, close, router]);
  const line = lensLine({ sector, sectorName: sectorName(sector), filtered: lens || !!fixedSector, note });
  return <>
    <div className="digest">
      <a href="#ed-main" className="sr-only focus:not-sr-only">Skip to the content</a>
      {/* The chrome: one ink slab bar. Below 1280 px, whatever does not fit opens from one Menu button in a sheet. */}
      <ShellHeader barActive={barActive} sector={sector} setSector={setSector} open={open} setOpen={setOpen} openGlossary={() => { setOpen(false); setOverlay("glossary"); }} dateline={dateline} />
      {/* One line under the bar: the lens note (only when a sector is chosen), freshness (truncating) and the sector select. */}
      {line && <div className="ed-wrap no-print" data-shell-row="sub"><span className="shell-fresh block truncate" aria-live="polite" title={line} data-lens-line="">{line}</span></div>}
      {sub}
      <PrintMark />
      <main id="ed-main" aria-label={label}><ShellCtx.Provider value={ctx}>{children}</ShellCtx.Provider></main>
      <KeyNav />
      <PrintFrame path={loc.pathname} />
    </div>
    {/* Glossary and methodology are terminal-density overlays: they keep the dark mode on Read pages. */}
    <div data-mode="dark" className="contents">
      {overlay === "glossary" && <Glossary onClose={close} focus={anchor} />}
      {overlay === "method" && <Suspense fallback={null}><Methodology onClose={close} focus={anchor} /></Suspense>}
    </div>
  </>;
}
