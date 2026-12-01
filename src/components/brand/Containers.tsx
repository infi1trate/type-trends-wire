// The brand's eight containers (brand/README.md, "Containers"), with their rules built in. Styles live in src/styles.css (.c-*).
// Rare outlines, one line per boundary, never a box inside a box. Card groups by tone; RuleBox by a heading rule and space.
// One Plate per screen; lists are ruled tables (see Ledger), not stacks of cards.
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { Receipt } from "@/components/read/StoryCard";

export const CONTAINER_NAMES = ["sheet", "rulebox", "card", "slab", "plate", "raised", "sticker", "photo"] as const;
export type ContainerName = (typeof CONTAINER_NAMES)[number];
/** What each container is for and what it must never be (shown on /brand/containers and /kit). */
export const CONTAINER_RULES: Record<ContainerName, { name: string; use: string; never: string }> = {
  sheet: { name: "Sheet", use: "The page.", never: "A border or a fill." },
  rulebox: { name: "Rule box", use: "An unboxed section: one 1.5 px heading rule and generous space.", never: "A surrounding box, nested rules or a shadow." },
  card: { name: "Card", use: "A white or tinted surface, without a border; grouping by tone and space.", never: "A box inside a box, a shadow, or a stack of them for a list." },
  slab: { name: "Slab", use: "The one ink ticker band, or the utilitarian Terminal.", never: "A Read navigation bar or long reading text." },
  plate: { name: "Plate", use: "A colour fill, for the one loud thing on a screen.", never: "A second one on the same screen or a nested box." },
  raised: { name: "Raised", use: "The main action: yellow, 1.5 px ink edge, small radius, short 3 px shadow; presses flat.", never: "A static unit or several competing primary actions." },
  sticker: { name: "Sticker", use: "Round, tilted, with a short hard shadow, for a note on top of the layout.", never: "Square, or holding a paragraph." },
  photo: { name: "Photo plate", use: "The picture runs full; a muted hairline only when its edge disappears.", never: "An ink frame or reading text set on the photograph." },
};

export const LINE_RULES = [
  "OUTLINE: rare 3 px ink — Sticker, keyboard focus, or at most one object whose frame is the point. Raised uses a refined hairline edge.",
  "HAIRLINE: 1.5 px between rows or under a heading; one line per boundary, no extra rule on controls inside a ruled area.",
  "NOTHING: group by space and tone. Cards have no border; Rule boxes have a heading rule, never a box. Add space when a border goes.",
  "Never a box inside a box. No ink outline on lists, tabs, fields, logo tiles, thumbnails or side modules.",
] as const;

type Box = HTMLAttributes<HTMLElement> & { as?: "div" | "section" | "aside" | "article" | "header" | "footer" | "nav"; children?: ReactNode };
const box = (name: ContainerName) => function C({ as: Tag = "div", className = "", children, ...rest }: Box) {
  return <Tag data-container={name} className={`c-${name} ${className}`.trim()} {...rest}>{children}</Tag>;
};
export const Sheet = box("sheet");
export const RuleBox = box("rulebox");
export const Card = box("card");
export const Slab = box("slab");
/** The one loud thing on a screen. Render at most one per page (front.test / containers.test check the models). */
export const Plate = box("plate");

/** Raised: something you press. A link (href) or a button; never a static box. */
export function Raised(p: ({ href: string } & AnchorHTMLAttributes<HTMLAnchorElement>) | ({ href?: undefined } & ButtonHTMLAttributes<HTMLButtonElement>)) {
  if (p.href !== undefined) { const { href, className = "", children, ...rest } = p; return <Receipt href={href} data-container="raised" className={`c-raised ${className}`.trim()} {...rest}>{children}</Receipt>; }
  const { className = "", children, type = "button", ...rest } = p as ButtonHTMLAttributes<HTMLButtonElement>;
  return <button type={type} data-container="raised" className={`c-raised ${className}`.trim()} {...rest}>{children}</button>;
}
/** Non-primary actions and quiet state controls share the same accessible native semantics as Raised. */
export function Secondary(p: ({ href: string } & AnchorHTMLAttributes<HTMLAnchorElement>) | ({ href?: undefined } & ButtonHTMLAttributes<HTMLButtonElement>)) {
  if (p.href !== undefined) { const { href, className = "", children, ...rest } = p; return <Receipt href={href} className={`c-secondary ${className}`.trim()} {...rest}>{children}<span className="action-arrow" aria-hidden="true">→</span></Receipt>; }
  const { className = "", children, type = "button", ...rest } = p as ButtonHTMLAttributes<HTMLButtonElement>;
  return <button type={type} className={`c-secondary ${className}`.trim()} {...rest}>{children}<span className="action-arrow" aria-hidden="true">→</span></button>;
}
export function QuietControl({ className = "", type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={`c-quiet ${className}`.trim()} {...rest} />;
}
/** Sticker: a short note on top of the layout (a control or a stamp), round and tilted. */
export function Sticker({ className = "", children, onClick, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return onClick ? <button type="button" data-container="sticker" className={`c-sticker ${className}`.trim()} onClick={onClick} {...rest}>{children}</button>
    : <span data-container="sticker" className={`c-sticker ${className}`.trim()} {...(rest as HTMLAttributes<HTMLSpanElement>)}>{children}</span>;
}
/** Photo plate: the picture runs full; the caption and anything read sits on an ink strip below it. */
export function PhotoPlate({ media, children, className = "" }: { media: ReactNode; children?: ReactNode; className?: string }) {
  return <figure data-container="photo" className={`c-photo ${className}`.trim()}>{media}{children && <figcaption className="c-photo-strip">{children}</figcaption>}</figure>;
}
