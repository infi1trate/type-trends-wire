// 21 Dec 2026 · readinessReport read every onboarding brand's home captures WITH their whole readings, one brand after another:
// 53 MB and about 19 s a time, inside the health page's facts and the newsroom's health run. It now reads the captures without
// their readings and only each brand's newest live capture whole; since 22 Dec thirty brands to a request, because two requests a
// brand still took 11 s on a host that sends six requests at a time. A panel step cannot be undone, so the answer must not move:
// this holds the new reader against the old body, word for word, on generated panels.
import { describe, expect, it } from "vitest";
import { onboarding, quarterOf, readiness, type PanelSite } from "./panel";
import { READINESS_AT_ONCE, READINESS_BRANDS_A_REQUEST, READINESS_READINGS_A_REQUEST, readinessReport, wellRead, type Waiting } from "./panel.server";

type Cap = { id: number; domain: string; page_type: string; viewport: string; source: string; captured_at: string; signals: unknown };
type Gap = { domain: string; quarter: string; noted_at?: string };
type Asked = { table: string; select: string; eq: Record<string, unknown>; ids: number[] | null; domains: string[] | null; range: [number, number] | null; rows: number };

/** A stand-in for the data API: the two tables, the filters the readers use, and a count of what was asked and how many at once. */
function standIn(caps: Cap[], gaps: Gap[], o: { failOn?: (a: Asked) => boolean; dropIds?: Set<number> } = {}) {
  const asked: Asked[] = []; let open = 0, most = 0;
  const from = (table: string) => {
    const q = { table, select: "", eq: {} as Record<string, unknown>, ids: null as number[] | null, domains: null as string[] | null, order: [] as string[], range: null as [number, number] | null };
    const sorted = <T extends object>(rows: T[]) => (q.order.length ? [...rows].sort((a, b) => { for (const k of q.order) { const x = (a as Record<string, unknown>)[k] as string | number, y = (b as Record<string, unknown>)[k] as string | number; if (x < y) return -1; if (x > y) return 1; } return 0; }) : rows);
    const run = async () => {
      open++; most = Math.max(most, open);
      await new Promise(r => setTimeout(r, 1));
      let rows: Record<string, unknown>[];
      if (table === "library_archive_gaps") rows = sorted(gaps.map(g => ({ noted_at: "2026-11-01T00:00:00Z", ...g })).filter(g => (q.domains ? q.domains.includes(g.domain) : g.domain === q.eq["domain"]))).map(g => (q.select === "quarter" ? { quarter: g.quarter } : { domain: g.domain, quarter: g.quarter }));
      else {
        let hit = caps.filter(c => Object.entries(q.eq).every(([k, v]) => (c as unknown as Record<string, unknown>)[k] === v));
        if (q.ids) hit = hit.filter(c => q.ids!.includes(c.id) && !o.dropIds?.has(c.id));
        if (q.domains) hit = hit.filter(c => q.domains!.includes(c.domain));
        hit = sorted(hit);
        const cols = q.select.split(",");
        rows = hit.map(c => Object.fromEntries(cols.map(col => {
          // "quarter:signals->archive->quarter" answers the JSON value at that path, or null: as the data API does.
          if (col === "quarter:signals->archive->quarter") { const a = (c.signals as { archive?: unknown } | null)?.archive; return ["quarter", a && typeof a === "object" ? (a as { quarter?: unknown }).quarter ?? null : null]; }
          return [col, (c as unknown as Record<string, unknown>)[col]];
        })));
      }
      if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1);
      const a: Asked = { table, select: q.select, eq: q.eq, ids: q.ids, domains: q.domains, range: q.range, rows: rows.length };
      asked.push(a); open--;
      return o.failOn?.(a) ? { data: null, error: { message: "no" } } : { data: rows, error: null };
    };
    const b = {
      select(s: string) { q.select = s; return b; },
      eq(k: string, v: unknown) { q.eq[k] = v; return b; },
      in(k: string, v: (number | string)[]) { if (k === "id") q.ids = v as number[]; else q.domains = v as string[]; return b; },
      order(k: string) { q.order.push(k); return b; },
      range(a: number, z: number) { q.range = [a, z]; return b; },
      then<T>(ok: (r: { data: unknown; error: unknown }) => T, no?: (e: unknown) => T) { return run().then(ok, no); },
    };
    return b;
  };
  return { db: { from } as never, asked, most: () => most };
}

/** The reader as it stood before 21 Dec 2026, word for word. */
async function oldReadinessReport(db: never, sites: readonly PanelSite[], now = new Date()): Promise<{ ready: Set<string>; waiting: Waiting[] }> {
  const d = db as unknown as { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const ready = new Set<string>(), waiting: Waiting[] = [];
  for (const s of sites.filter(onboarding)) {
    const [snaps, gaps] = await Promise.all([
      d.from("library_snapshots").select("source,captured_at,signals").eq("domain", s.domain).eq("page_type", "home").eq("viewport", "desktop").order("captured_at").range(0, 999),
      d.from("library_archive_gaps").select("quarter").eq("domain", s.domain).range(0, 199),
    ]);
    if (snaps.error || gaps.error) throw new Error("panel_readiness_read_failed");
    const rows = (snaps.data ?? []) as { source: string; captured_at: string; signals: unknown }[];
    const live = rows.filter(r => r.source === "live");
    const archiveQuarters = new Set(rows.filter(r => r.source !== "live").map(r => {
      const q = ((r.signals as { archive?: { quarter?: unknown } } | null)?.archive?.quarter);
      return typeof q === "string" ? q : quarterOf(r.captured_at);
    }));
    const r = readiness({ liveHomeCaptures: live.map(x => x.captured_at), archiveQuarters, gapQuarters: new Set((gaps.data ?? []).map((g: { quarter: string }) => g.quarter)), latestWellRead: !!live.at(-1) && wellRead(live.at(-1)!.signals) }, now);
    if (r.ready) ready.add(s.domain); else waiting.push({ domain: s.domain, sector: s.sector, missing: r.missing });
  }
  return { ready, waiting };
}

/** A panel made from a seed: brands that are ready, nearly ready, blocked, without captures, with odd archive notes. */
function panel(seed: number, brands: number, extra = 0) {
  let x = seed >>> 0; const rnd = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;
  const now = new Date("2026-12-21T15:00:00Z");
  const sites: PanelSite[] = [], caps: Cap[] = [], gaps: Gap[] = []; let id = 1000;
  const years = [2021, 2022, 2023, 2024, 2025, 2026];
  for (let i = 0; i < brands; i++) {
    const domain = `brand${seed}-${i}.example`, kind = rnd();
    sites.push({ domain, sector: pick(["software", "retail", "finance"]), active: kind < 0.15, onboarding: kind >= 0.15, panel_since: kind < 0.15 ? "2026-11-01T00:00:00Z" : null } as PanelSite);
    const whole = rnd() < 0.6; // most brands have every first quarter settled, one way or the other
    for (const y of years) {
      const q = `${y}Q1`, how = whole ? rnd() * 0.8 : rnd();
      if (how < 0.45) caps.push({ id: id++, domain, page_type: "home", viewport: "desktop", source: "wayback", captured_at: `${y}-02-1${Math.floor(rnd() * 9)}T10:00:00Z`,
        signals: pick<unknown>([{ archive: { quarter: q }, type: { a: 1 } }, { archive: { quarter: q } }, { archive: {} }, { archive: { quarter: 7 } }, { archive: null }, null, { archive: { quarter: `${y}Q2` } }]) });
      else if (how < 0.8) gaps.push({ domain, quarter: q });
    }
    const lives = Math.floor(rnd() * 4);
    for (let k = 0; k < lives; k++) caps.push({ id: id++, domain, page_type: "home", viewport: "desktop", source: "live", captured_at: new Date(now.getTime() - (lives - k) * (rnd() < 0.3 ? 3 : 30) * 3600_000).toISOString(),
      signals: pick<unknown>([{ type: { families: ["Inter"] } }, { color: { bg: "#fff" } }, { colors: ["#000"] }, { palette: [1] }, { blocked: true, type: { a: 1 } }, { blocked_reason: "challenge", color: {} }, { lexicon: { h1: "x" } }, {}, null, { type: "" , palette: 0 }]) });
    // a long history (to pass a thousand rows a request): old archive copies of quarters that are not first quarters
    for (let k = 0; k < extra; k++) caps.push({ id: id++, domain, page_type: "home", viewport: "desktop", source: "wayback", captured_at: `20${10 + (k % 10)}-0${5 + (k % 4)}-1${k % 9}T0${k % 9}:00:00Z`, signals: { archive: { quarter: `20${10 + (k % 10)}Q${k % 2 ? 2 : 3}` } } });
    // captures the readers must not count: a phone capture, an inner page
    caps.push({ id: id++, domain, page_type: "home", viewport: "phone", source: "live", captured_at: now.toISOString(), signals: { type: { a: 1 } } });
    caps.push({ id: id++, domain, page_type: "pricing", viewport: "desktop", source: "live", captured_at: now.toISOString(), signals: { type: { a: 1 } } });
  }
  return { sites, caps, gaps, now };
}
const plain = (r: { ready: Set<string>; waiting: Waiting[] }) => ({ ready: [...r.ready], waiting: r.waiting });

describe("readiness of onboarding brands, read without every capture's whole reading", () => {
  it("answers exactly what the old reader answered, in the same order, on generated panels", async () => {
    let readyAll = 0, waitingAll = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const p = panel(seed, 70);
      const was = plain(await oldReadinessReport(standIn(p.caps, p.gaps).db, p.sites, p.now));
      const is = plain(await readinessReport(standIn(p.caps, p.gaps).db, p.sites, p.now));
      expect(is, `seed ${seed}`).toEqual(was);
      readyAll += is.ready.length; waitingAll += is.waiting.length;
    }
    // the panels really hold both kinds, and every reason the rules can give
    expect(readyAll).toBeGreaterThan(20); expect(waitingAll).toBeGreaterThan(200);
  });
  it("gives every reason the old reader gave", async () => {
    const p = panel(11, 200);
    const reasons = new Set(plain(await readinessReport(standIn(p.caps, p.gaps).db, p.sites, p.now)).waiting.flatMap(w => w.missing.map(m => m.replace(/:.*$/, ""))));
    expect([...reasons].sort()).toEqual(["archive quarters not settled", "latest live capture does not read clearly", "live home captures", "live home captures are not more than 24 hours apart"]);
  });
  it("asks for a whole reading only for each brand's newest live capture, and for thirty brands in a request", async () => {
    const p = panel(21, 213), s = standIn(p.caps, p.gaps);
    await readinessReport(s.db, p.sites, p.now);
    const brands = p.sites.filter(onboarding).length, groups = Math.ceil(brands / READINESS_BRANDS_A_REQUEST);
    expect(brands).toBeGreaterThan(150);
    const whole = s.asked.filter(a => a.table === "library_snapshots" && /(^|,)signals(,|$)/.test(a.select));
    expect(whole.every(a => a.ids !== null && a.select === "id,signals")).toBe(true);
    expect(whole.every(a => a.ids!.length <= READINESS_READINGS_A_REQUEST)).toBe(true);
    const wholeRows = whole.reduce((n, a) => n + a.rows, 0);
    expect(wholeRows).toBe(new Set(p.caps.filter(c => c.source === "live" && c.page_type === "home" && c.viewport === "desktop" && p.sites.find(x => x.domain === c.domain)?.onboarding).map(c => c.domain)).size);
    // captures and gaps: one request a group of thirty brands each, never one a brand
    const narrow = s.asked.filter(a => a.select.startsWith("id,domain,source,captured_at,quarter:")), gapReads = s.asked.filter(a => a.table === "library_archive_gaps");
    expect(narrow.length).toBe(groups); expect(gapReads.length).toBe(groups);
    expect(narrow.every(a => a.domains !== null && a.domains.length <= READINESS_BRANDS_A_REQUEST && a.eq["page_type"] === "home" && a.eq["viewport"] === "desktop")).toBe(true);
    expect(s.asked.length).toBe(groups * 2 + whole.length);
    expect(s.asked.length).toBeLessThan(brands / 8);
    expect(s.most()).toBeGreaterThan(2);
    expect(s.most()).toBeLessThanOrEqual(READINESS_AT_ONCE * 2);
    expect(READINESS_AT_ONCE * 2).toBeLessThanOrEqual(6); // the host sends six requests at a time
    // the old reader: two requests a brand, one brand at a time, every capture whole
    const o = standIn(p.caps, p.gaps); await oldReadinessReport(o.db, p.sites, p.now);
    expect(o.most()).toBe(2); expect(o.asked.length).toBe(brands * 2);
    expect(o.asked.filter(a => a.select === "source,captured_at,signals").reduce((n, a) => n + a.rows, 0)).toBeGreaterThan(wholeRows * 3);
  });
  it("reads on past a thousand rows in a request, and still answers as the old reader did", async () => {
    const p = panel(41, 64, 45), s = standIn(p.caps, p.gaps);
    const is = plain(await readinessReport(s.db, p.sites, p.now));
    expect(is).toEqual(plain(await oldReadinessReport(standIn(p.caps, p.gaps).db, p.sites, p.now)));
    const narrow = s.asked.filter(a => a.select.startsWith("id,domain,source,captured_at,quarter:"));
    expect(narrow.some(a => a.rows === 1000 && a.range![0] === 0)).toBe(true);
    expect(narrow.some(a => a.range![0] === 1000 && a.rows > 0)).toBe(true);
    expect(is.ready.length).toBeGreaterThan(0);
  });
  it("fails as before when any read fails, and never calls a brand ready on a reading it could not get", async () => {
    const p = panel(31, 60);
    await expect(readinessReport(standIn(p.caps, p.gaps, { failOn: a => a.table === "library_archive_gaps" && !!a.domains?.includes(p.sites.filter(onboarding)[37]!.domain) }).db, p.sites, p.now)).rejects.toThrow("panel_readiness_read_failed");
    await expect(readinessReport(standIn(p.caps, p.gaps, { failOn: a => a.select === "id,signals" }).db, p.sites, p.now)).rejects.toThrow("panel_readiness_read_failed");
    await expect(readinessReport(standIn(p.caps, p.gaps, { failOn: a => a.select.startsWith("id,domain,source") }).db, p.sites, p.now)).rejects.toThrow("panel_readiness_read_failed");
    const full = plain(await readinessReport(standIn(p.caps, p.gaps).db, p.sites, p.now));
    expect(full.ready.length).toBeGreaterThan(0);
    // every newest live capture vanishes between the two reads: nobody is ready, and each says why
    const gone = new Set(p.caps.filter(c => c.source === "live").map(c => c.id));
    const none = plain(await readinessReport(standIn(p.caps, p.gaps, { dropIds: gone }).db, p.sites, p.now));
    expect(none.ready).toEqual([]);
    for (const d of full.ready) expect(none.waiting.find(w => w.domain === d)?.missing).toEqual(["latest live capture does not read clearly"]);
  });
});
