// PACK 3 · Today below the hero: Latest changes (mark · name · nameless sentence · one date), The wire as its own band of editorial
// cards, and the full-width section bands (one header pattern, each with its own form). Lines follow Pack 1: one hairline per boundary,
// otherwise space and tone. Pure renders of the stored model; nothing here reads.
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { BrandMark } from "./BrandMark";
import { PictureMenu } from "./FrontHero";
import { Secondary } from "@/components/brand/Containers";
import type { FrontTape } from "@/lib/front/tape-block";
import { FRONT_TAPE_TITLE, WHOLE_TAPE_HREF, confirmedSummary } from "@/lib/front/tape-block";
import { WIRE_DATA_HREF, WIRE_TITLE, type WireBlockRow } from "@/lib/newsroom/wire-words";
import { shortDay } from "@/lib/labels";

/** One band header: the section's name, one plain line of what is inside, and its "All … →" link at the right. */
export function BandHead({ id, title, line, all }: { id: string; title: string; line?: ReactNode; all?: { href: string; label: string } }) {
  return <header className="band-head">
    <div className="min-w-0"><h2 id={id} className="ed-h2 band-title">{title}</h2>{line && <p className="ed-caption mt-1">{line}</p>}</div>
    {all && <Secondary href={all.href} className="band-all">{all.label}</Secondary>}
  </header>;
}
/** A full-width band on paper or the white surface; reveals once as it enters the viewport (CSS, none under reduced motion). */
export function Band({ id, tone = "paper", children, shelf }: { id: string; tone?: "paper" | "white" | "dark"; children: ReactNode; shelf?: string }) {
  return <section aria-labelledby={id} className={`front-band front-band--${tone}`} {...(shelf ? { "data-shelf": shelf } : {})}>{children}</section>;
}

/** The one date stamp of a Today row ("28 Nov"); a two-capture range goes to the title and the accessible name. */
export function Stamp({ at, day, range }: { at: string; day: string; range?: string | null }) {
  return <time dateTime={at} className="row-stamp ed-data" title={range ?? undefined} aria-label={range ?? undefined}>{day}</time>;
}

// LATEST CHANGES: four parts on one baseline: mark · name · the change as one sentence · the date.
export function TapeBlock({ t }: { t: FrontTape }) {
  return <section aria-labelledby="front-tape" data-front-tape="" className="front-band front-band--white">
    <header className="band-head band-head--plain">
      <h2 id="front-tape" className="ed-h2 band-title">{FRONT_TAPE_TITLE}</h2>
    </header>
    <div className="tape-summary ed-data" data-tape-counts=""><span>{confirmedSummary(t.confirmed, t.days)}</span><Secondary href={WHOLE_TAPE_HREF}>All changes</Secondary></div>
    {t.lines.length > 0
      ? <ul className="change-rows" aria-label={FRONT_TAPE_TITLE}>{t.lines.map(l => <li key={l.id} className="change-row" data-change-row="">
          <BrandMark icon={l.icon} name={l.name} size={28} className="change-mark" />
          <Link to="/brands/$domain" params={{ domain: l.domain }} className="change-name ed-h3">{l.name}</Link>
          <p className="change-text">{l.line ?? l.sentence ?? l.what}{l.marks.map(m => <span key={m} className="quiet-tag">{m}</span>)}</p>
          <Stamp at={l.at} day={l.day ?? l.when} range={l.range ?? null} />
        </li>)}</ul>
      : <p className="ed-small mt-3">No confirmed change in the last {t.days} days.</p>}
  </section>;
}

export const WIRE_LINE = "What the design press is reporting. slug links out; it does not rewrite.";
export type WireCardRow = WireBlockRow & { summary?: string | null; picture?: { src: string; credit: string; live: string } | null };
// THE WIRE: its own band on the dark paper tone, up to three editorial cards; each card links to the publisher in a new tab.
export function WireBlock({ rows }: { rows: WireCardRow[] }) {
  if (!rows.length) return null;
  return <Band id="front-wire" tone="dark">
    <div data-front-wire="" className="front-wire">
      <BandHead id="front-wire" title={WIRE_TITLE} line={WIRE_LINE} all={{ href: WIRE_DATA_HREF, label: "The whole wire" }} />
      <ul className="wire-cards">{rows.slice(0, 3).map(r => <li key={r.id} className="wire-card">
        {r.picture
          ? <figure className="wire-pic"><img src={r.picture.src} alt="" width={320} height={200} loading="lazy" decoding="async" /><div className="also-menu"><PictureMenu credit={r.picture.credit} live={r.picture.live} report={`mailto:hello@slug.global?subject=${encodeURIComponent(`Picture: ${r.url}`)}`} domain={r.outlet} /></div></figure>
          : <div className="wire-type" aria-hidden="true">{r.outlet.replace(/^(the|a)\s+/i, "").charAt(0)}</div>}
        <a href={r.url} target="_blank" rel="noopener" className="wire-link">
          <span className="quiet-tag wire-outlet">{r.outlet}</span>
          <span className="wire-title">{r.line}</span>
          {r.summary && <span className="ed-small wire-sum">{r.summary}</span>}
          <span className="wire-foot ed-data"><time dateTime={r.date}>{shortDay(r.date)}</time><span aria-hidden="true">↗</span><span className="sr-only"> (opens in a new tab)</span></span>
        </a>
        {r.brand && <Link to="/brands/$domain" params={{ domain: r.brand.domain }} className="ed-data wire-brand">{r.brand.name}</Link>}
      </li>)}</ul>
    </div>
  </Band>;
}
