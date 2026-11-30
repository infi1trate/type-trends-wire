// N4c · story review's scheduled pass, and (writer pass) the story writer's pass when review is quiet.
//
// The scheduled caller gives up after five seconds (wire-followups.ts, T1) and a handler still working then does not finish. On
// 27 Nov the first two writer passes run inside this handler wrote a start row and never a finish row. The review pass itself has the
// same history: since 22 Nov six of its ten passes that had stories waiting were cut off (a start row, no finish), and stories waited
// hours for a pass that happened to finish. So when the host offers waitUntil (src/server.ts hands it in) the route answers at once
// and ALL the work runs after the answer, inside the time the host keeps such work alive (HOST_AFTER_ANSWER_MS): the review pass with
// a limit that fits that window, then, only if review was quiet and quick, the writer pass. Without waitUntil (the route file's
// fallback, the dev server, tests) review runs before the answer as it always did and the writer pass does not run.
import { HOST_AFTER_ANSWER_MS } from "./wire-followups";
import type { JobContext } from "./wire-followups.server";

/** The review pass's limit when it runs after the answer: the host's window less a margin for the finish row. */
export const REVIEW_AFTER_ANSWER_MS = HOST_AFTER_ANSWER_MS - 3_000;
/** A quiet review pass must also have been this quick for the writer pass to follow it in the same window. */
export const QUIET_QUICK_MS = 2_000;

export type ReviewOut = { ran: boolean; why: string; items: unknown[]; ms: number; drafts?: unknown };
export type ReviewPassesDeps = {
  /** The review pass; `limitMs` is the time it really has (undefined = its own default). */
  review: (limitMs?: number) => Promise<ReviewOut>;
  /** The writer pass, given the time its window starts. Never throws. */
  writer: (t0: number) => Promise<unknown>;
  /** Homes with honest timing · the long-job chooser (lib/jobs/long-jobs.server.ts): when given, it runs in the writer pass's place and
   *  picks at most one of the writer pass, the Digest writer, the drafts call and the taste refresh for the rest of the window. */
  long?: (t0: number) => Promise<string>;
  now: () => number;
};
/** Pure · a quiet review pass: nothing waiting, no drafts call, or review held. Not when the clock was busy or another pass ran. */
export const quietReview = (r: Pick<ReviewOut, "why" | "items" | "drafts">) => !r.items.length && !r.drafts && (r.why === "nothing waiting" || r.why === "held");

/** The work handed to the host: review inside the window, then the writer pass if review was quiet and quick. Never throws. */
export async function afterAnswer(deps: ReviewPassesDeps): Promise<"reviewed" | "reviewed, then the writer pass" | "reviewed, then a long job" | "failed"> {
  try {
    const t0 = deps.now(), review = await deps.review(REVIEW_AFTER_ANSWER_MS);
    if (!quietReview(review) || deps.now() - t0 > QUIET_QUICK_MS) return "reviewed";
    if (deps.long) { await deps.long(t0); return "reviewed, then a long job"; }   // one long job, its room counted from the hand-over
    await deps.writer(t0);   // the writer's window is counted from the hand-over, not from now
    return "reviewed, then the writer pass";
  } catch { return "failed"; }
}

/** The pass after authentication. With waitUntil: answer first, everything after. Without: review before the answer, no writer pass. */
export async function reviewThenWriter(deps: ReviewPassesDeps, ctx: JobContext = {}): Promise<{ review: ReviewOut | null; writer: "handed" | "ran before the answer" | "not run: no waitUntil" }> {
  if (typeof ctx.waitUntil === "function") {
    const work = afterAnswer(deps);   // started once; never run a second time
    try { ctx.waitUntil(work); return { review: null, writer: "handed" }; }
    catch { await work; return { review: null, writer: "ran before the answer" }; }   // the host refused the hand-over: finish what is already running
  }
  return { review: await deps.review(), writer: "not run: no waitUntil" };
}

export async function handleReviewPasses(request: Request, ctx: JobContext = {}): Promise<Response> {
  const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
  const authFailure = await authenticateCronRequest(request);
  if (authFailure) return authFailure;
  let body: unknown = null; try { body = await request.json(); } catch { /* invalid */ }
  if (!body || typeof body !== "object" || (body as { kind?: unknown }).kind !== "review-passes") return Response.json({ error: "Expected {\"kind\":\"review-passes\"}" }, { status: 400 });
  // D1 Part 4 · a slow database: stand down at once ("skipped: database slow").
  const { standDown, stoodDown } = await import("./gate.server");
  const why = await standDown("review-passes"); if (why) return stoodDown(why);
  const [{ supabaseAdmin }, { runReviewPass }] = await Promise.all([import("@/integrations/supabase/client.server"), import("@/lib/newsroom/review-pass.server")]);
  const { review: r, writer } = await reviewThenWriter({
    // After the answer the drafts call is the long-job chooser's (one long job per quiet pass); before it (no waitUntil) as it always was.
    review: limitMs => runReviewPass(supabaseAdmin, limitMs ? { limitMs, drafts: false } : {}) as Promise<ReviewOut>,
    writer: async t0 => (await import("@/lib/stories/writer-pass.server")).runWriterPass(supabaseAdmin as never, t0),
    long: async t0 => (await import("./long-jobs.server")).runLongJobPass(supabaseAdmin, t0),
    now: Date.now,
  }, ctx);
  return Response.json(r ? { ran: r.ran, why: r.why, items: r.items, ms: r.ms, writer } : { handed: true, writer }, { headers: { "cache-control": "no-store" } });
}
