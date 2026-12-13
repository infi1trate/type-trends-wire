// One bounded, idempotent story build: load what exists (anonymous public reads), make candidates, score, plan, write
// at most a few "why it matters" lines inside the AI budget, and insert with ON CONFLICT DO NOTHING. Never runs in DEV runs.
import { historyRows as historyWalk, historyRowsSliced } from "../history.server";
import { decodeEntities } from "../entities";
import { forecastSiteTraits, type SiteRow } from "../forecast-signals";
import { canonical } from "../labels";
import type { EventRow, RebrandRow } from "../agency/changes";
import type { SignalRow } from "../signals";
import { allCandidates, archiveMeasured, type BuildInput, type RunRows, type WireIn } from "./candidates";
import { comparisonPair } from "../run-gap";
import { okRunRefs, runOutputIds } from "../real-runs";
import { readerRuns, realRuns as realRunsOf } from "../run-gap";
import { planStories, type Existing, type Planned } from "./score";
import { brandFolds, confirmedInput, followFolds, type Fold, type ShownStory } from "./editor";
import type { Check } from "../integrity";
import { siteKind } from "../brand-names";
import { knownFrom, validateWhy, WHY_PER_BUILD, WHY_PER_DAY } from "./why";
import { soWhatOf } from "./view";
import { CALL_BUDGET_MS } from "../jobs/steps";
import { REVERSAL_DAYS } from "../reversal";
import { basis as basisOf, label, storySectorName as sectorName } from "../labels";
import { seededNames } from "../brand-names";
import { sheetNumbers } from "./sheet";
import { writerFacts, type FactSource, type FactStory, type ShareBase } from "./writer-facts";
import { triedWriter, writeStories, writerIO, WRITER_CALL_MIN_MS, type WriterIO, type WriteResult } from "./writer.server";
import { AI_MODELS } from "../ai-models";
import type { Ctx } from "./candidates";
import { carouselEventIds, isShowcaseSector } from "../carousel";
import { buildNeedMs, cappedNeedMs, JOB_KEEPS_MS, newTiming, roomFor, tick, timed, timingDetail, type BuildPhase, type BuildTiming } from "./build-timing";
import { AFTER_PARTS, afterPlan, afterSettled, dropsPrint, numbersDue, writerRoom, type AfterMark, type AfterPart } from "./after-store";
import { desktopOf, pagesSideBySide } from "./load-plan";
import { AWAITING, DESKS_ON, isPending, type ReviewSummary } from "../newsroom/review";

/** Hard time budget for a build called at the end of a job; the rest waits for the next run. */
export const BUILD_BUDGET_MS = 20_000;
/** Incremental builds look back 7 days; the backfill script asks for 30. */
/** The review sheets stop being stored this long before the build's write deadline (room for the tail's own rows). */
export const SHEETS_END_MS = 1_500;
export const BUILD_DAYS = 7;
export { REAL_RUN_RULE } from "../run-gap";

export type StoryRowOut = {
  id: string; type: string; status: "published" | "held"; reason: string; score: number; components: unknown; why_ran: string; kicker: string; headline: string; deck: string | null;
  facts: unknown; why_line: string | null; why_model: string | null; why_at: string | null; sector: string | null; signal_keys: string[]; domains: string[]; evidence: unknown;
  source_ids: string[]; basis: string | null; happened_at: string;
};
export type WhyInput = Pick<Planned, "id" | "type" | "headline" | "deck" | "facts" | "signalKeys" | "domains"> & { stage?: string | null };
export type WhyWriter = { used: () => Promise<number>; write: (p: WhyInput, soWhatText: string, signal: AbortSignal) => Promise<{ line: string; model: string } | null> };
export type LineRow = { story_id: string; why_line: string; why_model: string; why_at: string };
/** A stored story with the editor's edits applied (state, and the shown text a fold compares against). */
export type ExistingShown = Existing & Partial<Pick<ShownStory, "headline" | "deck" | "facts" | "source_ids">>;
export type BuildDeps = {
  load: (o: { days: number; allRuns: boolean; realRunIds: number[]; timing?: BuildTiming }) => Promise<BuildInput>; existing: (sinceIso: string) => Promise<ExistingShown[]>; insert: (rows: StoryRowOut[]) => Promise<number>; why?: WhyWriter | null;
  /** The editor's headline calls for these events (stored, rule pass, model inside the budget); merged over the loaded calls. */
  calls?: (events: EventRow[], deadline: number, carousel?: ReadonlySet<number>) => Promise<Record<number, { call: string; reason: string }>>;
  /** Append the fold corrections (one brand, one story) as `correct` edits; returns how many were written. */
  appendFolds?: (folds: Fold[]) => Promise<number>;
  /** Stored published stories without a line yet, best first (lines left over after new stories go to these). */
  lineless?: (limit: number) => Promise<WhyInput[]>; insertLines?: (rows: LineRow[]) => Promise<number>;
  /** Give newly published stories their permanent numbers (story_numbers); returns how many were numbered. */
  assignNumbers?: (mark?: StepMark) => Promise<number>;
  /** 1 Dec · is a stored-published story without a number (one indexed read); absent = always number. */
  unnumbered?: () => Promise<boolean>;
  /** E2b · the writer: its I/O, and the stories to write now (fresh ones first, then published in the last seven days without a version
   *  newer than their last correction). */
  writer?: WriterIO | null; toWrite?: (freshIds: string[], limit: number) => Promise<FactStory[]>;
  /** V2 · published, numbered stories of the last 90 days, for the continuity ledger (read only when the writer runs). */
  prior?: () => Promise<import("./voice-guide").PriorStory[]>;
  /** E2c · count and base per "key|scope" for the latest run's shares (writer facts). */
  bases?: (runId: number, keys: string[], scopes: string[]) => Promise<Map<string, ShareBase>>;
  /** E2c · keep the crops each published story cites (story_kept_crops); returns how many were kept. */
  keepCrops?: () => Promise<number>;
  /** E2e · append the integrity verdicts that changed (change_checks, read by every tape surface); returns how many were written. */
  recordChecks?: (checks: Record<number, Check>, /** Roadmap 3 · the stored verdicts and marks the load read (integrity.server ChecksNow). */ known?: unknown) => Promise<number>;
  /** 1 Dec · stamp the judged changes' times (change_judged), oldest first until the deadline; returns how many. */
  stampJudged?: (ids: number[], judgedAt: string, deadline: number) => Promise<number>;
  /** E2g · append the count each census story runs on (census_counts) before the story is stored; a census whose count can't be recorded is not stored. */
  recordCensus?: (rows: import("../census").CensusRow[]) => Promise<number>;
  /** Append a kill to every published single-brand story told only by these reversed events (retire.ts reversedStory); returns how many. */
  retireReversed?: (eventIds: number[], identityIds: string[]) => Promise<number>;
  /** I3 · append a kill to every published story left without support once its changes are marked re-reads (retire.ts rereadRetire). */
  retireRereads?: (shown: ExistingShown[]) => Promise<number>;
  /** U4 · answer the open pitches from this build's plan and the rules' refusals (appends pitch_verdicts; never changes the plan). */
  pitches?: (view: Omit<import("./pitch").EngineView, "numberOf">) => Promise<number>;
  /** N2 · the desks: standards then the editor in chief on the stories waiting for review (and published ones whose facts changed),
   *  with the build's own loaded input for the facts sheets. Never fails the build. */
  review?: (r: { input: BuildInput; ctx: Ctx }, deadline: number) => Promise<ReviewSummary>;
  /** N4c · the review pass's facts sheets: the build stores the sheet it has for each story waiting for review (only when it changed);
   *  the reviews themselves run in their own scheduled pass. Returns how many sheets it wrote. */
  sheets?: (r: { input: BuildInput; ctx: Ctx }, deadline: number, mark?: StepMark) => Promise<number>;
  /** N5 · store the facts sheet each new written text was written from (review_sheets), so a published story is later checked against
   *  the facts it was written with, never today's live counts. Never fails the build. */
  writtenSheets?: (rows: { story_id: string; sheet: unknown }[]) => Promise<number>;
  /** N2 · store the stories the engine would run as held, awaiting review (the real store, with or without model calls). */
  awaitReview?: boolean;
};
export type BuildOptions = { dev?: boolean; days?: number; allRuns?: boolean; budgetMs?: number; aiPerBuild?: number; realRunIds?: number[]; now?: () => number;
  /** U4 · the desk asking now: a run that writes nothing, whose pitch answers say "would run" instead of "ran". */ pitchDry?: boolean;
  /** When the writer must stop starting calls (absolute ms); default the build's own budget. */ writeDeadline?: number;
  /** Story build room · where the time goes (filled as the build runs; read on a time-out too). */ timing?: BuildTiming; /** Roadmap 3 · counts every request the build makes, on every client (its own; never a process-wide one). */ meter?: import("../mcp/supabase").RequestMeter; /** after-store.ts · the build is settled (inputs unchanged since parts last all ran ok). */ after?: { pitch?: number | null; editsMoved?: boolean; settled: boolean; lastWireDrops: string | null }; writerPerBuild?: number; writeLimit?: number };
export type BuildResult = { ok: true; /** after-store.ts · every part that ran succeeded; which ran; the news-refusal print pitches read. */ after_ok?: boolean; after_ran?: string[]; wire_drops?: string; /** P2 · stage changes and crossovers recorded as "more homepages read, not a change" (never built). */ more_read?: string[]; desks?: ReviewSummary; sheets?: number; checks_recorded?: number; retired_reread?: number; pitched?: number; skipped?: "dev" | "held"; kept_crops?: number; retired_reversed?: number; folded?: number; considered: number; inserted: number; published: number; held: number; why_lines: number; timed_out: boolean; news_kept: number; news_dropped: number; news_drops?: import("./candidates").NewsDrops; numbered?: number; plan?: Planned[]; texts?: Pick<WriteResult, "written" | "checked" | "calls" | "skipped"> & { rows?: WriteResult["rows"] } };

/** N2 · a story the engine would run is stored held, awaiting review: standards, then the editor in chief, release it through the door.
 *  Launches (shown only in New on the scene, never ranked) are stored as before. */
export const toRow = (p: Planned, why: { line: string; model: string; at: string } | null, o: { desks?: boolean } = {}): StoryRowOut => ({
  id: p.id, type: p.type, ...(o.desks && p.status === "published" && p.type !== "launch" ? { status: "held" as const, reason: AWAITING } : { status: p.status, reason: p.reason }), score: p.score, components: p.components, why_ran: p.whyRan, kicker: p.kicker, headline: p.headline, deck: p.deck,
  facts: p.facts, why_line: why?.line ?? null, why_model: why?.model ?? null, why_at: why?.at ?? null, sector: p.sector, signal_keys: p.signalKeys, domains: p.domains,
  evidence: p.evidence, source_ids: p.sourceIds, basis: p.basis, happened_at: p.happenedAt,
});

/** The writer's jobs for these stories, with the facts a build gives them: counts and bases behind each share, continuity lines (V2).
 *  Shared by the build and the writer pass (writer-pass.server.ts), so both write from the same fact sheet. */
export async function writerJobs(stories: FactStory[], input: BuildInput, ctx: Ctx, deps: Pick<BuildDeps, "bases" | "prior">, clock: () => number = Date.now) {
  const keys = [...new Set(stories.flatMap(st => st.signal_keys.slice(0, 3).map(canonical)))], scopes = [...new Set(["all", ...stories.map(st => st.sector).filter((x): x is string => !!x)])];
  const bases = ctx.cur && keys.length && deps.bases ? await deps.bases(ctx.cur.id, keys, scopes).catch(() => new Map<string, ShareBase>()) : new Map<string, ShareBase>();
  const src = factSource(input, ctx, bases);
  const prior = deps.prior ? await deps.prior().catch(() => []) : [];
  const { continuityLines, withContinuity } = await import("./voice-guide"), { brandName } = await import("../brand-names");
  const jobs = stories.map(st => { const w = writerFacts(st, src); return { story: st, ...w, facts: withContinuity(w.facts, continuityLines(st, prior, clock(), d => brandName(d, null))) }; });
  return { jobs, src };
}

/** The pure-ish core with injected I/O (tests run it against memory stores). */
/** 1 Dec · the time stamping judged changes may take; what is left is judged again next build. */
export const STAMP_MS = 1_500;
export async function runBuild(deps: BuildDeps, o: BuildOptions = {}): Promise<BuildResult> {
  const empty = { considered: 0, inserted: 0, published: 0, held: 0, why_lines: 0, timed_out: false, news_kept: 0, news_dropped: 0 };
  if (o.dev) return { ok: true, skipped: "dev", ...empty };
  const clock = o.now ?? Date.now, start = clock(), budget = o.budgetMs ?? BUILD_BUDGET_MS, days = o.days ?? BUILD_DAYS;
  const T = o.timing;
  const raw = await timed(T, "load", () => deps.load({ days, allRuns: !!o.allRuns, realRunIds: o.realRunIds ?? [], ...(T ? { timing: T } : {}) }));
  const integrityOut = confirmedInput(raw).unconfirmed;
  // E2e: the verdicts are stored first (every tape surface reads them), then only the passing part of each change goes on (integrity.ts).
  let recordedOk = false;
  const checksRecorded = raw.checks && deps.recordChecks ? await timed(T, "record_checks", () => deps.recordChecks!(raw.checks!, T?.checksKnown).then(n => { recordedOk = true; return n; }, () => 0)) : 0;
  // 1 Dec · judged changes are stamped only once their verdicts are stored, so a stamped change always has its verdict on record.
  if (recordedOk && T?.judged?.length && deps.stampJudged) await timed(T, "record_checks", () => deps.stampJudged!(T.judged!, T.judgedAt ?? new Date(start).toISOString(), clock() + STAMP_MS).catch(() => 0));
  const loaded = confirmedInput(raw).input;
  // Headline calls first (they decide which headline changes count), inside a third of the budget; failures leave the change uncounted.
  const kinds = new Map(loaded.sites.map(x => [x.domain, x.kind ?? null]));
  const rotating = carouselEventIds(loaded.events, new Set(loaded.carousel ?? []));
  const fresh = deps.calls ? await timed(T, "calls", () => deps.calls!(loaded.events.filter(e => siteKind(e.domain, kinds.get(e.domain)) === "standard"), start + budget / 3, rotating).catch(() => ({}))) : {};
  const input: BuildInput = { ...loaded, calls: { ...(loaded.calls ?? {}), ...fresh } };
  const existing = await timed(T, "existing", () => deps.existing(new Date(Date.parse(input.now) - (days + 30) * 864e5).toISOString()));
  const { candidates, ctx, newsDropped, newsKept, newsDrops, reversed, reversedIdentity, follows, moreRead, notNew, notSteady } = await timed(T, "candidates", async () => { const c = allCandidates(input); await tick(T); return c; });
  const allShare = (k: string) => ctx.row(ctx.cur, canonical(k))?.current_share ?? null;
  const tracked = new Set(input.sites.map(s => s.domain));
  // One brand, one story: a later change to a brand with a published story in the window becomes a correction to that story.
  const shown: ShownStory[] = existing.filter(e => e.headline != null).map(e => ({ id: e.id, type: e.type, state: e.state ?? e.status, happened_at: e.happened_at, domains: e.domains, headline: e.headline!, deck: e.deck ?? null, facts: e.facts ?? [], source_ids: e.source_ids ?? [] }));
  const planStart = clock();
  const { folds, told } = brandFolds(candidates, shown, input.now);
  // W1c: a page that followed its homepage adds its one fact to the brand's own stored story, published or held (append-only edit).
  folds.push(...followFolds(follows ?? [], shown, folds, input.now));
  const plan = planStories(candidates, existing, { tierOf: k => ctx.tiers.get(canonical(k)) ?? null, rankOf: d => ctx.rank.get(d) ?? null, tracked: d => tracked.has(d), covered: ctx.covered, shareOf: allShare }, { told });
  // AI lines: the top published new stories, then stored ones still without a line, inside the per-build and per-day caps, only while time remains.
  await tick(T);
  if (T) T.ms.plan = clock() - planStart;
  const lines = new Map<string, { line: string; model: string; at: string }>(), later: LineRow[] = [];
  let timedOut = false;
  const whyStart = clock();
  if (deps.why && (o.aiPerBuild ?? WHY_PER_BUILD) > 0) {
    let left = Math.max(0, Math.min(o.aiPerBuild ?? WHY_PER_BUILD, WHY_PER_BUILD, WHY_PER_DAY - await deps.why.used()));
    const fresh = plan.filter(p => p.status === "published" && p.type !== "launch").sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, left);
    const old = deps.lineless && left > fresh.length ? await deps.lineless(left - fresh.length) : [];
    const todo: (WhyInput & { fresh: boolean })[] = [...fresh.map(p => ({ ...p, fresh: true })), ...old.map(p => ({ ...p, fresh: false }))];
    const remaining = budget - (clock() - start) - 3000;
    if (todo.length && remaining > 2000) {
      const signal = AbortSignal.timeout(remaining), known = knownFrom(input.sites, ctx.tiers.keys());
      const out = await Promise.all(todo.map(p => deps.why!.write(p, soWhatOf(p), signal).catch(() => null)));
      out.forEach((r, i) => {
        const p = todo[i]!; left--; if (!r) return;
        const v = validateWhy(r.line, p, known); if (!v.ok) return;
        const at = new Date(clock()).toISOString();
        if (p.fresh) lines.set(p.id, { line: v.line, model: r.model, at }); else later.push({ story_id: p.id, why_line: v.line, why_model: r.model, why_at: at });
      });
    } else if (todo.length) timedOut = true;
  }
  if (T) T.ms.why = clock() - whyStart;
  let rows = plan.map(p => toRow(p, lines.get(p.id) ?? null, { desks: !!deps.awaitReview && DESKS_ON }));
  // E2g: a census story is stored only once the count it runs on is recorded (the next census compares with that count).
  const census = plan.filter(p => p.status === "published" && p.census);
  if (census.length && deps.recordCensus) {
    const ok = await timed(T, "census_record", () => deps.recordCensus!(census.map(p => ({ ...p.census!, story_id: p.id }))).then(() => true, () => false));
    if (!ok) { const drop = new Set(census.map(p => p.id)); rows = rows.filter(r => !drop.has(r.id)); }
  }
  const inserted = rows.length ? await timed(T, "store", () => deps.insert(rows)) : 0;
  const afterStart = clock();
  // After-store parts (after-store.ts): on a settled build that stored nothing, a part with no work is skipped; otherwise each runs as before.
  const wireDrops = dropsPrint(newsDrops ?? null);
  const run = afterPlan({ settled: !!o.after?.settled, inserted, laterLines: later.length, reversed: reversed.length, folds: folds.length, checksRecorded, wireDrops, lastWireDrops: o.after?.lastWireDrops ?? null, ...(o.after?.pitch !== undefined ? { pitch: o.after.pitch } : {}) });
  let afterOk = true;
  const part = <V>(name: AfterPart, on: boolean, work: () => Promise<V>, none: V, quiet = true): Promise<V> => on ? timed(T, `after_${name}` as BuildPhase, () => quiet ? work().catch(() => { afterOk = false; return none; }) : work()) : Promise.resolve(none);
  // The lines' insert was never caught (a failure fails the build), as before.
  const linesLater = await part("lines", run.lines && !!deps.insertLines, () => deps.insertLines!(later), 0, false);
  // Numbers come after the insert so a story is numbered once it is published; a failure here never fails the build (the next build retries).
  // 1 Dec · each read of the numbering is timed onto the finish row (numbers_*_ms): the four reads take under 0.1 s in the database but the
  // part took 3.2 to 7.2 s on live builds, and the next step is to see which read waits.
  const numbersMark: StepMark | undefined = T ? (k, ms) => { T.counts = { ...T.counts, [`numbers_${k}_ms`]: ms }; } : undefined;
  const numbered = await part("numbers", run.numbers && !!deps.assignNumbers, async () => {
    // 13 Dec · this one read waits about 2 s on live builds and takes 2 ms in the database. Where the wait is: how many of the build's
    // requests were still out when it was called (six lanes), then fetch → headers, then headers → parsed body.
    const t0 = clock(), outBefore = o.meter?.out, un = deps.unnumbered ? await deps.unnumbered() : true, total = clock() - t0, last = o.meter?.last;
    const due = !deps.unnumbered || numbersDue({ unnumbered: un, inserted, editsMoved: o.after?.editsMoved ?? true });
    numbersMark?.("unnumbered", total);
    if (T && deps.unnumbered && last?.target === "stories") T.counts = { ...T.counts, numbers_unnumbered_head_ms: Math.round(last.ms), numbers_unnumbered_body_ms: Math.max(0, Math.round(total - last.ms)), numbers_unnumbered_out_before: outBefore ?? 0 };
    // TEMPORARY (13 Dec, step D; remove once read): the identical read once more. If this one is fast, the first one's 2 s is time booked
    // from before it (the build's own computing); if it is also about 2 s, the request itself is slow at the database API.
    if (T && deps.unnumbered) { const t1 = clock(); await deps.unnumbered().catch(() => true); T.counts = { ...T.counts, numbers_unnumbered_again_ms: clock() - t1 }; }
    return due ? deps.assignNumbers!(numbersMark) : 0;
  }, 0);
  // E2c: a published story keeps the crops it cites (never fails the build; the next build retries).
  const kept = await part("kept_crops", run.kept_crops && !!deps.keepCrops, () => deps.keepCrops!(), 0);
  // A change back retires the story that already ran on the change it reverses (append-only kill edits; never fails the build).
  const retired = await part("retire", run.retire && !!deps.retireReversed, () => deps.retireReversed!(reversed, reversedIdentity), 0);
  const folded = await part("folds", run.folds && !!deps.appendFolds, () => deps.appendFolds!(folds), 0);
  // I3: a story whose changes turned out to be AI re-reads is re-checked on what still passes (append-only; never fails the build).
  const reread = await part("reread", run.reread && !!deps.retireRereads, () => deps.retireRereads!(existing), 0);
  // U4: pitches are answered from the plan just made (after numbering, so a pitch that ran gets its number); never fails the build.
  const pitched = await part("pitches", run.pitches && !!deps.pitches, () => deps.pitches!(pitchView(plan, existing, integrityOut, rotating, input, !!o.pitchDry)), 0);
  const afterRan = AFTER_PARTS.filter(k => run[k]);
  // N2 · the desks review what is ready (drafted in an earlier build, or the writer cannot write it now) before the writer drafts the
  // new stories; their calls stop with time left for the writer. Released stories get their numbers and kept crops at once.
  if (T) T.ms.after_store = clock() - afterStart;
  let desks: ReviewSummary | undefined, numberedAfter = 0, keptAfter = 0;
  if (deps.review && DESKS_ON) await timed(T, "desks", async () => {
    desks = await deps.review!({ input, ctx }, (o.writeDeadline ?? start + budget) - 15_000).catch(() => undefined);
    if (desks?.released.length) { numberedAfter = deps.assignNumbers ? await deps.assignNumbers().catch(() => 0) : 0; keptAfter = deps.keepCrops ? await deps.keepCrops().catch(() => 0) : 0; }
  });
  // The sheets may use the build's time up to SHEETS_END_MS before the write deadline. They used to stop 15 s before it, to leave the
  // story writer its call; since the writer has its own pass (26 Nov) that reserve only starved the sheets: at 566 brands the build
  // reaches this line later than 15 s before the deadline, so no sheet was stored ("0 sheets" on every build) and the review pass
  // read stories without one (census:sale:2026-W49, 29 Nov).
  // 1 Dec · the sheets step took 4 to 6 s on builds that wrote no sheet: how many sheets it rebuilt and how long each part took go on the finish row (sheets_*).
  const sheetsMark: StepMark | undefined = T ? (k, n) => { T.counts = { ...T.counts, [`sheets_${k}`]: n }; } : undefined;
  const sheets = deps.sheets && DESKS_ON ? await timed(T, "sheets", () => deps.sheets!({ input, ctx }, (o.writeDeadline ?? start + budget) - SHEETS_END_MS, sheetsMark).catch(() => undefined)) : undefined;
  // The writer comes last: every story above is already stored with its template text, so nothing waits on it and a failure changes nothing.
  let texts: BuildResult["texts"];
  const writerIo = deps.writer, toWrite = deps.toWrite;
  if (writerIo && toWrite && writerRoom(o.writeDeadline ?? start + budget, clock(), WRITER_CALL_MIN_MS)) await timed(T, "writer", async () => {
    try {
      const fresh = plan.filter(p => p.status === "published" && p.type !== "launch").sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).map(p => p.id);
      const stories = await toWrite(fresh, o.writeLimit ?? 12);
      // E2c: the count and base behind each share the writer may cite (one read for the stories being written; none = the share alone).
      const { jobs, src } = await writerJobs(stories, input, ctx, deps, clock);
      const r = await writeStories(jobs, writerIo, { names: src.known }, { deadline: o.writeDeadline ?? start + budget, now: clock, ...(o.writerPerBuild != null ? { perBuild: o.writerPerBuild } : {}) });
      texts = { written: r.written, checked: r.checked, calls: r.calls, skipped: r.skipped, rows: r.rows };
      if (r.written && deps.writtenSheets) await deps.writtenSheets(r.rows.flatMap(x => { const j = jobs.find(y => y.story.id === x.story_id); return j ? [{ story_id: x.story_id, sheet: j.facts }] : []; })).catch(() => 0);
    } catch { texts = { written: 0, checked: 0, calls: 0, skipped: 0 }; }
  });
  return { ok: true, after_ok: afterOk && !timedOut, after_ran: afterRan, wire_drops: wireDrops, ...(desks ? { desks } : {}), ...(sheets != null ? { sheets } : {}), checks_recorded: checksRecorded, numbered: numbered + numberedAfter, ...(deps.pitches ? { pitched } : {}), kept_crops: kept + keptAfter, ...(texts ? { texts } : {}), retired_reversed: retired, ...(deps.retireRereads ? { retired_reread: reread } : {}), folded, considered: candidates.length, inserted, published: plan.filter(p => p.status === "published").length, held: plan.filter(p => p.status === "held").length, why_lines: lines.size + linesLater, timed_out: timedOut || clock() - start > budget, news_kept: newsKept, news_dropped: newsDropped, news_drops: newsDrops, ...(moreRead?.length ? { more_read: moreRead.map(m => `${m.id}: ${m.reason} (${m.earlier.read ?? "?"} homepages read in run ${m.earlier.run}, ${m.later.read ?? "?"} in run ${m.later.run})`) } : {}), ...(notNew?.length ? { not_new: notNew.map(m => `${m.id}: ${m.reason}${m.quarter ? ` (${m.quarter.q}: ${(m.quarter.share * 100).toFixed(1)}% of ${m.quarter.read} homepages read)` : ""}`) } : {}), ...(notSteady?.length ? { not_steady: notSteady.map(m => `${m.id}: ${m.reason} (${m.field}, ${m.scope})`) } : {}), plan };
}

/** What the writer may know about the stories of this build: the loaded events, captured copy, headline calls, names and library numbers. */
/** U4 · what the pitch check reads from one build: the plan, the stories stored before it, and the three rules' refusals. */
export function pitchView(plan: Planned[], existing: ExistingShown[], unconfirmed: { id: number; failed: string[] }[], rotating: ReadonlySet<number>, input: BuildInput, dry: boolean): Omit<import("./pitch").EngineView, "numberOf"> {
  const kinds = new Map(input.sites.map(x => [x.domain, siteKind(x.domain, x.kind ?? null)])), sectors = new Map(input.sites.map(x => [x.domain, x.sector ?? null]));
  const evs = new Map(input.events.map(e => [e.id, e.domain]));
  return {
    plan, dry, rotating, unconfirmed: unconfirmed.map(u => ({ id: u.id, failed: u.failed.map(String) })),
    stories: existing.map(e => ({ id: e.id, state: e.state ?? e.status, headline: e.headline ?? e.id, domains: e.domains, signalKeys: e.signal_keys, sourceIds: e.source_ids ?? [], type: e.type })),
    kindOf: d => kinds.get(d) ?? siteKind(d), showcase: d => isShowcaseSector(sectors.get(d) ?? null), eventDomain: id => evs.get(id) ?? null,
  };
}
export function factSource(input: BuildInput, ctx: Ctx, bases: ReadonlyMap<string, ShareBase> = new Map()): FactSource {
  const events = new Map([...(input.history ?? []), ...input.events].map(e => [e.id, e]));
  const names = new Map(input.sites.map(x => [x.domain, x.name]));
  const known = [...new Set([...seededNames(), ...input.sites.map(x => x.name).filter((n): n is string => !!n)])];
  // E2c: every share carries its own count and base ("4 of 29"), never the number of tracked brands. U2b: the count is the run's own
  // latest-quarter sample (the one white-space candidates are judged on), so the sheet, the stored lines and the page agree.
  // A story with its own run (a white space, a breakout) counts from that run, the one its stored lines and stage came from.
  const numbers = (keys: string[], sector: string | null, runId?: number | null) => {
    const own = runId != null ? ctx.runs.find(r => r.id === runId) ?? null : null;
    return sheetNumbers((k, scope) => ctx.row(own ?? ctx.cur, k, scope), keys, sector, own && own.id !== ctx.cur?.id ? new Map() : bases);
  };
  return { events, texts: new Map(Object.entries(input.texts ?? {}).map(([k, v]) => [Number(k), v])), calls: input.calls ?? {}, names, known, numbers };
}

// ---- Real I/O ---------------------------------------------------------------------------------------------------
const HIST = "domain,quarter,sector,captured_at,theme,h1_family,webfont,h1_tracking,css_features,frameworks,hero_media,ai_tags,h1_size_px,cta_radius_bucket,whitespace_ratio";
/** Range reads, 1,000 rows a request, one page after another (same rows, same order, same 50,000 cap: load-plan.ts). Roadmap 3: they
 *  went three 500-row pages side by side, which made three requests for every read however few rows it had; the load waits on its
 *  number of requests (six lanes), not on any one of them. */
const pages = <T,>(f: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, _size = 1000) => pagesSideBySide<T>(f, 1000, 1);

export async function loadInput(o: { days: number; allRuns: boolean; realRunIds: number[]; /** Fixed "now" (the golden fixture); default the clock. */ now?: number; timing?: BuildTiming; /** Roadmap 3 · the build's meter (every client) and its own service-role client. */ meter?: import("../mcp/supabase").RequestMeter; admin?: Admin;
  /** Roadmap 3 · `plain`: the readers as they were before the database functions and stored inputs (tests and comparisons). `store`: the
   *  stored inputs to use instead of reading them (tests and comparisons). `onSave`: told each input this load would store. */
  plain?: boolean; store?: import("./build-inputs.server").BuildStore; onSave?: (key: string, print: unknown, value: unknown) => void }): Promise<BuildInput> {
  const T = o.timing, B = o.meter, withB = B ? { meter: B } : {}, fn = !o.plain;
  const save = async (key: string, print: Record<string, unknown>, value: unknown) => { o.onSave?.(key, print, value); if (o.admin && !o.store) await (await import("./build-inputs.server")).saveBuildInput(o.admin, key as never, print, value); };
  const saves: Promise<unknown>[] = [];
  const { supabaseAnon, newRequestMeter } = await import("../mcp/supabase");
  // Roadmap 3 · how many reads one load makes and how many were out at once (the host sends six at a time). Stored as load_requests and
  // load_most_at_once in the run row: the carousel and rebrands reads took the same 3 s in every build, which reads as waiting, not work.
  const meter = T ? newRequestMeter(B) : B;
  const db = supabaseAnon(meter ? { meter } : {}), now = o.now ?? Date.now(), since = new Date(now - o.days * 864e5).toISOString();
  // Real runs, newest first: the latest three (tiers read the two before the latest) plus the gap partner for shifts and crossovers.
  // Story build room · nothing below waits for what it does not read: library_events is read once (every viewport; its desktop part is the
  // build's events, load-plan.ts desktopOf), and the checks (6 s of 12 at 566 brands) and the census start at once beside the other reads.
  // A failed read still fails the build when it is awaited (fail closed); the early catch only keeps an unawaited failure from escaping.
  const early = <X,>(p: Promise<X>) => { p.catch(() => undefined); return p; };
  // Roadmap 3 · C1 · the small tables several parts read are read once here and handed down (13 Dec: library_sites was read 11 times
  // in one build, forecast_runs and each run-output table twice, the window's wire twice): every library_sites row in domain order,
  // the newest ok runs with their outputs, and the wire from the quiet change's 14 days before the window to now.
  type SiteIn = { domain: string; name: string | null; sector: string; active: boolean; last_snapshot_at: string | null; site_kind: string | null; panel_since: string | null };
  const sitesP = early(pagesSideBySide<SiteIn>((f, t) => db.from("library_sites").select("domain,name,sector,active,last_snapshot_at,site_kind,panel_since").order("domain").range(f, t) as never, 1000, 1));
  const sectorsP = early(sitesP.then(rows => new Map(rows.map(r => [r.domain, r.sector])) as ReadonlyMap<string, string>));
  const okRunsP = early((async () => { const ok = await okRunRefs(db as never); return { ok, outputs: await runOutputIds(db as never, ok.map(r => r.id)) }; })());
  const { QUIET_WINDOW_DAYS } = await import("./quiet");
  const WIRE_COLS = "id,title,url,source,source_kind,published_at,excerpt";
  const wideWireP = early(timed(T, "wire", () => pagesSideBySide<WireIn>((f, t) => db.from("wire_items").select(WIRE_COLS).in("source_kind", ["rss", "hn", "bluesky"]).gte("published_at", new Date(now - (o.days + QUIET_WINDOW_DAYS) * 864e5).toISOString()).lte("published_at", new Date(now).toISOString()).order("id").range(f, t) as never, 1000, 1)));
  // Roadmap 3 · the source tables' print and the stored inputs (two requests, never fail; without them every input is computed as before).
  const storeP = o.store ? Promise.resolve(o.store) : o.admin && fn ? import("./build-inputs.server").then(m => m.readBuildStore(o.admin)) : import("./build-inputs.server").then(m => m.NO_STORE);
  const allEventsP = early(timed(T, "events", () => pages<EventRow & { viewport: string | null }>((f, t) => db.from("library_events").select("id,domain,type,before,after,detected_at,source,page_type,viewport,summary,snapshot_id,prev_snapshot_id").eq("source", "live").gte("detected_at", new Date(now - (o.days + REVERSAL_DAYS) * 864e5).toISOString()).order("id").range(f, t) as never)));
  // E2e: every live change of the window (both viewports, every page) judged against the stored live captures. A failure fails the
  // build (fail closed: no change reaches a story unchecked).
  const checksP = early(allEventsP.then(ev => timed(T, "checks", async () => {
    const at = new Date().toISOString(), r = await (await import("../integrity.server")).computeChecksOnce(db, ev, undefined, o.admin as never, () => sectorsP, fn);
    if (T) T.judgedAt = at;
    if (T && r.known) T.checksKnown = r.known;
    if (T) { T.judged = r.judged; T.counts = { ...T.counts, checks_judged: r.judged.length, checks_reused: r.reused, rebrands_judged: 0, rebrands_reused: 0 }; }
    return r.checks;
  })));
  // E2g: the census captures and stored counts (a failure means no census this build; everything else is unaffected).
  const censusP = early(timed(T, "census", async () => (await import("../census.server")).censusInput(db, now, { sites: sitesP }).catch(() => null)));
  const runsP = early(timed(T, "runs", async () => {
  const { ok, outputs } = await okRunsP;
  const realRuns = realRunsOf(ok, outputs, o.realRunIds).map(r => ({ id: r.id, computed_at: r.at, step: r.step ?? null })).reverse();
  const pair = comparisonPair(realRuns.map(r => ({ id: r.id, at: r.computed_at, step: r.step })));
  const inWindow = realRuns.filter(r => r.computed_at >= since), pick = o.allRuns ? realRuns.slice(0, inWindow.length + 1) : realRuns.slice(0, 3);
  const chosen = [...new Map([...pick, ...realRuns.filter(r => r.id === pair?.earlier.id)].map(r => [r.id, r])).values()].sort((a, b) => a.id - b.id);
  // Roadmap 3 · a stored run's rows never change: each run the build reads is kept in a slot of story_build_inputs (one request for
  // the build's slots) and read from the forecasts table only the first time (two 1,000-row pages a run, about 0.65 s each).
  const { runSlot, runPrint, runRowsStored } = await import("./build-inputs");
  const slots = o.store ? o.store.stored : o.admin && fn ? await (await import("./build-inputs.server")).readRunSlots(o.admin, chosen.map(r => runSlot(r.id))) : new Map<string, import("./build-inputs").StoredInput>();
  let runsStored = 0;
  const rowsOf = async (id: number): Promise<SignalRow[]> => {
    const kept = fn ? runRowsStored<SignalRow>(slots.get(runSlot(id)), id) : null;
    if (kept) { runsStored++; return kept; }
    const rows = await (await import("../forecast-rows.server")).forecastRunRows(id, withB);
    if (fn && rows.length) saves.push(save(runSlot(id), runPrint(id, rows.length), rows).catch(() => false));
    return rows;
  };
  const runs: RunRows[] = await Promise.all(chosen.map(async r => ({ id: r.id, at: r.computed_at, step: r.step, rows: (await rowsOf(r.id)).map(x => ({ ...x, present: Array.isArray(x.present) ? x.present : [], sites: typeof x.sites === "number" ? x.sites : null, usable: typeof x.usable === "number" ? x.usable : null })) })));
  // P2b · the crossover rule reads the later run's stored quarters, only for the rows that pass every other crossover check.
  {
    const { context: ctxOf, crossoverQuarterNeeds } = await import("./candidates"), { forecastRowQuarters } = await import("../forecast-rows.server");
    const needs = crossoverQuarterNeeds(ctxOf({ now: new Date(now).toISOString(), runs, events: [], rebrands: [], alerts: [], wire: [], launches: [], sites: [], archive: [], trendsetters: [] }));
    for (const runId of [...new Set(needs.map(n => n.run))]) {
      const got = await forecastRowQuarters(runId, needs.filter(n => n.run === runId), withB), run = runs.find(r => r.id === runId);
      for (const r of run?.rows ?? []) { const q = got.get(`${r.dimension}:${r.value}|${r.scope}`); if (q !== undefined) r.quarters = q; }
    }
  }
  if (T) T.counts = { ...T.counts, runs_stored: runsStored };
  return { runs, chosen };
  }));
  // The run reader pages read (readerRuns, as rebrands.server chooses it) and its ok rows when the build has read that run.
  const readerRunP = early(okRunsP.then(async ({ ok, outputs }) => { const id = readerRuns(ok, realRunsOf(ok, outputs)).latest?.id ?? -1, run = (await runsP).runs.find(r => r.id === id); return { id, rows: run ? run.rows.filter(x => x.status === "ok") as import("../rebrands").ForecastIn[] : null }; }));
  const panelP = sitesP.then(rows => new Set(rows.filter(r => r.active && r.panel_since != null).map(r => r.domain)));
  const restP = early(Promise.all([
    timed(T, "wire", () => db.from("wire_items").select("id,title,url,source,source_kind,published_at,excerpt,ref").eq("source_kind", "alert").gte("published_at", since).order("id").limit(500)),
    // PH1 · only launches over the line (votes floor and slug's beat, launches.ts) are candidates; the rest stay wire items.
    timed(T, "wire", () => db.from("wire_items").select("id,title,url,source,source_kind,published_at,excerpt,votes,topics").eq("source_kind", "producthunt").gte("published_at", since).order("id").limit(200)
      .then(async r => ({ ...r, data: r.data ? r.data.filter((await import("../launches")).onTheLine) : r.data }))),
    // The panel set (R2a: active with panel_since, as panelHistoryRows reads it) comes from the sites read above instead of two more
    // reads of library_sites; each history read walks its rows in domain slices side by side (same rows, same order).
    timed(T, "sites_history", () => Promise.all([(fn ? historyWalk : historyRowsSliced)<SiteRow & { captured_at: string | null; domain: string }>(db, HIST, { now: true }), panelP]).then(([r, p]) => r.filter(x => p.has(x.domain)))),
    timed(T, "sites_history", () => Promise.all([(fn ? historyWalk : historyRowsSliced)<SiteRow & { domain: string }>(db, HIST, { now: false }), panelP]).then(([r, p]) => r.filter(x => p.has(x.domain)))),
    timed(T, "sites_history", async (): Promise<{ data: { domain: string; rank: number }[] | null; error: unknown }> => { const latest = (await runsP).chosen.at(-1)?.id ?? null; return latest == null ? { data: [], error: null } : await db.from("trendsetters").select("domain,rank").eq("run_id", latest).order("rank"); }),
    // Roadmap 3 · the live rebrands without their wire match are stored against the tables they are computed from and the run; a
    // wire-only build reads them from the store. No print, no row, another print or a malformed value: computed now (never "none").
    timed(T, "rebrands", async () => {
      const m = await import("../rebrands.server"), given = { sites: sitesP, run: readerRunP };
      if (!fn) return (await m.liveRebrandsForBuild({ ...withB, given, plain: true })).rows;
      const [{ sources, stored }, { inputPrint, reusable, rebrandsStored }, run] = await Promise.all([storeP, import("./build-inputs"), readerRunP]);
      const print = inputPrint("rebrands", sources, { run: run.id }), hit = stored.get("rebrands"), kept = reusable(hit, print) ? rebrandsStored<import("../rebrands").Rebrand>(hit.value) : null;
      if (T) T.counts = { ...T.counts, rebrands_stored: kept ? 1 : 0 };
      if (kept) return kept;
      const got = await m.liveRebrandsForBuild({ ...withB, given });
      if (print && !got.partial) saves.push(save("rebrands", print, got.rows).catch(() => false));
      return got.rows;
    }),
  ]));
  // From REVERSAL_DAYS before the window, so a change back inside the window finds the change it reverses (reversal.ts).
  // library_events itself (the feed view keeps only the latest 200 rows, which a busy day overruns); sector comes from library_sites.
  // The texts and carousel reads need only the events and the sites, so they start as soon as those two are in (they used to start
  // after the rebrands read: 3.3 s and 3.3 s one after the other were the load's length on 13 Dec).
  const [historyRows, sites] = await Promise.all([allEventsP.then(ev => desktopOf(ev) as EventRow[]), timed(T, "sites_history", () => sitesP)]);
  // I3b: changes count only for brands tracked now (an inactive brand is never a story candidate).
  // R2a: and only for panel brands; an onboarding brand's changes are stored but never enter the story queue (first-run noise).
  // R2c: and only from the moment the brand joined (panel.ts sinceJoined): a panel step must not release a new brand's onboarding
  // days into the story queue as if they had just happened.
  const sectorOf = new Map(sites.filter(x => x.active && x.panel_since).map(x => [x.domain, x.sector]));
  const joinedAt = new Map(sites.filter(x => x.active && x.panel_since).map(x => [x.domain, x.panel_since as string]));
  const history = (await import("../panel")).sinceJoined(historyRows, joinedAt).map(e => ({ ...e, sector: sectorOf.get(e.domain) ?? null })), events = history.filter(e => e.detected_at >= since);
  const textsP = early(Promise.all([
    timed(T, "texts", () => timed(T, "texts_snap", async () => (await import("../promo.server")).snapshotTexts(db, events.flatMap(e => [e.snapshot_id, e.prev_snapshot_id]), { fn }))),
    timed(T, "texts", () => timed(T, "texts_calls", async () => (await import("./headline-call.server")).storedCalls(db as never, events.filter(e => e.type === "message_pivot").map(e => e.id)).catch(() => ({})))),
    // E2c: snapshots whose first screen is a carousel (a failure reads as none: changes are judged as before).
    timed(T, "texts", () => timed(T, "texts_carousel", async () => (await import("../carousel.server")).carouselSnapshots(db, events.flatMap(e => [e.snapshot_id, e.prev_snapshot_id]), { fn }).catch(() => new Set<number>()))),
  ]));
  const [alerts, launches, now_, archive, setters, liveRebrands] = await restP;
  // The window's rebrands get their wire match here (one read of the wire around their confirmations; none when there are none).
  const panelRebrands = liveRebrands.filter(x => sectorOf.has(x.domain));
  const rebrandsP = early(timed(T, "rebrands", async () => (await import("../rebrands.server")).withWireMatch(db, panelRebrands.filter(x => x.confirmed_at >= since))));
  for (const r of [alerts, launches, setters]) if (r.error) throw r.error;
  const { runs } = await runsP;
  // The window's wire is the later part of the one wide read (same rows, same order: by id).
  const wideWire = await wideWireP, sinceMs = Date.parse(since), wire = wideWire.filter(w => Date.parse(w.published_at) >= sinceMs) as BuildInput["wire"];
  const h = new Map(now_.map(r => [r.domain, r]));
  const dec = <W extends { title: string; excerpt: string | null }>(w: W): W => ({ ...w, title: decodeEntities(w.title), excerpt: w.excerpt ? decodeEntities(w.excerpt) : null });
  // W1b: the quiet change's inputs (a failure means no quiet candidates this build; everything else is unaffected).
  const quietP = timed(T, "quiet", () => quietInput(db, events, now, o.days, panelRebrands as unknown as RebrandRow[], B, { sites: sitesP, sectors: sectorsP, wire: wideWireP, fn }).then(q => q && { ...q, wire: q.wire.map(dec) }).catch(() => null));
  // W3a Part E · the steadiness of each AI-read field a crossover or stage change would rest on, between the build's two runs (only
  // for the pairs that pass every other check). A failed read means none known this build (logged; the other rules still apply).
  const unsteadyP = timed(T, "steady", () => (async () => {
    const { context: ctxOf, steadyNeeds } = await import("./candidates");
    const c = ctxOf({ now: new Date(now).toISOString(), runs, events: [], rebrands: [], alerts: [], wire: [], launches: [], sites: [], archive: [], trendsetters: [] });
    const needs = steadyNeeds(c);
    if (!needs.length || !c.pair) return [];
    const { steadyFor } = await import("./steady.server");
    // Roadmap 3 · steadiness is computed once per pair of forecast runs, panel and state of the captures and their tags (a tag row can
    // be re-stamped after its run, so the tables' write counts are part of the key), not once per build: about 60 requests before.
    // No print, no stored row or another print: computed now (never read as "steady"), by run when the database has the function.
    const [{ sources, stored }, { inputPrint, reusable, steadyInOrder }, { stableHash }] = await Promise.all([storeP, import("./build-inputs"), import("../stable-json")]);
    const print = inputPrint("steady", sources, { early: c.pair.earlier.at, late: c.pair.latest.at, needs: needs.map(n => `${n.field}|${n.scope}`).sort(), panel: await stableHash([...sectorOf].sort((a, b) => a[0].localeCompare(b[0]))) });
    const hit = stored.get("steady"), kept = reusable(hit, print) ? steadyInOrder<import("./steady").Steadiness>(hit.value, needs) : null;
    if (T) T.counts = { ...T.counts, steady_stored: kept ? 1 : 0 };
    const old = () => steadyFor(db, needs, sectorOf, c.pair!.earlier.at, c.pair!.latest.at);
    const got = kept ?? await (fn ? steadyFor(db as never, needs, sectorOf, c.pair.earlier.at, c.pair.latest.at, { byRun: true }).catch(old) : old());
    if (!kept && print) await save("steady", print, got);
    return got.filter(x => !x.steady).map(x => ({ field: x.field, scope: x.scope, changed: x.changed, both: x.both }));
  })().catch(e => { console.error("Steadiness read failed", e instanceof Error ? e.name : "UnknownError"); return []; }));
  const [[texts, calls, carousel], quiet, unsteady, checks, census, rebrands] = await Promise.all([textsP, quietP, unsteadyP, checksP, censusP, rebrandsP]);
  await Promise.all(saves);
  // 13 Dec: 146 requests a load, up to 30 out at once on six lanes: the load's 6.8 s is those requests queueing. req_<table> says
  // which reads make them (Roadmap 3, phase 1: fewer requests).
  if (T && meter && meter !== B) T.counts = { ...T.counts, load_requests: meter.requests, load_most_at_once: meter.most, ...Object.fromEntries(Object.entries(meter.by).map(([k, n]) => [`req_${k}`, n])) };
  return {
    unsteady,
    now: new Date(now).toISOString(), events, history, runs,
    rebrands: rebrands as unknown as RebrandRow[],
    alerts: (alerts.data ?? []).map(a => dec({ ...a, ref: a.ref ?? null })) as BuildInput["alerts"], wire: wire.map(dec), launches: (launches.data ?? []).map(dec) as BuildInput["launches"],
    sites: sites.filter(s => s.active).map(s => { const r = h.get(s.domain); return { domain: s.domain, name: s.name, kind: s.site_kind, sector: s.sector, captured: r?.captured_at ?? s.last_snapshot_at, traits: r ? [...new Set(forecastSiteTraits({ ...r, sector: s.sector }))] : [] }; }),
    archive: archive.map(r => ({ domain: r.domain, sector: r.sector, quarter: r.quarter, traits: [...new Set(forecastSiteTraits(r))], measured: archiveMeasured(r) })),
    trendsetters: (setters.data ?? []) as { domain: string; rank: number }[],
    texts: Object.fromEntries(texts),
    calls,
    carousel: [...carousel],
    checks: Object.fromEntries(checks),
    census,
    quiet,
  };
}
/** W1b · confirmed icon and card changes of the window, the addresses of the captures non-home identity changes cite, and the wire from
 *  14 days before the window to now (anonymous reads). */
async function quietInput(db: ReturnType<typeof import("../mcp/supabase").supabaseAnon>, events: EventRow[], now: number, days: number, rebrands: RebrandRow[] = [], meter?: import("../mcp/supabase").RequestMeter, /** Roadmap 3 · C1 · what the load has already read (same rows). */ given: { sites?: Promise<{ domain: string; sector: string; active: boolean }[]>; sectors?: Promise<ReadonlyMap<string, string>>; wire?: Promise<WireIn[]>; fn?: boolean } = {}): Promise<import("./quiet").QuietInput> {
  const { QUIET_EVENT_TYPES, QUIET_PAGES, QUIET_WINDOW_DAYS } = await import("./quiet");
  const others = events.filter(e => QUIET_PAGES[e.page_type ?? ""] && QUIET_EVENT_TYPES[e.type]);
  const ids = [...new Set(others.flatMap(e => [e.snapshot_id, e.prev_snapshot_id]).filter((x): x is number => typeof x === "number"))];
  const [assets, urls, wire] = await Promise.all([
    import("../asset-changes.server").then(m => m.confirmedAssetChanges(days, now, { ...(meter ? { meter } : {}), ...(given.sites ? { sites: given.sites } : {}) })),
    ids.length ? db.from("library_snapshots").select("id,url").in("id", ids.slice(0, 500)).then(r => { if (r.error) throw r.error; return Object.fromEntries((r.data ?? []).map(x => [x.id as number, (x.url as string | null) ?? null])); }) : Promise.resolve({}),
    given.wire ?? pages<WireIn>((f, t) => db.from("wire_items").select("id,title,url,source,source_kind,published_at,excerpt").in("source_kind", ["rss", "hn", "bluesky"]).gte("published_at", new Date(now - (days + QUIET_WINDOW_DAYS) * 864e5).toISOString()).lte("published_at", new Date(now).toISOString()).order("id").range(f, t) as never),
  ]);
  const home = await homeChanges(db, [...new Set([...others.map(e => e.domain), ...assets.filter(a => a.confirmed_at).map(a => a.domain)])], now, days, rebrands, given.sectors ? await given.sectors : undefined, !!given.fn);
  const shots = await pageShots(db, [...new Set(others.filter(e => e.type === "type_change").map(e => e.domain))]).catch(() => []);
  return { assets: assets.map(a => ({ domain: a.domain, kind: a.kind, from: { path: a.from.path, last_seen_at: a.from.last_seen_at }, to: { path: a.to.path, first_seen_at: a.to.first_seen_at }, between: a.between, confirmed_at: a.confirmed_at })), urls, wire, home, shots };
}
/** W1d · the stored desktop first screens of these brands' other pages (surface crops; opted-out brands are hidden by policy), keyed by
 *  the quiet page names. Stored section values map through SURFACE_COLUMN; homepage section crops are never read here. */
async function pageShots(db: ReturnType<typeof import("../mcp/supabase").supabaseAnon>, domains: string[]): Promise<import("./quiet").PageShot[]> {
  if (!domains.length) return [];
  const [{ SURFACE_COLUMN }, { SURFACE_CROP }] = await Promise.all([import("../crops"), import("../surfaces")]);
  const page = new Map<string, string>(Object.entries(SURFACE_CROP).map(([pg, sec]) => [SURFACE_COLUMN[sec as keyof typeof SURFACE_COLUMN] as string, pg]));
  const rows = await pages<{ domain: string; section: string; path: string; first_seen_at: string; last_seen_at: string }>((f, t) => db.from("surface_crops").select("domain,section,path,first_seen_at,last_seen_at").eq("viewport", "desktop").in("domain", domains.slice(0, 200)).order("id").range(f, t) as never);
  return rows.flatMap(r => { const pg = page.get(r.section); return pg ? [{ domain: r.domain, page: pg, path: r.path, first_seen_at: r.first_seen_at, last_seen_at: r.last_seen_at }] : []; });
}
/** W1c · the confirmed homepage identity changes (typeface, palette or accent, theme) of the given brands from 30 days before the
 *  window to now: live desktop changes that pass the integrity check (only their confirmed part counts), plus confirmed rebrands. */
async function homeChanges(db: ReturnType<typeof import("../mcp/supabase").supabaseAnon>, domains: string[], now: number, days: number, rebrands: RebrandRow[], sectors?: ReadonlyMap<string, string>, fn = false): Promise<import("./quiet").HomeChange[]> {
  if (!domains.length) return [];
  const { HOME_FOLLOW_DAYS } = await import("./quiet");
  const since = new Date(now - (days + HOME_FOLLOW_DAYS) * 864e5).toISOString();
  const rows = await pages<EventRow>((f, t) => db.from("library_events").select("id,domain,type,before,after,detected_at,source,page_type,viewport,snapshot_id,prev_snapshot_id").eq("source", "live").eq("viewport", "desktop").eq("page_type", "home")
    .in("type", ["type_change", "palette_shift", "theme_flip"]).in("domain", domains.slice(0, 200)).gte("detected_at", since).order("id").range(f, t) as never);
  const [{ computeChecks }, { splitChecked }] = await Promise.all([import("../integrity.server"), import("../integrity")]);
  const checks = rows.length ? await computeChecks(db, rows, sectors, { fn }) : new Map();
  const confirmed = splitChecked(rows, checks).tape;
  const wanted = new Set(domains);
  return [
    ...confirmed.map(e => ({ id: e.id, domain: e.domain, type: e.type, at: e.detected_at, after: e.after })),
    ...rebrands.filter(r => wanted.has(r.domain) && r.confirmed_at >= since).map(r => ({ id: null, domain: r.domain, type: "rebrand", at: r.effective_at ?? r.confirmed_at })),
  ];
}


type Admin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];
/** `withAi` false: no model calls at all (dry runs and backfills). */
/** V2 · published, numbered stories of the last 90 days, for the continuity ledger (the writer's sheet, and the same sheet stored for
 *  the standards desk). */
export async function priorStories(admin: Admin): Promise<import("./voice-guide").PriorStory[]> {
  const { data } = await admin.from("stories").select("id,headline,happened_at,signal_keys,domains,status").eq("status", "published").gte("happened_at", new Date(Date.now() - 90 * 864e5).toISOString()).limit(500);
  const rows = data ?? [], nums = new Map<string, number>();
  for (let i = 0; i < rows.length; i += 200) { const { data: n } = await admin.from("story_numbers").select("story_id,number").in("story_id", rows.slice(i, i + 200).map(r => r.id)); for (const x of n ?? []) nums.set(x.story_id, x.number); }
  return rows.map(r => ({ id: r.id, number: nums.get(r.id) ?? null, headline: r.headline, at: r.happened_at, signal_keys: r.signal_keys ?? [], domains: r.domains ?? [], state: r.status }));
}
export function dbDeps(admin: Admin, withAi = true, /** Roadmap 3 · the build's meter; `admin` is then the build's own metered client. */ meter?: import("../mcp/supabase").RequestMeter): BuildDeps {
  const shareBases = (runId: number, keys: string[], scopes: string[]) => shareBasesOn(runId, keys, scopes, meter);
  return {
    load: o => loadInput({ ...o, admin, ...(meter ? { meter } : {}) }),
    existing: async since => {
      const { applyEdits } = await import("./edits");
      const rows = await pages<import("./edits").StoredStory>((f, t) => admin.from("stories").select("id,type,status,reason,score,components,why_ran,kicker,headline,deck,facts,why_line,why_model,why_at,sector,signal_keys,domains,evidence,source_ids,basis,happened_at,created_at").gte("happened_at", since).order("id").range(f, t) as never, 1000);
      const edits = await pages<import("./edits").EditRow>((f, t) => admin.from("story_edits").select("id,story_id,action,payload,note,at").order("id").range(f, t) as never, 1000);
      const by = new Map<string, import("./edits").EditRow[]>(); for (const e of edits) by.set(e.story_id, [...(by.get(e.story_id) ?? []), e]);
      // N2: a story waiting for review counts as running for the engine's dedupe and daily caps (it runs once the desks release it).
      return rows.map(r => { const v = applyEdits(r, by.get(r.id) ?? [], Date.now()); return { id: r.id, type: v.type as Existing["type"], status: r.status, state: isPending(v) ? "published" as const : v.state, score: r.score, basis: r.basis, happened_at: r.happened_at, domains: r.domains, signal_keys: r.signal_keys, sector: r.sector, headline: v.headline, deck: v.deck, facts: v.facts, source_ids: r.source_ids }; });
    },
    recordCensus: async rows => (await import("../census.server")).recordCensus(admin as never, rows),
    stampJudged: async (ids, at, deadline) => (await import("../integrity.server")).stampJudged(admin as never, ids, at, deadline),
    recordChecks: async (checks, known) => (await import("../integrity.server")).recordChecks(admin as never, new Map(Object.entries(checks).map(([k, v]) => [Number(k), v])), (known ?? null) as never),
    calls: async (events, deadline, carousel) => (await import("./headline-call.server")).headlineCalls(admin, events.filter(e => e.type === "message_pivot" && (!e.page_type || e.page_type === "home")), { deadline, ...(carousel ? { carousel } : {}) }),
    appendFolds: async folds => {
      if (!folds.length) return 0;
      const { error } = await admin.from("story_edits").insert(folds.map(f => ({ story_id: f.story_id, action: "correct", payload: f.payload, note: f.note })) as never);
      if (error) throw new Error("fold_insert_failed");
      return folds.length;
    },
    insert: async rows => {
      let n = 0;
      for (let i = 0; i < rows.length; i += 200) {
        const { data, error } = await admin.from("stories").upsert(rows.slice(i, i + 200) as never, { onConflict: "id", ignoreDuplicates: true }).select("id");
        if (error) throw new Error("story_insert_failed");
        n += data?.length ?? 0;
      }
      return n;
    },
    // E2b: the writer replaced the "why it matters" line; stored lines stay in the database but no new ones are written.
    why: null,
    writer: withAi ? writerIO(admin) : null,
    toWrite: (fresh, limit) => storiesToWrite(admin, fresh, limit, writerIO(admin).runs(AI_MODELS.writer)),
    prior: () => priorStories(admin),
    lineless: async limit => {
      const since = new Date(Date.now() - 30 * 864e5).toISOString();
      const [st, have] = await Promise.all([
        admin.from("stories").select("id,type,headline,deck,facts,signal_keys,domains,score").eq("status", "published").neq("type", "launch").is("why_line", null).gte("happened_at", since).order("score", { ascending: false }).order("id").limit(200),
        admin.from("story_lines").select("story_id").gte("why_at", new Date(Date.now() - 60 * 864e5).toISOString()).limit(2000),
      ]);
      if (st.error || have.error) throw new Error("lineless_failed");
      const done = new Set((have.data ?? []).map(r => r.story_id));
      return (st.data ?? []).filter(r => !done.has(r.id)).slice(0, limit).map(r => ({ id: r.id, type: r.type as Planned["type"], headline: r.headline, deck: r.deck, facts: (Array.isArray(r.facts) ? r.facts : []) as unknown as Planned["facts"], signalKeys: r.signal_keys, domains: r.domains }));
    },
    assignNumbers: mark => assignStoryNumbers(admin, { sinceDays: NUMBER_LOOKBACK_DAYS }, mark),
    unnumbered: () => unnumberedPublished(admin, NUMBER_LOOKBACK_DAYS),
    retireReversed: (ids, identity) => retireReversedStories(admin, ids, identity),
    retireRereads: async shown => (await (await import("./reread-retire.server")).retireRereadStories(admin, shown)).retired.length,
    bases: shareBases,
    keepCrops: async () => (await import("./kept-crops.server")).keepStoryCrops(admin),
    pitches: async view => (await import("./pitch.server")).answerPitches(admin, view, "build"),
    awaitReview: true,
    // N4c · the job tail no longer reviews: it stores the facts sheets the review pass reads (no model call).
    ...(withAi ? { sheets: async (r: { input: BuildInput; ctx: Ctx }, deadline: number, mark?: StepMark) => (await import("../newsroom/review-pass.server")).storeSheets(admin, { ...r, bases: shareBases, prior: () => priorStories(admin) }, deadline, mark) } : {}),
    writtenSheets: async rows => {
      const { fnv } = await import("../newsroom/golden/versions");
      const { error } = await admin.from("review_sheets").insert(rows.map(x => ({ story_id: x.story_id, hash: fnv(JSON.stringify(x.sheet)), sheet: x.sheet as never })));
      if (error) { console.error("written sheets insert failed", error.code); return 0; }
      return rows.length;
    },
    insertLines: async rows => { const { data, error } = await admin.from("story_lines").upsert(rows, { onConflict: "story_id", ignoreDuplicates: true }).select("story_id"); if (error) throw new Error("line_insert_failed"); return data?.length ?? 0; },
  };
}

/** Count and base behind each share of the run (anonymous read of the forecast rows' stored quarters; see writer-facts.ts baseOf). */
export const shareBases = (runId: number, keys: string[], scopes: string[]): Promise<Map<string, ShareBase>> => shareBasesOn(runId, keys, scopes);
async function shareBasesOn(runId: number, keys: string[], scopes: string[], meter?: import("../mcp/supabase").RequestMeter): Promise<Map<string, ShareBase>> {
  const { supabaseAnon } = await import("../mcp/supabase"), { baseOf } = await import("./writer-facts");
  const split = keys.map(k => { const i = k.indexOf(":"); return [k.slice(0, i), k.slice(i + 1)] as const; }).filter(([d, v]) => d && v);
  if (!split.length) return new Map();
  const { data, error } = await supabaseAnon(meter ? { meter } : {}).from("forecasts").select("dimension,value,scope,current_share,quarters:evidence->quarters").eq("run_id", runId)
    .in("dimension", [...new Set(split.map(x => x[0]))]).in("value", [...new Set(split.map(x => x[1]))]).in("scope", scopes).limit(500);
  if (error) throw new Error("share_bases_failed");
  const want = new Set(keys), out = new Map<string, ShareBase>();
  for (const r of (data ?? []) as unknown as { dimension: string; value: string; scope: string; current_share: number | null; quarters: unknown }[]) {
    const k = `${r.dimension}:${r.value}`; if (!want.has(k)) continue;
    const b = baseOf(r.quarters, r.current_share); if (b) out.set(`${k}|${r.scope}`, b);
  }
  return out;
}

/** Stories the writer owes a version: the fresh ids first, then stories published in the last seven days (editor's overlay applied) with no
 *  version yet, or whose last correction is newer than their last version. Best first. */
export async function storiesToWrite(admin: Admin, fresh: string[], limit: number, writerRuns = true): Promise<FactStory[]> {
  const { applyEdits } = await import("./edits");
  const since = new Date(Date.now() - BUILD_DAYS * 864e5).toISOString();
  const cols = "id,type,status,reason,score,components,why_ran,kicker,headline,deck,facts,why_line,why_model,why_at,sector,signal_keys,domains,evidence,source_ids,basis,happened_at,created_at";
  const rows = await pages<import("./edits").StoredStory>((f, t) => admin.from("stories").select(cols).gte("happened_at", since).neq("type", "launch").order("id").range(f, t) as never, 1000);
  // L2b · stories a desk asked to have rewritten (`rewrite` through the door) are read whatever their age; a failed read asks for none.
  const asks = await import("./rewrite.server").then(m => m.rewriteRequests(admin)).catch(() => [] as { story_id: string; at: string }[]);
  const extra = [...new Set(asks.map(a => a.story_id))].filter(x => !rows.some(r => r.id === x));
  if (extra.length) { const { data } = await admin.from("stories").select(cols).in("id", extra.slice(0, 50)).neq("type", "launch"); rows.push(...((data ?? []) as unknown as import("./edits").StoredStory[])); }
  if (!rows.length) return [];
  type Last = { created_at: string; model: string; attempts: number; failures: string[] | null; checked: boolean; headline: string; deck: string; body: string[] | null; how_we_know: string };
  const ids = rows.map(r => r.id), edits: import("./edits").EditRow[] = [], last = new Map<string, Last>(), tries = new Map<string, Last[]>();
  for (let i = 0; i < ids.length; i += 200) {
    const [e, t] = await Promise.all([admin.from("story_edits").select("id,story_id,action,payload,note,at").in("story_id", ids.slice(i, i + 200)).order("id"), admin.from("story_texts").select("story_id,created_at,model,attempts,failures,checked,headline,deck,body,how_we_know").in("story_id", ids.slice(i, i + 200))]);
    if (e.error || t.error) throw new Error("to_write_read_failed");
    edits.push(...((e.data ?? []) as unknown as import("./edits").EditRow[]));
    for (const x of (t.data ?? []) as unknown as (Last & { story_id: string })[]) { tries.set(x.story_id, [...(tries.get(x.story_id) ?? []), x]); if ((last.get(x.story_id)?.created_at ?? "") < x.created_at) last.set(x.story_id, x); }
  }
  const by = new Map<string, import("./edits").EditRow[]>(); for (const e of edits) by.set(e.story_id, [...(by.get(e.story_id) ?? []), e]);
  // N2: a story waiting for review is written first (the desks read its written text), alongside the published ones.
  const { isPending } = await import("../newsroom/review");
  const shown = rows.map(r => applyEdits(r, by.get(r.id) ?? [], Date.now())).filter(s => s.state === "published" || isPending(s));
  const { foldedIds } = await import("./edits"), folded = foldedIds(shown);
  // Owed: no version since the last correction, the newest one never reached the writer (made while the writer was out of calls), or (E2c)
  // the newest checked version puts a share beside a base it was not counted on (today's check would refuse it).
  const { followFailures, shareBaseFailures, textOf, writePriority } = await import("./writer"), { openRewrites, requestedFirst, requestStanding } = await import("./rewrite");
  const published = new Set(shown.filter(x => x.state === "published").map(x => x.id));
  const open = [...openRewrites(asks, last)].filter(([k]) => published.has(k) && !folded.has(k));
  // Writer pass · a request that failed its check on two tries since it was made waits behind the normal queue, once a UTC day.
  const standing = new Map(open.map(([k, at]) => [k, requestStanding(at, tries.get(k) ?? [], Date.now())]));
  const requested = new Map(open.filter(([k]) => standing.get(k)!.first));
  const demoted = new Set(open.filter(([k]) => !standing.get(k)!.first).map(([k]) => k)), demotedToday = new Set([...demoted].filter(k => standing.get(k)!.today));
  // N2: the newest checked version leaves out the line a page that followed its homepage added (W1c's promise; No. 85).
  const followMissing = (s: (typeof shown)[number], l: Last) => l.checked && followFailures(textOf(l), { lines: (Array.isArray(s.facts) ? s.facts as { text?: unknown }[] : []).map(f => ({ text: String(f.text ?? ""), basis: null })) }).length > 0;
  const owed = shown.filter(s => { if (folded.has(s.id)) return false; if (requested.has(s.id) || demotedToday.has(s.id)) return true; if (demoted.has(s.id)) return false; const l = last.get(s.id); return !l || (s.correctedAt != null && s.correctedAt > l.created_at) || (writerRuns && !triedWriter(l)) || (l.checked && shareBaseFailures(textOf(l)).length > 0) || followMissing(s, l); });
  // E3b: the front page's lead first, then the census pieces, then the rest by the front page's rank. `fresh` (this build's stories)
  // are already among the owed ones and take their place by rank.
  void fresh;
  const [{ pickLead }, { rankScores }] = await Promise.all([import("../front/front"), import("./score")]);
  const stream = shown.filter(s => !folded.has(s.id)), leadId = pickLead(stream, "all", Date.now())?.story.id ?? null;
  // W1b: a correction that hid checked written text puts the story first in the queue, as soon as calls are available.
  const corrected = new Set(owed.filter(s => { const l = last.get(s.id); return !!l && l.checked && ((s.correctedAt != null && s.correctedAt > l.created_at) || followMissing(s, l)); }).map(s => s.id));
  return requestedFirst(writePriority(owed, { leadId, rank: rankScores(stream), corrected }), requested).slice(0, limit)
    .map(s => ({ id: s.id, type: s.type, headline: s.headline, deck: s.deck, facts: s.facts, sector: s.sector, signal_keys: s.signal_keys, domains: s.domains, source_ids: s.source_ids, basis: s.basis, happened_at: s.happened_at, kicker: s.kicker,
      // V3 · a requested rewrite carries the text shown now, so the writer's check refuses any changed number, date or brand.
      ...(() => { const l = (tries.get(s.id) ?? []).filter(x => x.checked).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]; return (requested.has(s.id) || demoted.has(s.id)) && l ? { previous: { headline: l.headline, deck: l.deck, body: l.body ?? [], how_we_know: l.how_we_know } } : {}; })() }));
}

/** 1 Dec · one indexed read: is there a stored-published, never-killed, non-launch story in the lookback with no number (killed and launch
 *  stories never take one; an edit since the last full build runs the full numbering anyway)? Fails open (true) so numbering runs. */
export async function unnumberedPublished(admin: Admin, days: number): Promise<boolean> {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const r = await admin.from("stories").select("id,story_numbers!left(story_id),story_edits!left(action)").eq("status", "published").neq("type", "launch").gte("created_at", since)
    .eq("story_edits.action", "kill").is("story_numbers", null).is("story_edits", null).limit(1);
  return r.error ? true : (r.data ?? []).length > 0;
}
/** Builds number stories first published in this many days (older ones were numbered by earlier builds or the backfill). */
export const NUMBER_LOOKBACK_DAYS = 45;
/**
 * Number every published story (editor's overlay applied) that has none yet, continuing after the highest number. Insert-only; a clash with a
 * concurrent build (unique number or story) re-reads and retries, so numbers are never reused or changed. `sinceDays: null` reads every story (backfill).
 */
export type StepMark = (step: string, ms: number) => void;
export async function assignStoryNumbers(admin: Admin, o: { sinceDays: number | null }, mark?: StepMark): Promise<number> {
  let lapAt = Date.now(); const lap = (k: string) => { const n = Date.now(); mark?.(k, n - lapAt); lapAt = n; };
  const { applyEdits } = await import("./edits"), { assignNumbers } = await import("./numbers");
  type Row = { id: string; status: "published" | "held"; happened_at: string; created_at: string };
  const since = o.sinceDays == null ? null : new Date(Date.now() - o.sinceDays * 864e5).toISOString();
  const stories = await pages<Row>((f, t) => { let q = admin.from("stories").select("id,type,status,happened_at,created_at"); if (since) q = q.gte("created_at", since); return q.order("id").range(f, t) as never; }, 1000);
  lap("stories");
  if (!stories.length) return 0;
  const edits = await pages<import("./edits").EditRow>((f, t) => admin.from("story_edits").select("id,story_id,action,payload,note,at").order("id").range(f, t) as never, 1000);
  lap("edits");
  const by = new Map<string, import("./edits").EditRow[]>(); for (const e of edits) by.set(e.story_id, [...(by.get(e.story_id) ?? []), e]);
  const published = stories.filter(s => applyEdits(s as unknown as import("./edits").StoredStory, by.get(s.id) ?? [], Date.now()).state === "published");
  for (let attempt = 0; attempt < 3; attempt++) {
    const have = await pages<{ story_id: string; number: number }>((f, t) => admin.from("story_numbers").select("story_id,number").order("number").range(f, t) as never, 1000);
    lap("have");
    const rows = assignNumbers(published, have);
    if (!rows.length) return 0;
    const { error } = await admin.from("story_numbers").insert(rows);
    lap("insert");
    if (!error) return rows.length;
    if (error.code !== "23505") throw new Error("story_numbers_insert_failed");
  }
  throw new Error("story_numbers_contended");
}

/** Stories that ran on a change since reversed get a kill edit "Retired: reversed within seven days" (once; stories are never rewritten). */
export async function retireReversedStories(admin: Admin, eventIds: number[], identityIds: string[] = []): Promise<number> {
  const { applyEdits } = await import("./edits"), { reversedStory, E0_RETIRE } = await import("./retire");
  const marked = new Set(eventIds), identity = new Set(identityIds), since = new Date(Date.now() - (BUILD_DAYS + 30) * 864e5).toISOString();
  const cols = "id,type,status,reason,score,components,why_ran,kicker,headline,deck,facts,why_line,why_model,why_at,sector,signal_keys,domains,evidence,source_ids,basis,happened_at,created_at";
  const stories = await pages<import("./edits").StoredStory>((f, t) => admin.from("stories").select(cols).in("type", ["move", "counter_move", "rebrand"]).gte("happened_at", since).order("id").range(f, t) as never, 1000);
  if (!stories.length) return 0;
  const edits: import("./edits").EditRow[] = [];
  for (let i = 0; i < stories.length; i += 200) { const { data, error } = await admin.from("story_edits").select("id,story_id,action,payload,note,at").in("story_id", stories.slice(i, i + 200).map(s => s.id)).order("id"); if (error) throw new Error("edits_read_failed"); edits.push(...((data ?? []) as unknown as import("./edits").EditRow[])); }
  const by = new Map<string, import("./edits").EditRow[]>(); for (const e of edits) by.set(e.story_id, [...(by.get(e.story_id) ?? []), e]);
  const now = Date.now(), why = E0_RETIRE.reversed;
  const kills = stories.filter(s => { const shown = applyEdits(s, by.get(s.id) ?? [], now); return shown.state === "published" && (reversedStory({ id: s.id, type: shown.type, source_ids: s.source_ids }, marked) || (shown.type === "move" && identity.has(s.id))); })
    .map(s => ({ story_id: s.id, action: "kill" as const, payload: { reason: why }, note: why }));
  if (!kills.length) return 0;
  const { error } = await admin.from("story_edits").insert(kills as never);
  if (error) throw new Error("reversed_kill_failed");
  return kills.length;
}

/** Entry point for jobs and the backfill script. */
export async function buildStories(o: BuildOptions & { withAi?: boolean } = {}): Promise<BuildResult> {
  if (o.dev) return runBuild({ load: async () => { throw new Error("unreachable"); }, existing: async () => [], insert: async () => 0 }, o);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // N5 · a job hold on `stories` stops the build's publishing step (new stories, folds, retirements, numbers, written texts) so the
  // front page cannot change around a gated deploy; nothing is written and the next build after the release catches up.
  const admin = o.meter ? (await import("./build-admin.server")).meteredAdmin(o.meter) : supabaseAdmin;
  if (await (await import("../newsroom/passes.server")).isHeld(admin, "stories")) return { ok: true, skipped: "held", considered: 0, inserted: 0, published: 0, held: 0, why_lines: 0, timed_out: false, news_kept: 0, news_dropped: 0 };
  return runBuild(dbDeps(admin, o.withAi !== false, o.meter), o);
}

/** Wrapped call at the end of a job: never throws, never fails the job, skips when the job already used most of its time. */
// Scheduled calls answer within CALL_BUDGET_MS (jobs/steps.ts); the build only uses what is left of it.
const JOB_LIMIT_MS = CALL_BUDGET_MS, MIN_INTERVAL_MS = 120_000, ROWS_MS = 3_000;
let lastRun = 0;
/** `limitMs`: the call's own limit from `jobStartedAt` when shorter than CALL_BUDGET_MS (T1 · the follow-ups pass works after it has
 *  answered and has less time). Every deadline below is measured from it. Returns the build's run note (null when it did not run). */
export async function afterJob(job: string, jobStartedAt: number, extra: Pick<BuildOptions, "realRunIds"> & { limitMs?: number; /** D1c · the tail (writers, desk jobs, copy sweep) ends by then: the follow-ups pass keeps the sweep's share when the build goes first */ tailUntil?: number } = {}): Promise<string | null> {
  const { limitMs, tailUntil, ...build } = extra, LIMIT = Math.min(JOB_LIMIT_MS, limitMs ?? JOB_LIMIT_MS);
  const studies = (j: string, t: number, l: number) => tailWork(j, t, l, tailUntil);
  try {
    const now = Date.now(), left = LIMIT - (now - jobStartedAt) - JOB_KEEPS_MS;
    // Story build room · a build with too little room is no longer dropped without a word: it is checked and recorded "not run" (below).
    // Only when not even the quick check and its rows fit (under ROWS_MS before the limit) does it return at once.
    if (LIMIT - (now - jobStartedAt) < ROWS_MS || now - lastRun < MIN_INTERVAL_MS) { await studies(job, jobStartedAt, LIMIT); return null; }
    lastRun = now;
    const budgetMs = Math.min(BUILD_BUDGET_MS, left), writeDeadline = jobStartedAt + LIMIT - 8000;
    // N4c · the build's own run row (its duration in each job is what health and /desk read).
    const run = await (await import("../jobs/runs.server")).startRun("story-build", { note: job });
    // S1 follow-up · another instance's build started within the last two minutes: this one stands down (its own rows say so).
    if (run.id != null && await otherBuildFirst(run.id)) { await run.finish(true, `${job} · skipped: another story build started first`); return null; }
    // D1c · the quick check: nothing a story is built from has moved since the last full build (under two hours ago) → done at once.
    const { supabaseAdmin: qdb } = await import("@/integrations/supabase/client.server");
    const [{ quickDecision }, qs] = await Promise.all([import("./quick"), import("./quick.server")]);
    const tq = Date.now(), [print, last] = await Promise.all([qs.buildPrint(qdb), qs.lastFullBuild(qdb)]);
    const quick = quickDecision(last, print, Date.now());
    if (quick.skip) {
      const qnote = `${job} · ${quick.why} (checked in ${Date.now() - tq} ms)`;
      await run.finish(true, qnote, { print, full: false });
      await studies(job, jobStartedAt, LIMIT);
      return qnote;
    }
    // Story build room · started only when the room left covers the slowest recent build plus a margin (build-timing.ts); otherwise an
    // ok "not run" row with the seconds left and needed, owed first place in the next follow-ups slot (wire-followups.ts buildOwed).
    // Capped at the room a build gets when it goes first: a need no slot can meet would stop every build (1 Dec).
    const need = cappedNeedMs(buildNeedMs(await recentBuildMs(qdb)), LIMIT);
    if (!roomFor(Math.max(0, left), need)) {
      const nnote = `${job} · not run: ${(Math.max(0, left) / 1000).toFixed(1)} s left, needs ${(need / 1000).toFixed(1)} s`;
      await run.finish(true, nnote, { why: quick.why, not_run: true, owed: true, left_ms: Math.max(0, left), need_ms: need });
      await studies(job, jobStartedAt, LIMIT);
      return nnote;
    }
    const timing = newTiming(), tb = Date.now(), { newRequestMeter, meterDetail } = await import("../mcp/supabase"), meter = newRequestMeter();
    // after-store.ts · settled when nothing the after-store parts work from moved since they last all ran ok (newest pitch id: one indexed read).
    const pitchId = await qdb.from("pitches").select("id").order("id", { ascending: false }).limit(1).then(x => (x.error ? null : (x.data?.[0] as { id: number } | undefined)?.id ?? 0), () => null);
    const settled = afterSettled(last?.after ?? null, print, pitchId, Date.now());
    const after = { settled, lastWireDrops: last?.after?.wire_drops ?? null, pitch: pitchId, editsMoved: !last?.after || !print || last.after.print.edits !== print.edits };
    const r = await Promise.race([buildStories({ ...build, budgetMs, writeDeadline, timing, after, meter }), new Promise<null>(res => setTimeout(() => res(null), Math.max(budgetMs, writeDeadline - now) + 2000))]);
    const ms = timingDetail(timing, tb, Date.now());
    if (r) console.info("story build", job, { inserted: r.inserted, published: r.published, held: r.held, texts: r.texts ? { written: r.texts.written, checked: r.texts.checked, calls: r.texts.calls, skipped: r.texts.skipped } : null });
    else console.warn("story build timed out", job);
    const note = r?.skipped === "held" ? `${job} · held: job_hold on stories` : r ? `${job} · ${r.inserted} new, ${r.published} published, ${r.held} held${r.sheets != null ? `, ${r.sheets} sheets` : ""}` : `${job} · timed out after ${Math.round((Date.now() - now) / 1000)} s (${Math.round(budgetMs / 1000)} s left when it started)`;
    // Writer pass · the writer's counts go in the detail, so a starved writer reads as skipped, not silence.
    const texts = r?.texts ? { written: r.texts.written, checked: r.texts.checked, calls: r.texts.calls, skipped: r.texts.skipped } : null;
    await run.finish(!!r, note, r && !r.timed_out && r.skipped !== "held" ? { print, full: true, why: quick.why, texts, ms, ...timing.counts, ...meterDetail(meter), ...(r.after_ok && print && pitchId != null ? { after: (settled && last?.after ? { ...last.after, wire_drops: r.wire_drops ?? null } : { at: new Date(tb).toISOString(), print, pitch: pitchId, wire_drops: r.wire_drops ?? null }) satisfies AfterMark } : {}), after_ran: r.after_ran ?? [] } : { why: quick.why, texts, ms, ...timing.counts, ...meterDetail(meter), ...(r ? {} : { owed: true }) });
    // E3b: the front page's tape and card pictures come from records this build writes now, not from live reads per visit.
    if (r && r.skipped !== "held") await (await import("../records/refresh.server")).writeFrontRecords(job, jobStartedAt + LIMIT - 5000);
    // N1 · the state history: what this build and its writers stored, recorded as states (at most every five minutes; never fails the job).
    if (r && LIMIT - (Date.now() - jobStartedAt) > 15_000) await (await import("../newsroom/newsroom.server")).syncStoryStates((await import("@/integrations/supabase/client.server")).supabaseAdmin, { days: 14 }).catch(e => console.error("story states failed", e instanceof Error ? e.message.slice(0, 60) : "UnknownError"));
    await studies(job, jobStartedAt, LIMIT);
    return note;
  } catch (e) { console.error("story build failed", job, e instanceof Error ? e.message.slice(0, 80) : "UnknownError"); return null; }
}
/** Story build room · the `ms` of the last full builds' finish rows, newest first (an unreadable list reads as none: the floor applies). */
async function recentBuildMs(db: Admin): Promise<Record<string, unknown>[]> {
  const { data } = await db.from("job_runs").select("detail").eq("job", "story-build").eq("phase", "finish").eq("ok", true).not("detail->ms->total", "is", null).order("id", { ascending: false }).limit(10);
  return ((data ?? []) as { detail: { full?: boolean; ms?: Record<string, unknown> } | null }[]).filter(x => x.detail?.full && x.detail.ms).map(x => x.detail!.ms!);
}
async function otherBuildFirst(id: number): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { earlierBuildRunning, BUILD_ONE_AT_A_TIME_MS } = await import("../jobs/runs");
    const since = new Date(Date.now() - BUILD_ONE_AT_A_TIME_MS).toISOString();
    const { data, error } = await supabaseAdmin.from("job_runs").select("id,at,job,phase").eq("job", "story-build").eq("phase", "start").gte("at", since).lt("id", id).limit(5);
    if (error) return true; // the database is not answering: do not add a build's reads to it
    return earlierBuildRunning((data ?? []) as never, { id, at: Date.now() });
  } catch { return true; }
}
/** E4 · after the stories (their twelve calls come first), the study writer takes what time is left, when a call still fits. Never throws. */
async function tailWork(job: string, jobStartedAt: number, LIMIT = JOB_LIMIT_MS, tailUntil?: number) {
  const END = Math.min(jobStartedAt + LIMIT, tailUntil ?? Infinity);
  await (await import("../data-stories/writer.server")).runStudyWriter(job, END - 6000).catch(() => null);
  // E5 · then the digest writer (two calls a day at most, its own count), when a call still fits.
  await (await import("../digest/writer.server")).runDigestWriter(job, END - 6000).catch(() => null);
  // N2 · the copy desk's weekly sweep, when time is left (resumes in a later build; never fails the job).
  if (END - Date.now() > 20_000) await (await import("../newsroom/sweep.server")).runCopySweep((await import("@/integrations/supabase/client.server")).supabaseAdmin, END - 8000).catch(() => null);
  // N3 · the news, graphics and data desks' scheduled work, when time is left (never fails the job). Each item has its own gate on the
  // time left; D1c · from 10 s the publisher's package re-check can run (the others need 15 s or more).
  if (END - Date.now() > 10_000) await (await import("../newsroom/desks-run.server")).runDeskJobs(END - 1000).catch(() => null);
}
export const storyLabel = (k: string) => label(k).name;
