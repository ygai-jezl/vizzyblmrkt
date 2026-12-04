import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { getTenantById, isRateLimited, retroRowId, type TenantContext } from "@/lib/tenant";
import { readRetroLane } from "@/lib/tenant/loopLane";
import { isLoopsRetroOn } from "@/lib/loops/flags";
import { isLoopsOperatorUser } from "@/lib/loops/operators";
import { addWeeks, RETRO_COPY, weekMonday, weekOf, weekOfWords } from "@/lib/loops/retro/words";
import { namesFor } from "./agentApi";
import { isWorkEnabled } from "./flags";
import { readRetroEntry, type RetroLogView } from "./retro";
import { retroForAgent, RETRO_AGENT_NOTE, type AgentRetroEntry } from "./retroAgentView";
import { nowOf, workScopeFor, type WorkDeps, type WorkScope } from "./scope";
import { possessive } from "./screenWords";

/**
 * Vizzy's get_retro (/api/agent/retro, LOOPS_RETRO_ENABLED with WORK_ENABLED, learning loops step
 * 6, plan section 12): this copy's weekly retro, read for one of the people who run it, in the
 * brand it writes into, with no count across brands of any size. The one agent path to the retro:
 * a scan in retroAgent.test.ts holds every other agent route, and Work keys, away from it.
 *
 * The gate, in order: both switches (off: unavailable); the signed canvas token, as Work's agent
 * route reads it, so the brand and the person come from it and never from the query; a rate limit
 * like Work's reads; the person runs the copy (their verified address is one LOOPS_OPERATOR_EMAILS
 * names, read live by user id, since an agent's context carries no address); then the brand is
 * the one the retro writes into, and the person sees the organisation's whole Work there (the Log
 * shows the entry only in that view). The operator is checked before the brand, so only someone who
 * runs the copy ever learns which brand that is.
 *
 * Refusals answer `needs_operator` or `needs_home_brand` with a message to relay, never an error,
 * so Vizzy's weekly counts never count them as a failing tool (toolStatusClass reads `needs_` as
 * needs). It reads the newest entry, or a named week's, and the one before it, by id; never
 * `fleet_cells`. It writes nothing.
 */

export type ApiResult = { status: number; body: unknown };

const READ_LIMIT = { prefix: "retro_agent_read", burstLimit: 10, hourlyLimit: 120 };

/** Where the counts across brands are, for the people who run the copy. */
export const LOOPS_HREF = "/admin/account/loops";
/** Review's section of the retro's cards. */
export const RETRO_REVIEW_HREF = "/admin/approvals#work_retro";

/** get_retro's refusals and empty answers, which Vizzy relays. */
export const RETRO_AGENT_WORDS = {
  noHome: "The weekly retro doesn't write into any brand yet. Someone who runs this copy picks one in Settings › Loops.",
  /** "The weekly retro is read in Acme, the brand it writes into." */
  homeBrand: (name: string | null) => (name ? `The weekly retro is read in ${name}, the brand it writes into.` : "The weekly retro is read in the brand it writes into."),
  none: "No weekly retro has been written yet. It writes one every Tuesday, for the week before.",
  /** An operator whose Work is their own brand's: "Only people who see Acme's whole Work can read the weekly retro." */
  wholeWork: (orgName: string) => `Only people who see ${possessive(orgName)} whole Work can read the weekly retro.`,
  /** "No weekly retro was written for the week of 3 May." */
  noWeek: (week: string) => `No weekly retro was written for the ${weekOfWords(week)}.`,
  badWeek: "Name a week as a day in it (2027-05-03) or as an ISO week (2027-W18).",
} as const;

/** The switches, the token, then the brand's rate limit. */
export async function retroAgentGate(req: Request): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: ApiResult }> {
  if (!isLoopsRetroOn() || !isWorkEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  const ctx = tenantContextFromCanvasToken(verified.claims);
  if (await isRateLimited(`tenant:${ctx.tenantId}`, READ_LIMIT)) return { ok: false, result: { status: 429, body: { error: "rate_limited" } } };
  return { ok: true, ctx };
}

/**
 * The week asked for: null for the newest; an ISO week (`2027-W18`) or a day in it (`2027-05-03`);
 * false for anything else.
 */
export function retroWeekFrom(text: string | null | undefined): string | null | false {
  const t = (text ?? "").trim();
  if (!t || /^(?:latest|last|newest|this)$/i.test(t)) return null;
  const iso = /^(\d{4})-w(\d{2})$/i.exec(t);
  if (iso) {
    const week = `${iso[1]}-W${iso[2]}`;
    // A real week only: 2027 has no W53, so its Monday falls in 2028-W01.
    return Number(iso[2]) >= 1 && weekOf(weekMonday(week)) === week ? week : false;
  }
  const day = /^\d{4}-\d{2}-\d{2}$/.test(t) ? Date.parse(`${t}T00:00:00.000Z`) : Number.NaN;
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === t ? weekOf(t) : false;
}

export interface RetroAgentDeps extends WorkDeps {
  /** For tests: a user id's verified address, as liveAddressOf reads it from Auth. */
  operatorLookup?: (uid: string) => Promise<string | null>;
}

const refuse = (status: number, error: string, message: string): ApiResult => ({ status, body: { error, message } });

/** The person's Work, or the answer that says why it can't be read. */
async function scopeOf(ctx: TenantContext, deps: WorkDeps): Promise<{ ok: true; scope: WorkScope } | { ok: false; result: ApiResult }> {
  const r = await workScopeFor(ctx, deps);
  if (r.ok) return r;
  if (r.why === "signed_out") return { ok: false, result: { status: 401, body: { error: "unauthorized" } } };
  return { ok: false, result: refuse(409, "needs_home_brand", RETRO_AGENT_WORDS.homeBrand(null)) };
}

/** The entry for a week, by id, in the home brand's region; null when there is none or it can't be read. */
async function entryOf(scope: WorkScope, week: string, deps: WorkDeps): Promise<RetroLogView | null> {
  try {
    return await readRetroEntry(scope, retroRowId(scope.organisationId, week), scope.session.region, deps);
  } catch {
    return null;
  }
}

/**
 * get_retro: the newest entry (or the named week's) and the one before it, each in words with no
 * count across brands (retroForAgent), the people named now, inside `data` with the note.
 */
export async function agentGetRetro(ctx: TenantContext, query: { week: string | null }, deps: RetroAgentDeps = {}): Promise<ApiResult> {
  if (!ctx.userId) return { status: 401, body: { error: "unauthorized" } };
  let operator: boolean;
  try {
    operator = await isLoopsOperatorUser(ctx.userId, deps.operatorLookup);
  } catch {
    return { status: 503, body: { error: "operator_unreadable" } };
  }
  if (!operator) return refuse(403, "needs_operator", RETRO_COPY.operatorsOnlyRead);

  const lane = await readRetroLane(deps.controlDb).catch(() => null);
  if (!lane) return { status: 503, body: { error: "unreadable" } };
  const home = lane.home;
  if (!home) return refuse(409, "needs_home_brand", RETRO_AGENT_WORDS.noHome);
  if (home.brandId !== ctx.tenantId) {
    const brand = await getTenantById(home.brandId, deps.controlDb).catch(() => null);
    return refuse(409, "needs_home_brand", RETRO_AGENT_WORDS.homeBrand(brand?.tenantName ?? null));
  }
  const s = await scopeOf(ctx, deps);
  if (!s.ok) return s.result;
  const scope = s.scope;
  // The brand moved organisation since it was picked: the next run finds the home lost.
  if (scope.organisationId !== home.organisationId) return refuse(409, "needs_home_brand", RETRO_AGENT_WORDS.homeBrand(null));
  // The entry is the whole organisation's (a Log row of no brand, with titles from any of its
  // brands): as the Log (mineOf) shows it only in the organisation view, so does get_retro.
  if (scope.view !== "organisation") return refuse(409, "needs_home_brand", RETRO_AGENT_WORDS.wholeWork(scope.organisationName ?? scope.session.name));

  // The newest: the last closed week's, else the week the lane last wrote (a home quiet since); or the week asked for.
  const lastClosed = addWeeks(weekOf(nowOf(deps).toISOString()), -1);
  const weeks = query.week ? [query.week] : [...new Set([lastClosed, lane.lastWeek].filter((w): w is string => Boolean(w)))];
  let newest: RetroLogView | null = null;
  for (const week of weeks) {
    newest = await entryOf(scope, week, deps);
    if (newest) break;
  }
  if (!newest) return { status: 200, body: { entries: [], message: query.week ? RETRO_AGENT_WORDS.noWeek(query.week) : RETRO_AGENT_WORDS.none } };
  const before = await entryOf(scope, addWeeks(newest.entry.week, -1), deps);
  const views = [newest, ...(before ? [before] : [])];

  const ids = views.flatMap((v) => v.entry.lines.flatMap((l) => l.who.flatMap((w) => (w.kind === "person" && w.id ? [w.id] : []))));
  const names = ids.length ? await namesFor(scope, ids, deps) : {};
  const o = { orgName: scope.organisationName ?? scope.session.name, names, timeZone: scope.session.timeZone };
  const entries: AgentRetroEntry[] = views.map((v) => retroForAgent(v, o));
  return { status: 200, body: { note: RETRO_AGENT_NOTE, loopsHref: LOOPS_HREF, reviewHref: RETRO_REVIEW_HREF, data: { entries } } };
}
