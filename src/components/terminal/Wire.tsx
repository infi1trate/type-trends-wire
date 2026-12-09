import { line as voiced } from "@/lib/voice";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { wireQuery, wirePicksQuery, type WireItem } from "@/lib/data";
import { decodeEntities } from "@/lib/entities";
import { wireShown } from "@/lib/launches";
import { alertDisplayTitle } from "@/lib/labels";
import { Empty, Loading, PanelHeader, QueryBar, Seg } from "./primitives";
import { LocalTime, TimesIn } from "./LocalTime";
import { sitePath, sourceName } from "@/lib/brand";

const TAGS = ["ALL", "TYPE", "COLOR", "BRAND", "UI", "WEB", "MOTION", "AI"] as const;
const KINDS = ["ALL", "RSS", "HN", "BSKY", "PH", "ALERT"] as const;
const KIND_OF: Record<(typeof KINDS)[number], string | null> = { ALL: null, RSS: "rss", HN: "hn", BSKY: "bluesky", PH: "producthunt", ALERT: "alert" };
const KIND_LABEL: Record<string, string> = { rss: "RSS", hn: "HACKER NEWS", bluesky: "BLUESKY", arena: "ARENA", producthunt: "PRODUCT HUNT", alert: "ALERT" };
const KIND_FULL: Record<string, string> = { RSS: "RSS feeds", HN: "Hacker News", BSKY: "Bluesky", PH: "Product Hunt" };

/** Subscribe once to realtime INSERTs; prepends into the wire cache and reports new ids. */
export function useWireRealtime(onNew: (id: number) => void) {
  const qc = useQueryClient();
  const cb = useRef(onNew);
  cb.current = onNew;
  useEffect(() => {
    const ch = supabase
      .channel(`wire-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "wire_items" }, (payload) => {
        const row = payload.new as WireItem;
        if (!wireShown(row)) return;
        qc.setQueryData<WireItem[]>(["wire"], (old) => [row, ...(old ?? []).filter((o) => o.id !== row.id)].slice(0, 200));
        qc.invalidateQueries({ queryKey: ["wire-24h"] });
        cb.current(row.id);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [qc]);
}

type Row = WireItem & { source: string; title: string; excerpt: string | null };
const tagsOf = (r: Row) => r.tags.filter((t) => t !== "alert").map((t) => `[${t.toLowerCase().replace(/_/g, " ")}]`).join(" ");
/** The narrow Wire column on All signals: one muted meta line (time · kind, tags at its end), the headline under it at full width, 3 lines at most. */
function CompactItem({ r, fresh }: { r: Row; fresh: boolean }) {
  const href = r.source_kind === "alert" ? sitePath(r.url) : r.url, tags = tagsOf(r);
  return <li className={`border-b border-rule px-3 py-2 hover:bg-g900 ${fresh ? "animate-slide-in new-rule" : ""}`} data-wire-compact="">
    <p className={`label flex flex-wrap gap-x-1 ${r.source_kind === "alert" ? "text-highlight" : "text-g500"}`}><LocalTime iso={r.published_at} className="tabular-nums" /><span>· {KIND_LABEL[r.source_kind] ?? r.source.toUpperCase()}</span>{tags && <span className="text-g500">{tags}</span>}</p>
    <a href={href} {...(r.source_kind === "alert" ? {} : { target: "_blank", rel: "noopener noreferrer" })} className="line-clamp-3 text-ink hover:underline">{r.title}</a>
  </li>;
}

export function Wire({ compact = false, freshIds }: { compact?: boolean; freshIds: Set<number> }) {
  const { data, isLoading, error } = useQuery(wireQuery());
  // N3 · items the news desk picked carry a small "picked" mark and the desk's line.
  const picks = useQuery(wirePicksQuery()).data?.marks ?? {};
  const [tag, setTag] = useState<(typeof TAGS)[number]>("ALL");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("ALL");
  const [source, setSource] = useState("ALL");
  const [q, setQ] = useState("");

  const sources = useMemo(() => [...new Set((data ?? []).map((d) => sourceName(d.source)))].sort(), [data]);
  const rows = useMemo(() => {
    const all = (data ?? []).map(r => ({ ...r, source: sourceName(r.source), title: r.source_kind === "alert" ? alertDisplayTitle(decodeEntities(r.title), r.ref) : decodeEntities(r.title), excerpt: r.excerpt ? alertDisplayTitle(decodeEntities(r.excerpt), r.ref) : null }));
    if (compact) return all;
    const ql = q.trim().toLowerCase();
    return all.filter(
      (r) =>
        (kind === "ALL" || r.source_kind === KIND_OF[kind]) &&
        (tag === "ALL" || r.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) &&
        (source === "ALL" || r.source === source) &&
        (!ql || r.title.toLowerCase().includes(ql) || (r.excerpt ?? "").toLowerCase().includes(ql)),
    );
  }, [data, tag, kind, source, q, compact]);

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label="Wire">
      <PanelHeader g="p-wire" title={compact ? "WIRE" : "NEWS WIRE · DESIGN PRESS AND POSTS"} meta={<><span aria-live="polite">{rows.length} ITEMS</span> · <TimesIn /></>} />
      {!compact && (
        <div className="flex flex-col gap-2 border-b border-rule p-3 lg:flex-row lg:items-center">
          <Seg label="Source kind" options={KINDS} value={kind} onChange={setKind} render={o => KIND_FULL[o] && o !== "RSS" ? <abbr title={KIND_FULL[o]} className="no-underline">{o}</abbr> : o} />
          <Seg label="Tag" options={TAGS} value={tag} onChange={setTag} />
          <label className="flex h-10 items-center border border-rule md:h-8">
            <span className="sr-only">Source</span>
            <select
              value={source}
              onChange={(e) => setSource(e.target.value)}
              className="label h-full bg-void px-2 text-ink outline-none"
            >
              <option value="ALL">ALL SOURCES</option>
              {sources.map((s) => (
                <option key={s} value={s}>{s.toUpperCase()}</option>
              ))}
            </select>
          </label>
          <QueryBar label="Filter wire" placeholder="FILTER TITLE / EXCERPT" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}
      {isLoading ? (
        <div className="p-3"><Loading /></div>
      ) : error ? (
        <div role="alert" className="p-3 text-live">The wire couldn’t load ({String((error as Error).message)}). Try again in a minute.</div>
      ) : rows.length === 0 ? (
        (data ?? []).length === 0 ? <Empty why={voiced("terminal.wire.1")} /> : <p className="p-3 text-g500">{voiced("terminal.wire.2")}</p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          {rows.map((r) => compact ? <CompactItem key={r.id} r={r} fresh={freshIds.has(r.id)} /> : (
            <li
              key={r.id}
              className={`group relative flex min-h-10 items-baseline gap-3 border-b border-rule px-3 py-2 hover:bg-g900 md:min-h-8 md:py-1.5 ${
                freshIds.has(r.id) ? "animate-slide-in new-rule" : ""
              }`}
            >
              <LocalTime iso={r.published_at} className="shrink-0 tabular-nums text-g500" />
              <span className={`label w-[12ch] shrink-0 ${r.source_kind === "alert" ? "text-highlight" : "text-g500"}`}>{KIND_LABEL[r.source_kind] ?? ""}</span>
              <span className="label hidden w-[18ch] shrink-0 truncate text-g500 sm:inline">{r.source.toUpperCase()}</span>
              <span className="min-w-0 flex-1">
                {r.source_kind === "alert" ? (
                  <a href={sitePath(r.url)} className="text-ink hover:underline">{r.title}</a>
                ) : (
                  <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-ink hover:underline">
                    {r.title}
                  </a>
                )}
                {r.link && r.source_kind !== "arena" && (
                  <a href={r.link} target="_blank" rel="noopener noreferrer" className="label ml-2 text-g500 hover:text-ink">↗ {(() => { try { return new URL(r.link).hostname.replace(/^www\./, ""); } catch { return "LINK"; } })()}</a>
                )}
                <span className="label ml-2 text-g500 sm:hidden">{r.source.toUpperCase()}</span>
                {picks[String(r.id)] && <span className="block text-g500" data-wire-picked=""><span className="label mr-2 text-highlight">PICKED</span>{picks[String(r.id)]}</span>}
                {r.tags.filter((t) => t !== "alert").length > 0 && (
                  <span className="label ml-2 text-g500">{r.tags.filter((t) => t !== "alert").map((t) => `[${t.toLowerCase().replace(/_/g, " ")}]`).join(" ")}</span>
                )}
              </span>
              {r.excerpt && (
                <div
                  role="tooltip"
                  className="pointer-events-none absolute left-3 right-3 top-full z-20 hidden border border-rule bg-void p-2 text-g500 group-hover:block"
                >
                  {r.excerpt.slice(0, 280)}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
