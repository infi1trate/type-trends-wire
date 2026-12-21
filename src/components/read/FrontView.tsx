import { line as voiced } from "@/lib/voice";
// `/` — Today, the front page. Renders the pure front model (src/lib/front/front.ts) and nothing else; the live column and Moving now
// refresh from /front.json without a reload. Composition A (brand/README.md, "Layout moves"), Steady density: a date and state line
// pinned left and right; ONE pink Plate for the lead; Moving now as a rule box; the live column as a Ledger; chart of the day in a Card;
// the sector strip, editions and data stories as rule boxes. Nothing else is filled with colour.
import { Component, Suspense, use, useCallback, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { BRAND_NAME } from "@/lib/brand";
import type { FrontModel, FrontRest, FrontStory, FrontTop, FrontUpdates } from "@/lib/front/front";
import type { Crop } from "@/lib/crops";
import { BrandMark } from "./BrandMark";
import { useQuery, useQueryClient, useSuspenseQuery, type QueryClient } from "@tanstack/react-query";
import { frontAlsoQuery, frontRestQuery, frontTapeQuery, frontTopQuery, frontWireQuery } from "@/lib/data";
import { Band, BandHead, TapeBlock, WireBlock } from "./FrontBands";
export { TapeBlock, WireBlock } from "./FrontBands";
import { FailGroup, Later, ROW } from "./Later";
import { FORMAT_LABEL, FORMAT_NOTE, FORMATS, frontSearch, type FormatFilter } from "@/lib/front/formats";
import { numberLabel } from "@/lib/stories/numbers";
import { storyTime } from "@/lib/stories";
import { sectorName } from "@/lib/labels";
import { pct } from "@/lib/digest/copy";
import { DigestShell, Dim, StageWord } from "@/components/digest/Editorial";
import { Bars, DonutChart, QuarterLine, ScatterChart } from "@/components/chartkit";
import { RuleBox, Secondary } from "@/components/brand/Containers";
import { Ledger, ledgerDigits } from "@/components/brand/Ledger";
import { BeforeAfter, CoverFigure, CropFigure } from "./Evidence";
import { Receipt } from "./StoryCard";
import { ReadFooter } from "./Bits";
import { STAFF_HREFS, useStaffKey } from "@/lib/staff-key";
import { AlsoCards, Hero } from "./FrontHero";
import { FRONT_SHOWS_NUMBERS } from "@/lib/front/front";
import { LeadPicture, planDraws } from "./LeadPicture";
import { LEAD_SIZES } from "@/lib/first-paint";
import { FiltersScope } from "@/components/brand/Illustration";
import { FrontDate, FrontTicker, LiveColumn, LiveItem, useNow } from "./FrontLive";
import { leadFigure, relTime } from "@/lib/front/front";

const FILTERS: FormatFilter[] = ["all", ...FORMATS];
/** The ruled list's heading; its time group of the same name adds no second heading (E3b). */
export const EARLIER_TITLE = "Earlier this week";
const share = (v: number) => pct(v, 1) ?? "—";
const signed = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`;
const Kicker = ({ id, children }: { id: string; children: ReactNode }) => <h2 id={id} className="ed-kicker">{children}</h2>;

function FormatRow({ m }: { m: Pick<FrontModel, "sector" | "format"> }) {
  return <nav aria-label="Formats" className="no-print min-w-0 md:flex-1">
    <ul className="ed-navtext front-formats flex gap-x-5 overflow-x-auto">{FILTERS.map(f => <li key={f} className="shrink-0">
      <Link to="/" search={frontSearch({ sector: m.sector, format: f })} aria-current={m.format === f ? "true" : undefined} resetScroll={false}
        className={`-mb-[3px] inline-flex min-h-11 items-center border-b-[3px] no-underline ${m.format === f ? "border-ed-ink" : "border-transparent"}`}>{FORMAT_LABEL[f]}</Link>
    </li>)}</ul>
    <p className={`ed-caption ${m.format === "all" && m.sector === "all" ? "sr-only" : "mt-1"}`} aria-live="polite">Showing {m.format === "all" ? "every format" : `${FORMAT_LABEL[m.format]}: ${FORMAT_NOTE[m.format]}`}{m.sector !== "all" ? ` · ${sectorName(m.sector)} first` : ""}</p>
  </nav>;
}

function Moving({ moving }: { moving: NonNullable<FrontModel["moving"]> }) {
  return <section aria-labelledby="front-moving" className="front-band"><RuleBox>
    <Kicker id="front-moving">Moving now</Kicker>
    {moving.comparison && <p className="ed-caption mt-1">{moving.comparison}</p>}
    {moving.items.length ? <ul className="front-rail mt-3 flex gap-x-8 overflow-x-auto pb-2">{moving.items.map(x => <li key={x.key} className="ed-hair min-w-[15rem] pt-3">
      <Link to="/signals/$key" params={{ key: x.key }} className="ed-h3 no-underline hover:underline">{x.name}</Link>
      <p className="ed-data mt-2 flex flex-wrap items-center gap-2"><Dim d={x.dimension} /><span>{x.from ?? "Not staged"} → </span><StageWord stage={x.to as never} />{x.share != null && <span>{pct(x.share, 1)}</span>}</p>
    </li>)}</ul> : <p className="ed-small mt-2">{moving.line} <Link to="/signals" className="ed-tap">See every headline signal →</Link></p>}
  </RuleBox></section>;
}

function ChartOfDay({ c }: { c: NonNullable<FrontModel["chart"]> }) {
  const f = { title: c.title, note: c.note, source: c.source, receipt: c.receipt };
  return <Band id="front-chart" tone="white"><div className="chart-band">
    <BandHead id="front-chart" title="Chart of the day" />
    <div className="chart-band-plot">
      {c.kind === "scatter" && <ScatterChart {...f} points={c.points} x={{ label: "Share", format: share }} y={{ label: "Momentum (pts/q)", format: signed }} />}
      {c.kind === "line" && <QuarterLine look="read" {...f} series={c.series} y={{ label: "Share", format: share }} />}
      {c.kind === "bar" && <Bars look="read" {...f} bars={c.bars} format={share} valueLabel="Share" />}
      {c.kind === "donut" && <DonutChart {...f} slices={c.slices} unit="stories" />}
    </div>
  </div></Band>;
}

const SECTOR_LINE = "Pick a sector to put its signals and stories first.";
function Strip({ s, format, now }: { s: NonNullable<FrontModel["strip"]>; format: FormatFilter; now: number }) {
  if (s.kind === "pick") return <Band id="front-sector" tone="white">
    <BandHead id="front-sector" title="Your sector" line={SECTOR_LINE} />
    <ul className="sector-pills">{s.sectors.map(x => <li key={x.id}><Link to="/" search={frontSearch({ sector: x.id, format })} resetScroll={false} className="c-quiet sector-pill">{x.name}</Link></li>)}</ul>
  </Band>;
  return <Band id="front-sector" tone="white">
    <BandHead id="front-sector" title={`Your sector · ${s.name}`} line={SECTOR_LINE} all={{ href: `/sectors/${s.sector}`, label: `State of ${s.name}` }} />
    {s.note && <p className="ed-caption mt-1">{s.note}</p>}
    {s.signals.length > 0 && <ul className="sector-pills">{s.signals.map(x => <li key={x.key}><Link to="/signals/$key" params={{ key: x.key }} className="c-quiet sector-pill">{x.name}<span className="quiet-tag ml-2"><StageWord stage={x.stage} /> {x.share == null ? "—" : pct(x.share, 1)}{s.scope === "all" ? " · all sectors" : ""}</span></Link></li>)}</ul>}
    {s.newest && <><p className="quiet-tag mt-6">Newest {s.name} story</p><ul className="ledger sector-rows mt-1"><LiveItem s={s.newest} now={now} digits={ledgerDigits([s.newest.number])} /></ul></>}
    {s.whiteSpace && s.whiteSpace.id !== s.newest?.id && <><p className="quiet-tag mt-6">White space</p><ul className="ledger sector-rows mt-1"><LiveItem digits={ledgerDigits([s.whiteSpace.number])} s={s.whiteSpace} now={now} /></ul></>}
    {!s.newest && <p className="ed-small mt-3">No {s.name} story in the last four months.</p>}
  </Band>;
}

/** The date pinned left; from 768 px the format filter shares the row beside it (lib/shell.ts). E3: no page-state label (machinery). */
function DateState({ m }: { m: Pick<FrontModel, "sector" | "format" | "now"> }) {
  return <div className="flex flex-wrap items-end justify-between gap-x-6 border-b-[3px] border-ed-ink md:flex-nowrap" data-front-dateline="">
    <div className="flex min-h-11 items-center"><FrontDate now={m.now} /></div>
    <div className="order-last w-full md:order-none md:w-auto md:min-w-0 md:flex-1"><FormatRow m={m} /></div>
  </div>;
}

export { AlsoCards } from "./FrontHero";
function AlsoLater({ m }: { m: FrontTop }) { const { data } = useSuspenseQuery(frontAlsoQuery(m.sector, m.format)); return <AlsoCards items={m.also} pictures={data} filled={m.alsoFilled} now={Date.parse(m.now)} />; }

function TapeLater() { const { data } = useSuspenseQuery(frontTapeQuery()); return <TapeBlock t={data} />; }
function WireRows() { const { data } = useSuspenseQuery(frontWireQuery()); return <WireBlock rows={data.rows} />; }
/** A server read that ran out of time (dehydrated pending, then rejected) is asked again from the browser once; meanwhile, and if
 *  that fails too, the band keeps its measured box (.wire-hold) so nothing below it moves. */
function WireAgain() { const { data } = useQuery({ ...frontWireQuery(), retry: false, retryOnMount: true }); return data ? <WireBlock rows={data.rows} /> : null; }
class WireQuiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? <WireAgain /> : this.props.children; }
}
function WireLater() { return <div className="wire-hold"><WireQuiet><Suspense fallback={null}><WireRows /></Suspense></WireQuiet></div>; }

type Slots = { archive: ReactNode; aside: ReactNode; asideRest: ReactNode; lower: ReactNode; also: ReactNode; tape: ReactNode };
const exploreRow = (x: FrontModel["explore"][number]) => ({ key: `${x.kind}:${x.key}`, href: x.kind === "brand" ? `/brands/${encodeURIComponent(x.key)}` : `/patterns/${encodeURIComponent(x.key)}`, lead: x.kind === "brand" ? <BrandMark icon={null} name={x.name} size={32} /> : undefined, title: x.name, line: <>In “{x.via}” · <time dateTime={x.at}>{storyTime(x.at)}</time></>, tags: [x.kind === "brand" ? "Brand" : "Pattern"] });

function FrontArchive({ r }: { r: Pick<FrontRest, "archive" | "sections"> }) {
  if (!r.sections.archive) return null;
  return <section aria-labelledby="front-archive" className="mt-8">
    <h3 id="front-archive" className="ed-kicker">From the archive</h3>
    <Ledger className="mt-2" rows={r.archive.map(a => ({ key: a.id, href: a.href, ...(FRONT_SHOWS_NUMBERS ? { number: a.number != null ? String(a.number) : "·" } : {}), title: a.headline, line: a.line, tags: [a.match], time: <time dateTime={a.at}>{a.date}</time> }))} />
  </section>;
}
/** D1b · the newest stories from before this week (how many is chosen on the server, front/top-up.ts). Pack 3: one column at every
 *  width, so it shows everywhere; with an empty week it carries the one "Earlier" heading itself (never an empty heading). */
function BeforeThisWeek({ items, now, alone = false }: { items: FrontStory[]; now: number; alone?: boolean }) {
  return <section aria-labelledby="fg-before" className={alone ? "" : "mt-[var(--sys-gap-section)]"} data-front-more="">
    {alone ? <h2 id="fg-before" className="ed-h2 band-title">Earlier</h2> : <h3 id="fg-before" className="ed-kicker">Before this week</h3>}
    <ul className="ledger mt-[var(--sys-gap-heading)]" data-ledger="">{items.map(s => <LiveItem key={s.id} s={s} now={now} digits={ledgerDigits(items.map(x => x.number))} />)}</ul>
  </section>;
}
// S1 · the chart band (Chart of the day).
function FrontAside({ r }: { r: FrontRest }) {
  return r.chart ? <ChartOfDay c={r.chart} /> : null;
}
// PACK 3 · after Editions: Collections, New on the scene, Explore, Your sector, each its own band and form.
function FrontAsideRest({ m, r }: { m: FrontTop; r: FrontRest }) {
  const now = useNow(m.now, 30_000);
  return <>
    {r.sections.collections && <Band id="front-collections" tone="paper" shelf="collections">
      <BandHead id="front-collections" title="Collections" line="Walls of homepage captures, grouped by what they share." all={{ href: "/collections", label: "All collections" }} />
      <ul className="collection-strips">{r.collections.slice(0, 4).map(c => <li key={c.slug}><Link to={c.href as never} className="collection-strip collection-type">
        <span className="ed-h2 collection-title">{c.title}</span>
        {c.deck && <span className="ed-small collection-holds">{c.deck}</span>}
      </Link></li>)}</ul>
    </Band>}
    {r.sections.launches && <Band id="front-launches" tone="white">
      <BandHead id="front-launches" title="New on the scene" line="Product Hunt launches from this week. They are not ranked with slug's stories." />
      <ul className="launch-cards" aria-label="Product Hunt launches">{r.launches.map(l => <li key={l.id}><a href={l.href} className="launch-card">
        <span className="launch-initial" aria-hidden="true">{l.title.charAt(0)}</span>
        <span className="ed-h3 launch-name">{l.title}</span>
        <span className="ed-data launch-meta">{[l.votesLine, l.dayLine].filter(Boolean).join(" · ")}</span>
      </a></li>)}</ul>
    </Band>}
    {m.format === "all" && m.sections.exploreAside && <Band id="front-explore" tone="paper">
      <BandHead id="front-explore" title="Explore" line="Brands and patterns behind this week's stories." />
      <ul className="explore-tiles" aria-label="Brand and pattern pages">{m.exploreAside.map(x => { const row = exploreRow(x); return <li key={row.key}><a href={row.href} className="explore-tile">
        {x.kind === "brand" ? <BrandMark icon={null} name={x.name} size={48} /> : <span className="explore-pattern" aria-hidden="true">#</span>}
        <span className="ed-h3">{x.name}</span>
        <span className="ed-small explore-via">In “{x.via}”</span>
      </a></li>; })}</ul>
    </Band>}
    {r.strip && <Strip s={r.strip} format={m.format} now={now} />}
  </>;
}
const COVER_LINE = "The same reporting, bound: daily, weekly and by sector.";
function editionArt(e: FrontRest["editions"][number]) {
  if (e.id === "digest" && /^\/digest\/\d{4}-W\d{2}$/.test(e.href)) return `${e.href}.png`;
  return null;
}
// PACK 3 · Studies (chart thumbnails on top) then Editions (three covers side by side).
function FrontLower({ r }: { r: Pick<FrontRest, "editions" | "dataStories" | "sections"> }) {
  return <>
    {r.sections.dataStories && <Band id="front-data" tone="paper" shelf="data-stories">
      <BandHead id="front-data" title="Studies" line="Longer reads built on the full library, each with its chart and data." all={{ href: "/data", label: "All studies" }} />
      <ul className="study-tiles">{r.dataStories.map(d => <li key={d.slug}><a href={d.href} className="study-tile">
        <span className="study-thumb"><img src={`/data/${d.slug}.png`} alt="" width={1200} height={630} loading="lazy" decoding="async" /></span>
        <span className="ed-h3">{d.headline ?? d.question}</span>
        {d.headline && <span className="ed-small">{d.question}</span>}
      </a></li>)}</ul>
    </Band>}
    {r.sections.editions && <Band id="front-editions" tone="white">
      <BandHead id="front-editions" title="Editions" line={COVER_LINE} />
      <ul className="edition-covers">{r.editions.map(e => { const art = editionArt(e); return <li key={e.id}><a href={e.href} className={`edition-cover edition-cover--${e.id}`}>
        <span className="edition-art">{art ? <img src={art} alt="" width={1200} height={630} loading="lazy" decoding="async" /> : <span className="edition-type" aria-hidden="true">{e.id === "morning-line" ? "Morning" : e.id === "digest" ? "Digest" : "Sectors"}</span>}</span>
        <span className="ed-h3">{e.title}</span>
        <span className="ed-data ed-muted">{e.date}</span>
      </a></li>; })}</ul>
    </Band>}
  </>;
}

/** The whole front page from one full model (tests, /front.json consumers). */
export function FrontView({ m }: { m: FrontModel }) {
  return <FrontLayout m={m} slots={{ archive: <FrontArchive r={m} />, aside: <FrontAside r={m} />, asideRest: <FrontAsideRest m={m} r={m} />, lower: <FrontLower r={m} />, also: <AlsoCards items={m.also} pictures={{}} filled={m.alsoFilled} now={Date.parse(m.now)} />, tape: null }} />;
}
// P1 · shell first: the lead, ticker and live column render from the critical read; the archive, side column and lower lists stream
// into <Later> slots from the deferred read (same model, built once per lens on the server).
const useRest = (m: FrontTop) => useSuspenseQuery(frontRestQuery(m.sector, m.format)).data;
function RestArchive({ m }: { m: FrontTop }) { return <FrontArchive r={useRest(m)} />; }
function RestAside({ m }: { m: FrontTop }) { return <FrontAside r={useRest(m)} />; }
function RestAsideRest({ m }: { m: FrontTop }) { return <FrontAsideRest m={m} r={useRest(m)} />; }
function RestLower({ m }: { m: FrontTop }) { return <FrontLower r={useRest(m)} />; }
/** The deferred slots of one top model: archive, side column, lower lists, Also today's pictures and the latest changes. */
function laterSlots(m: FrontTop): Slots {
  return {
    archive: m.sections.archive ? <Later id="front-archive-later" shapes={[{ kind: "block", height: 28 }, { kind: "rows", n: 4, height: ROW.ledger }]}><RestArchive m={m} /></Later> : null,
    aside: <Later id="front-aside-later" shapes={[{ kind: "block", height: 380 }]}><RestAside m={m} /></Later>,
    asideRest: <Later id="front-aside-rest-later" shapes={[{ kind: "block", height: 360 }, { kind: "block", height: 300 }, { kind: "block", height: 300 }, { kind: "block", height: 200 }]}><RestAsideRest m={m} /></Later>,
    lower: m.sections.editions || m.sections.dataStories ? <Later id="front-lower-later" shapes={[{ kind: "block", height: 420 }, { kind: "block", height: 400 }]}><RestLower m={m} /></Later> : null,
    also: m.sections.also ? <Later id="front-also-later" shapes={[{ kind: "block", height: 28 }, { kind: "block", height: 420 }]}><AlsoLater m={m} /></Later> : null,
    tape: <Later id="front-tape-later" className="d-stack" shapes={[{ kind: "block", height: 96 }, { kind: "rows", n: 8, height: ROW.compact }, { kind: "block", height: 420 }]}><TapeLater /><WireLater /></Later>,
  };
}
/** E3b · shell first: the page frame (bar, status line, footer) goes out before any read; the ticker, lead and live column stream into
 *  one sized slot from the top read, and each lower module into its own. */
export function FrontPageView({ sector, format }: { sector: string; format: string }) {
  return <FrontFrame sector={sector}>
    <Later id="front-top-later" reserve="100dvh" shapes={[{ kind: "block", height: 36 }, { kind: "block", height: 48 }, { kind: "block", height: 560 }, { kind: "block", height: 420 }, { kind: "rows", n: 6, height: ROW.ledger }]}><TopLater sector={sector} format={format} /></Later>
  </FrontFrame>;
}
/** P2c · the top slot lands together with the lower modules: their reads started with the top's (route loader), so it waits for them
 *  too, up to this long. On a cold instance they used to land up to seconds after the lead, each swapping a placeholder whose height
 *  differs from its content (Also today: 464 px held, 1,003 px real at 390 px), which moved whatever stood below it. A read slower
 *  than this still streams into its own sized slot, as before. */
export const FRONT_TOGETHER_MS = 5_000;
const together = new WeakMap<QueryClient, Map<string, Promise<void>>>();
function useLowerTogether(sector: string, format: string) {
  const qc = useQueryClient();
  const reads: { key: readonly unknown[]; load: () => Promise<unknown> }[] = [
    { key: frontRestQuery(sector, format).queryKey, load: () => qc.ensureQueryData(frontRestQuery(sector, format)) },
    { key: frontAlsoQuery(sector, format).queryKey, load: () => qc.ensureQueryData(frontAlsoQuery(sector, format)) },
    { key: frontTapeQuery().queryKey, load: () => qc.ensureQueryData(frontTapeQuery()) },
    { key: frontWireQuery().queryKey, load: () => qc.ensureQueryData(frontWireQuery()) },
  ];
  const waiting = reads.filter(r => { const st = qc.getQueryState(r.key); return !st || st.status === "pending"; });
  if (!waiting.length) return;
  let byKey = together.get(qc);
  if (!byKey) together.set(qc, byKey = new Map());
  const key = waiting.map(r => JSON.stringify(r.key)).join("|");
  let p = byKey.get(key);
  if (!p) {
    p = Promise.race([Promise.allSettled(waiting.map(r => r.load())).then(() => undefined), new Promise<void>(r => setTimeout(r, FRONT_TOGETHER_MS))]);
    byKey.set(key, p);
  }
  use(p);
}
function TopLater({ sector, format }: { sector: string; format: string }) {
  const { data: m } = useSuspenseQuery(frontTopQuery(sector, format));
  useLowerTogether(sector, format);
  // 21 Dec 2026 · the server's part times for this page, for the page review's log only: hidden, never read by the page.
  return <>{m.took ? <span hidden data-front-took={JSON.stringify(m.took)} /> : null}<FrontBody m={m} slots={laterSlots(m)} /></>;
}

function FrontFrame({ sector, children }: { sector: string; children: ReactNode }) {
  return <DigestShell label="Today" section="live" lens edition={null} note={sector !== "all" ? `${sectorName(sector)} stories first in each group` : null}>
    {children}
    <ReadFooter terminal="/terminal" />
  </DigestShell>;
}
function FrontLayout({ m, slots }: { m: FrontTop; slots: Slots }) {
  return <FrontFrame sector={m.sector}><FrontBody m={m} slots={slots} /></FrontFrame>;
}
function FrontBody({ m, slots }: { m: FrontTop; slots: Slots }) {
  const now = useNow(m.now, 30_000), staff = !!useStaffKey();
  const [moving, setMoving] = useState(m.moving);
  const onUpdates = useCallback((u: FrontUpdates) => { setMoving(u.moving); }, []);
  const empty = m.format === "all" ? voiced("read.frontView.2") : `No ${FORMAT_LABEL[m.format]} stories this week.`;
  return <>
    <FrontTicker items={m.ticker} />
    <FiltersScope>
    <h1 className="sr-only">{BRAND_NAME}: Today, the front page</h1>
    {m.lead && <Hero m={m} />}
    <div className="ed-wrap d-stack front-stack mt-6">
      <DateState m={m} />
      {!m.lead && m.format === "all" && <p className="ed-standfirst">{voiced("read.frontView.3")}</p>}
      {slots.also}
      {(m.format === "all" || m.format === "live") && slots.tape}
      {/* PACK 3 · one column of full-width bands: Earlier, Chart of the day, Studies, Editions, Collections, New on the scene, Explore,
          Your sector, then Moving now. */}
      <FailGroup>
      <section aria-labelledby={m.format !== "explore" && !m.column.items.length && m.more.length ? "fg-before" : "front-live"} className="front-earlier front-band no-print">
        {m.format === "explore"
          ? <><h2 id="front-live" className="ed-h2">Explore</h2><Ledger className="mt-4" rows={m.explore.map(exploreRow)} label="Brand and pattern pages" /></>
          : !m.column.items.length && m.format === "all" && m.more.length > 0
            ? <BeforeThisWeek items={m.more} now={now} alone />
            : <LiveColumn initial={m.column.items} serverNow={m.now} sector={m.sector} format={m.format} quiet={m.column.quiet} onUpdates={onUpdates} empty={empty}
                heading={{ id: "front-live", title: EARLIER_TITLE, note: m.state === "quiet" ? <p className="ed-caption mt-1" role="note">Nothing new today. The brands are behaving. Here is the rest of the week{m.sections.archive ? ", and what was happening this same week in years past" : ""}.</p> : null }} />}
        {m.format === "explore" && !m.sections.explore && <p className="ed-small mt-3">{voiced("read.frontView.4")}</p>}
        {slots.archive}
        {m.format === "all" && m.column.items.length > 0 && m.more.length > 0 && <BeforeThisWeek items={m.more} now={now} />}
        <p className="ed-data mt-6"><Secondary href="/morning">Older stories, day by day, in the Morning Line</Secondary></p>
      </section>
      {slots.aside}
      {slots.lower}
      {slots.asideRest}
      </FailGroup>
      {moving && <Moving moving={moving} />}
      <nav aria-label="About the front page" className="ed-navtext flex flex-wrap gap-x-6">{m.footer.filter(f => staff || !STAFF_HREFS.has(f.href)).map(f => <Receipt key={f.href} href={f.href} className="ed-tap inline-flex min-h-11 items-center">{f.label}</Receipt>)}</nav>
    </div>
    </FiltersScope>
  </>;
}
