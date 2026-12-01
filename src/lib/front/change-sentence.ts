// PACK 3 · A CHANGE AS ONE NAMELESS SENTENCE for Today's Latest changes: the brand's name sits in its own column, so the sentence never
// repeats it. Built from the stored fields (never by cutting a stored sentence that starts with the name). Sentence case, a full stop,
// colour and style names in lower case. Every change type has a template; nothing reads as a comma list or "name · field (page)". Pure.
import { hexName, type EventRow } from "../agency/changes";
import { oneHeadline } from "../headline-text";
import { shortDay, betweenDays } from "../labels";

type E = Pick<EventRow, "type" | "before" | "after" | "page_type" | "summary">;
const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const lc = (s: string) => s.toLowerCase();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const page1 = (p: string) => (p === "home page" || p === "home" ? "homepage" : p.endsWith(" page") ? p : `${p} page`);
/** "Homepage", "Product page", "Homepage and pricing page". */
export const wherePhrase = (page: string | null | undefined, pages?: readonly string[]) => cap(pages && pages.length > 1 ? list(pages.map(page1)) : page1(page ?? "home"));
const HERO: Record<string, string> = { image: "a still picture", video: "a video", webgl: "a 3D scene", canvas: "a 3D scene", none: "no picture" };
const hero = (v: unknown) => (v == null || v === "" ? "no picture" : HERO[String(v)] ?? "a different picture");
const ALIGN: Record<string, string> = { left: "on the left", center: "centred", centre: "centred", right: "on the right" };
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && /^\d+(?:\.\d+)?$/.test(v) ? Number(v) : null);
const quote = (v: unknown, n = 70) => { const t = str(v); if (!t) return null; const l = oneHeadline(t); return `“${l.length > n ? `${l.slice(0, n - 1)}…` : l}”`; };
const colour = (v: unknown) => { const n = hexName(v as never); return n ? lc(n) : null; };
const colours = (v: unknown) => { const xs = (Array.isArray(v) ? v : v == null ? [] : [v]).map(colour).filter((x): x is string => !!x); return list([...new Set(xs)]); };
const tags = (v: unknown) => list((Array.isArray(v) ? v : v == null ? [] : [v]).map(x => lc(String(x).replace(/[_-]/g, " "))).filter(Boolean));
const fromTo = (what: string, f: string, t: string, verb = "moved") => (f ? `${what} ${verb} from ${f} to ${t}.` : `${what} is now ${t}.`);

/** One nameless sentence per change. `pages` when the same change was seen on several pages. Never null. */
export function changeSentence(e: E, pages?: readonly string[]): string {
  const b = o(e.before), a = o(e.after), W = wherePhrase(e.page_type, pages);
  const out: string[] = [];
  switch (e.type) {
    case "palette_shift": {
      if ("accent" in a || "accent" in b) { const f = colour(b["accent"]) ?? "", t = colour(a["accent"]); if (t && f !== t) out.push(fromTo(`${W} accent`, f, t)); }
      if ("palette" in a || "palette" in b) { const f = colours(b["palette"]), t = colours(a["palette"]); if (t && f !== t) out.push(fromTo(e.page_type && e.page_type !== "home" ? `${W} palette` : "Palette", f, t)); }
      break;
    }
    case "type_change": {
      const h = "h1" in a || "h1" in b ? { f: str(b["h1"]), t: str(a["h1"]) } : null, x = "body" in a || "body" in b ? { f: str(b["body"]), t: str(a["body"]) } : null;
      if (h?.t && x?.t && h.t === x.t && h.f && x.f && h.f !== x.f) out.push(`${W} now uses one typeface, ${h.t}, where it used ${h.f} and ${x.f}.`);
      else {
        if (h?.t) out.push(h.f ? `${W} headlines are now set in ${h.t}, not ${h.f}.` : `${W} headlines are now set in ${h.t}.`);
        if (x?.t) out.push(x.f ? `${W} text is now set in ${x.t}, not ${x.f}.` : `${W} text is now set in ${x.t}.`);
      }
      break;
    }
    case "theme_flip": { const t = str(a["theme"]), f = str(b["theme"]); if (t) out.push(f ? `${W} turned ${lc(t)}; it was ${lc(f)}.` : `${W} turned ${lc(t)}.`); break; }
    case "message_pivot": { const t = quote(a["headline"]); if (t) out.push(`${W} headline now reads ${t}.`); break; }
    case "layout_change": case "redesign": {
      if (e.type === "redesign") { out.push(`${W} was redesigned, ${Object.keys(a).length || "several"} measures at once.`); break; }
      for (const k of Object.keys({ ...b, ...a })) {
        if (k === "hero_media") out.push(`${W} now opens on ${hero(a[k])}, where it showed ${hero(b[k])}.`);
        else if (k === "h1_align") out.push(`${W} headline now sits ${ALIGN[String(a[k])] ?? "elsewhere"}, not ${ALIGN[String(b[k])] ?? "where it was"}.`);
        else if (k === "grid_max_cols") { const f = num(b[k]), t = num(a[k]); if (t != null) out.push(f != null ? `${W} grid now runs to ${t} columns, ${t > f ? "up" : "down"} from ${f}.` : `${W} grid now runs to ${t} columns.`); }
        else if (k === "cta_radius_px") { const t = a[k]; out.push(t === "pill" ? `${W} buttons are now pills.` : num(t) === 0 ? `${W} buttons now have square corners.` : `${W} buttons changed shape.`); }
      }
      break;
    }
    case "imagery_shift": case "aesthetic_shift": {
      const dim = e.type === "imagery_shift" ? "imagery" : "aesthetic", t = tags(a[dim]), f = tags(b[dim]);
      if (t) out.push(f ? `Now reads as ${t}; it read as ${f}.` : `Now reads as ${t}.`);
      break;
    }
    case "pricing_change": {
      const pb = (Array.isArray(b["prices"]) ? b["prices"] : []).map(String), pa = (Array.isArray(a["prices"]) ? a["prices"] : []).map(String);
      const add = pa.filter(p => !pb.includes(p)).slice(0, 3), rem = pb.filter(p => !pa.includes(p)).slice(0, 3), usd = (xs: string[]) => list(xs).replace(/\$/g, "USD ");
      out.push(add.length && rem.length ? `${W} now lists ${usd(add)}, in place of ${usd(rem)}.` : add.length ? `${W} now lists ${usd(add)}.` : rem.length ? `${W} no longer lists ${usd(rem)}.` : `${W} changed.`);
      break;
    }
    case "new_surface": out.push(`A new ${page1(str(a["page_type"]) ?? e.page_type ?? "page")} went up.`); break;
    case "stack_change": { const k = Object.keys(a)[0] ?? "stack", n = k.replace(/^tech\./, ""); out.push(a[k] === true ? `Site now runs on ${n}.` : a[k] === false ? `Site no longer runs on ${n}.` : `Site's ${n} changed.`); break; }
    case "nav_change": out.push(`${W} navigation changed.`); break;
  }
  return out.length ? out.join(" ") : `${W} changed.`;
}

/** One simple date stamp: the day the new value was first seen ("28 Nov"); a range lives in the title and accessible name only. */
export function changeStamp(e: { detected_at: string; seen?: { before: string; after: string } | null }): { day: string; range: string | null } {
  if (!e.seen) return { day: shortDay(e.detected_at), range: null };
  const r = betweenDays(e.seen.before, e.seen.after);
  return { day: shortDay(e.seen.after), range: r.startsWith("between ") ? r : null };
}
