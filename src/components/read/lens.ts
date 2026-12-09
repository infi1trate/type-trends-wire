// Sector lens + mode switch hooks shared by the Read shell and the terminal chrome.
import { useCallback, useEffect } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { resolveSector, sectorStore } from "@/lib/sector-lens";
import { isDataView, objectOf, toggleHref } from "@/lib/ia";
import { readablePath } from "@/lib/path-text";

const withParam = (pathname: string, searchStr: string, hash: string, key: string, value: string | null) => {
  const sp = new URLSearchParams(searchStr.startsWith("?") ? searchStr.slice(1) : searchStr);
  if (value === null) sp.delete(key); else sp.set(key, value);
  if (key === "sector") sp.delete("page");
  const q = sp.toString();
  return `${pathname}${q ? `?${q}` : ""}${hash ? `#${hash}` : ""}`;
};
export function useLocationParts() {
  // The readable path (path-text.ts), so links and text built from it are the same on the server and in the browser.
  return useRouterState({ select: s => ({ pathname: readablePath(s.location.pathname), search: s.location.search as Record<string, unknown>, searchStr: s.location.searchStr, hash: s.location.hash }) });
}
/** The `?sector=` lens: URL first (so SSR and hydration agree), then the device's remembered choice; storage failures read as All. */
export function useSectorLens(): [string, (s: string) => void] {
  const router = useRouter(), loc = useLocationParts(), raw = loc.search["sector"], sector = resolveSector(raw);
  useEffect(() => {
    if (raw !== undefined) return;
    const stored = sectorStore().read();
    if (stored !== "all") void router.navigate({ href: withParam(loc.pathname, loc.searchStr, loc.hash, "sector", stored), replace: true, resetScroll: false });
    // Restore once per page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.pathname]);
  const set = useCallback((v: string) => {
    const s = resolveSector(v); sectorStore().write(s);
    void router.navigate({ href: withParam(loc.pathname, loc.searchStr, loc.hash, "sector", s === "all" ? null : s), resetScroll: false });
  }, [router, loc.pathname, loc.searchStr, loc.hash]);
  return [sector, set];
}
/** The sector lens in a search object, or undefined for All. */
export const lensOfSearch = (s: Record<string, unknown>) => { const v = resolveSector(s["sector"]); return v === "all" ? undefined : v; };
const scrollKey = (path: string) => `slug:read-y:${path}`;
/** U1 · going back from a Data view to its Read view returns to where the reader was; the Read body streams in, so try a few times. */
function restoreReadScroll(path: string) {
  let y = 0;
  try { y = Number(sessionStorage.getItem(scrollKey(path)) ?? 0); } catch { return; }
  if (!(y > 0)) return;
  const tryAt = (ms: number) => window.setTimeout(() => { if (document.documentElement.scrollHeight - window.innerHeight >= y - 4) window.scrollTo({ top: y }); }, ms);
  requestAnimationFrame(() => window.scrollTo({ top: Math.min(y, document.documentElement.scrollHeight) }));
  tryAt(250); tryAt(800);
}
/** Read ⇄ Terminal for the current page: same object or section in the other mode. On an object's address (U1) the switch only adds or
 *  removes `view=data`; the Read view's scroll position is kept for the way back. */
export function useModeToggle() {
  const router = useRouter(), loc = useLocationParts();
  const href = toggleHref(loc.pathname, loc.search);
  const go = useCallback(() => {
    const obj = objectOf(loc.pathname), data = isDataView(loc.pathname, loc.search);
    if (obj && !data) { try { sessionStorage.setItem(scrollKey(loc.pathname), String(Math.round(window.scrollY))); } catch { /* private mode: the way back opens at the top */ } }
    // Own this one transition so a rapid second switch can skip it without an unhandled ready rejection.
    const motion = typeof document.startViewTransition === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const navigate = () => router.navigate({ href, viewTransition: false });
    // Browsers that have view transitions but not the options form throw on it: they get the plain switch, never a dead one.
    let transition: ViewTransition | null = null;
    if (motion) { try { transition = document.startViewTransition({ update: navigate, types: ["mode"] }); } catch { transition = null; } }
    if (transition) { void transition.ready.catch(() => {}); void transition.finished.catch(() => {}); }
    void (transition ? transition.updateCallbackDone : navigate()).then(() => {
      if (obj && data) restoreReadScroll(loc.pathname);
      requestAnimationFrame(() => {
        const current = [...document.querySelectorAll<HTMLElement>('.shell-switch [aria-current="page"]')].find(a => a.getClientRects().length > 0);
        if (current) { current.focus({ preventScroll: true }); return; }
        // On phones the switch lives in the Menu sheet: focus lands on Menu and the sheet stays shut, so the new mode is not covered.
        document.querySelector<HTMLButtonElement>(".shell-menu")?.focus({ preventScroll: true });
      });
    });
  }, [router, href, loc.pathname, loc.search]);
  return { href, go };
}
