import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { BRAND_KIT_PUBLISHERS_ROUTE, BRAND_KIT_PUBLISHERS_TAB } from "@/lib/content/brandKit";
import { brandCanUse } from "@/lib/plans/brandAccess";
import type { TenantContext } from "@/lib/tenant/types";
import { countsFromCounters, readCounters, topSubjects, type DaysDeps } from "./days";
import { isPublishersEnabled } from "./flags";
import { subjectNames } from "./match";
import { listPublishers, type StoreDeps } from "./store";
import { learningText, PROBLEM_TEXT, STATUS_LABEL } from "./words";

/**
 * What Vizzy may do with Publishers (PUBLISHERS_ENABLED): read the publishers a brand watches and
 * this month's numbers. Read only: Vizzy never starts or stops watching one, and never reads their
 * posts' words here (only how many there were, and on which of the brand's subjects). Auth is the
 * signed canvas capability token (the tenant comes from it).
 */

export type ApiResult = { status: number; body: unknown };

const NOTE = `Vizzy can't start or stop watching a publisher: an admin presses Watch on Brand › Who we watch › Publishers (${BRAND_KIT_PUBLISHERS_TAB}). Publishers are kept apart from competitors.`;
/** Subjects named per publisher at most. */
const TOP = 5;

export async function publishersAgentGate(req: Request): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: ApiResult }> {
  if (!isPublishersEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  const ctx = tenantContextFromCanvasToken(verified.claims);
  if (!(await brandCanUse(ctx, "publishers"))) return { ok: false, result: { status: 403, body: { error: "not_included" } } };
  return { ok: true, ctx };
}

/**
 * The publishers, each with this month's posts (from the day counters), how many are sorted by
 * subject and on the brand's subjects, those not sorted yet, and its top subjects.
 */
export async function agentReadPublishers(ctx: TenantContext, deps: StoreDeps & DaysDeps & { nowMs?: number } = {}): Promise<ApiResult> {
  const nowMs = deps.nowMs ?? Date.now();
  const publishers = await listPublishers(ctx, deps);
  const month = new Date(nowMs).toISOString().slice(0, 7);
  // This month's day counters only: never a post's words.
  const [rows, names] = publishers.length ? await Promise.all([readCounters(ctx, [month], deps), subjectNames(ctx, deps)]) : [[], new Map<string, string>()];
  const counts = countsFromCounters(rows, publishers.map((p) => p.id));
  const name = (id: string) => names.get(id) ?? "A removed subject";
  return {
    status: 200,
    body: {
      total: publishers.length,
      month,
      publishers: publishers.map((p) => {
        const c = counts[p.id]!;
        const learning = p.status === "watching" ? learningText(p.learningUntil, nowMs) : null;
        return {
          name: p.name,
          address: p.address,
          status: STATUS_LABEL[p.status],
          ...(p.problem ? { problem: PROBLEM_TEXT[p.problem] } : {}),
          ...(learning ? { learning } : {}),
          postsThisMonth: c.posts + c.pending,
          sortedBySubject: c.posts,
          postsOnYourSubjects: c.onSubjects,
          notSortedYet: c.pending,
          topSubjects: topSubjects(c.bySubject, TOP).map((t) => ({ subject: name(t.id), posts: t.posts })),
          page: `${BRAND_KIT_PUBLISHERS_ROUTE}/${p.id}`,
        };
      }),
      note: NOTE,
    },
  };
}
