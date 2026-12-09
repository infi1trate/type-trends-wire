import { line as voiced } from "@/lib/voice";
import { Suspense, useMemo } from "react";
import { TickerTrack } from "@/components/kit/TickerTrack";
import { useQuery } from "@tanstack/react-query";
import { useHydrated } from "@tanstack/react-router";
import { typeIndexQuery } from "@/lib/data";
import { type PanelId } from "./panels";
import { sectionById, sectionOf, tabOf, tabsIn } from "@/lib/ia";
import { SpreadTicker } from "./Spread";
import { LibraryTicker } from "./Library";
import { PartBoundary } from "@/components/read/Later";

/** Current section's tabs; the existing glossary is the one Keys reference. */
/** From 768 px the button opens the keys sheet; below it there is no keyboard, so it reads Glossary and opens the glossary. */
export function TabRow({ active, onSelect, onKeys, onGlossary = onKeys }: { active: PanelId; onSelect: (p: PanelId) => void; onKeys: () => void; onGlossary?: () => void }) {
  const tabs = tabsIn(sectionOf(active)), tab = tabOf(active);
  return <div className="tk-edge flex min-h-11 items-stretch border-b border-rule bg-void">
    <div role="tablist" aria-label={`${sectionById(sectionOf(active)).label} tabs`} className="no-scrollbar flex min-w-0 flex-1 overflow-x-auto">
      {tabs.map(t => <button key={t.id} role="tab" aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} onClick={() => onSelect(t.id)}
        className={`tk-tab label min-h-11 shrink-0 ${tab === t.id ? "text-ink underline decoration-highlight decoration-2 underline-offset-4" : "text-g500 hover:text-ink"}`}>{t.label}</button>)}
    </div>
    <button type="button" data-keys-button="" className="label min-h-11 shrink-0 pl-3 text-ink hover:underline" onClick={() => (typeof window !== "undefined" && window.matchMedia?.("(max-width: 767.98px)").matches ? onGlossary() : onKeys())}><span className="max-md:hidden">Keys</span><span className="md:hidden">Glossary</span></button>
  </div>;
}

export function Ticker() {
  const hydrated = useHydrated();
  const { data } = useQuery(typeIndexQuery());
  const items = useMemo(() => {
    if (!data || data.rows.length === 0) return null;
    const movers = data.rows.filter((r) => r.delta7 !== null);
    if (data.snapshotDays < 2 || !data.hasPrior || movers.length === 0) {
      return [...data.rows]
        .sort((a, b) => a.trending_rank - b.trending_rank)
        .slice(0, 12)
        .map((r) => ({ t: r.family, d: null as number | null, extra: `TRENDING #${r.trending_rank}` }));
    }
    return [...movers]
      .sort((a, b) => b.delta7! - a.delta7!)
      .slice(0, 12)
      .map((r) => ({ t: r.family, d: r.delta7, extra: `#${r.popularity_rank}` }));
  }, [data]);

  const content = items ? (
    items.map((i) => (
      <span key={i.t} className="mr-8 inline-flex gap-2">
        <span className="font-semibold normal-case text-ink">{i.t}</span><span className="text-g500">[FONT]</span>
        {i.d !== null &&
          (i.d >= 0 ? <span className="text-positive">▲{i.d}</span> : <span className="text-g500">▼{-i.d}</span>)}
        <span className="text-g500">{i.extra}</span>
      </span>
    ))
  ) : (
    <span className="mr-8 text-g500">{voiced("terminal.chrome.1")}</span>
  );

  return (
    <div className="relative h-7 overflow-hidden border-b border-rule bg-void" aria-label="Top moving signals">
      <TickerTrack className="label h-7" duration="50s">
        {content}
        <SpreadTicker/>
        {/* L2 · the library events join the ticker after hydration: the server render no longer waits on the whole library read. */}
        {hydrated && <PartBoundary quiet><Suspense fallback={null}><LibraryTicker/></Suspense></PartBoundary>}
        {!items && content}
        {!items && content}
      </TickerTrack>
    </div>
  );
}
