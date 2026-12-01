// Pack 2 · Today's opening spread and Also today. The lead is a full-bleed band in the Plate colour (no box): text on the left of the
// page grid, ONE picture bleeding the right half (cinematic crop, a once-only slow settle, credit on an ink strip). Also today is a row
// of up to three borderless cards. Every credited picture on Today carries the same small "⋯" menu (credit, live site, report).
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { FrontStory, FrontTop, LeadFigure as LeadFigureModel } from "@/lib/front/front";
import { FRONT_SHOWS_NUMBERS, leadFigure } from "@/lib/front/front";
import type { Crop } from "@/lib/crops";
import type { LeadItem } from "@/lib/lead-picture";
import { numberLabel } from "@/lib/stories/numbers";
import { storyTime } from "@/lib/stories";
import { LEAD_SIZES } from "@/lib/first-paint";
import { Raised } from "@/components/brand/Containers";
import { Count } from "@/components/brand/Motion";
import { LeadFigureSlot } from "./Covers";
import { planDraws } from "./LeadPicture";
import { BeforeAfter, CoverFigure } from "./Evidence";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "30 Nov" (UTC): the hero's and cards' plain date stamp. */
export const dayStamp = (iso: string) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` : ""; };
/** An earlier card's day: the weekday within the last six days, else "22 Nov". */
export const fillDay = (iso: string, now: number) => { const t = Date.parse(iso); return now - t < 6 * 864e5 ? WEEKDAYS[new Date(t).getUTCDay()]! : dayStamp(iso); };
/** "meta.com · captured 28 Nov 2026" from a stored YYYY-MM-DD date. */
export const creditLine = (domain: string, date: string) => { const d = new Date(`${date.slice(0, 10)}T00:00:00Z`); return Number.isFinite(d.getTime()) ? `${domain} · captured ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : domain; };
const Stamp = ({ at }: { at: string }) => <time dateTime={at} title={storyTime(at)} className="ed-data">{dayStamp(at)}</time>;
const numberOf = (n: number | null) => FRONT_SHOWS_NUMBERS && n != null ? <span>{numberLabel(n)}</span> : null;

/** The "⋯" picture menu: its own tab stop, never inside the card's link. Escape closes it and returns focus to the button; a click
 * outside or focus leaving closes it; Tab moves through its links in order. */
export function PictureMenu({ credit, live, report, domain }: { credit: string; live: string; report: string; domain: string }) {
  const [open, setOpen] = useState(false), btn = useRef<HTMLButtonElement>(null), wrap = useRef<HTMLSpanElement>(null), id = useId();
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
    document.addEventListener("pointerdown", down, true); window.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", down, true); window.removeEventListener("keydown", key, true); };
  }, [open]);
  return <span ref={wrap} className="pic-menu-wrap" onBlur={e => { if (!wrap.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
    <button ref={btn} type="button" className="pic-menu-btn" aria-label={`Picture: ${domain}, credit and links`} aria-expanded={open} aria-controls={id} data-pic-menu=""
      onClick={e => { e.preventDefault(); e.stopPropagation(); setOpen(o => !o); }}>⋯</button>
    {open && <span id={id} className="pic-menu" role="group" aria-label={`${domain} picture`} data-state="open">
      <span className="ed-caption">{credit}</span>
      <a href={live} target="_blank" rel="noopener" className="ed-small">Live site ↗</a>
      <a href={report} className="ed-small">Report this image</a>
    </span>}
  </span>;
}

const nameOf = (d: string) => { const b = d.replace(/^www\./, "").split(".")[0] ?? d; return b.charAt(0).toUpperCase() + b.slice(1); };
const andList = (xs: string[]) => xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

export function HeroPicture({ i }: { i: LeadItem }) {
  const short = creditLine(i.domain, i.date).replace(/ \d{4}$/, "");
  return <figure className="hero-pic" data-evidence="plan" data-lead-item={i.asset.split(":")[0]}>
    <img src={i.src} srcSet={i.srcSet ?? undefined} sizes={i.srcSet ? LEAD_SIZES.hero : undefined} width={i.width} height={i.height} alt={i.alt} loading="eager" fetchPriority="high" decoding="async" />
    <figcaption className="hero-credit ed-caption"><a href={i.live} target="_blank" rel="noopener" className="ed-tap">{short}</a><PictureMenu credit={creditLine(i.domain, i.date)} live={i.live} report={i.report} domain={i.domain} /></figcaption>
  </figure>;
}

function BigFigure({ f }: { f: LeadFigureModel }) {
  return <p className="hero-figure mt-8" data-lead-figure="number"><span className="ed-figure-num block"><Count text={f.value} /></span><span className="ed-data">{f.name} · {f.unit}{f.date ? ` · ${f.date}` : ""}</span></p>;
}

/** The lead as an opening spread. Layout marks: `chart` (the figure takes the picture's place), `picture`, `type` (no picture). */
export function Hero({ m }: { m: FrontTop }) {
  const l = m.lead!, s = l.story, fig = leadFigure(l.evidence), ev = l.evidence;
  const plan = ev?.kind === "plan" ? ev.plan : null, drawn = plan && planDraws(plan) && plan.items[0] ? plan.items[0] : null;
  const layout = drawn || ev?.kind === "crops" || ev?.kind === "card" || ev?.kind === "crop" ? "picture" : plan && fig ? "chart" : "type";
  const kicker = <p className="ed-kicker flex flex-wrap gap-x-3">{numberOf(s.number)}<span>{l.label} · {s.typeName}{s.sectorName ? ` · ${s.sectorName}` : ""}</span></p>;
  const others = plan && plan.items.length > 1 ? andList([...new Set(plan.items.map(x => nameOf(x.domain)))]) : null;
  const text = <div className={`hero-text min-w-0 ${layout === "type" ? "lg:col-span-9" : "lg:col-span-6"}`}>
    {kicker}
    <h2 id="front-lead" className="hero-headline mt-4 break-words"><Link to="/stories/$id" params={{ id: s.id }} className="no-underline hover:underline">{s.headline}</Link></h2>
    {s.line && <p className="ed-standfirst mt-5">{s.line}</p>}
    {layout !== "type" && fig && layout !== "chart" && <BigFigure f={fig} />}
    <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3"><Raised href={`/stories/${encodeURIComponent(s.id)}`}>Read the story <span className="action-arrow" aria-hidden="true">→</span></Raised><Stamp at={s.at} /></div>
    {others && <p className="ed-caption mt-4" data-hero-others="">First screens from {others}</p>}
  </div>;
  return <section aria-labelledby="front-lead" className="hero-band" data-front-hero="" data-lead-band="" data-lead-layout={layout}>
    <div className="hero-grid ed-wrap">
      {text}
      {layout === "picture" && <div className="hero-media lg:col-span-6">
        {drawn ? <HeroPicture i={drawn} />
          : ev?.kind === "crops" ? <BeforeAfter before={ev.before} after={ev.after} />
          : ev?.kind === "card" ? <CoverFigure c={ev.cover} />
          : ev?.kind === "crop" ? <HeroPicture i={{ domain: ev.crop.domain, section: ev.section, date: ev.crop.captured_at.slice(0, 10), src: ev.crop.src, srcSet: null, width: ev.crop.width, height: ev.crop.height, asset: `crop:${ev.crop.src}`, credit: ev.crop.caption, alt: ev.crop.alt, live: ev.crop.live, report: ev.crop.report, role: "after" }} /> : null}
      </div>}
      {layout === "chart" && fig && <div className="hero-chart min-w-0 lg:col-span-6"><LeadFigureSlot f={fig} /></div>}
      {layout === "type" && fig && <div className="min-w-0 lg:col-span-3 lg:self-end"><BigFigure f={fig} /></div>}
      {layout === "type" && !fig && s.count && <div className="min-w-0 lg:col-span-3 lg:self-end"><p className="hero-figure" data-lead-figure="count"><span className="ed-figure-num block"><Count text={s.count} /></span><span className="ed-data">tracked homepages</span></p></div>}
    </div>
  </section>;
}

function AlsoCard({ s, crop, filled, now }: { s: FrontStory; crop: Crop | null; filled: boolean; now: number }) {
  return <li className="min-w-0"><article className="also-card" aria-labelledby={`also-${s.id}`} data-also-card="">
    <div className="also-pic">
      {crop ? <img src={crop.src} width={crop.width} height={crop.height} alt={crop.alt} loading="lazy" decoding="async" data-also-picture="" />
        : <p className="also-pic-type" aria-hidden="true">{s.headline}</p>}
      {crop && <div className="also-menu"><PictureMenu credit={crop.caption.replace(/^[^·]*published by /i, "").replace(/^(Hero|Social card) · /, "")} live={crop.live} report={crop.report} domain={crop.domain} /></div>}
    </div>
    <div className="also-body">
      {s.count && <p className="ed-figure-num" data-census-count="">{s.count}</p>}
      <p className="ed-kicker flex flex-wrap gap-x-3">{numberOf(s.number)}<span>{filled ? `${fillDay(s.at, now)} · ` : ""}{s.typeName}{s.sectorName ? ` · ${s.sectorName}` : ""}</span></p>
      <h3 id={`also-${s.id}`} className="ed-h3 mt-2 break-words"><Link to="/stories/$id" params={{ id: s.id }} className="also-link no-underline">{s.headline}</Link></h3>
      {s.line && <p className="ed-small also-deck mt-2">{s.line}</p>}
      <p className="mt-3"><Stamp at={s.at} /></p>
    </div>
  </article></li>;
}
export function AlsoCards({ items, pictures, filled = false, now = Date.now() }: { items: FrontStory[]; pictures: Record<string, Crop | null>; filled?: boolean; now?: number }) {
  if (!items.length) return null;
  return <section aria-labelledby="front-also" data-front-also="" className="also-section">
    <h2 id="front-also" className="ed-kicker">{filled ? "Also this week" : "Also today"}</h2>
    <ul className="also-row mt-5">{items.map(s => <AlsoCard key={s.id} s={s} crop={pictures[s.id] ?? null} filled={filled && Date.parse(s.at) < Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`)} now={now} />)}</ul>
  </section>;
}
