import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { AGENT_LIMIT, overLimit } from "@/lib/raise/docs/adminApi";
import { labelWords } from "@/lib/raise/docs/text";
import type { RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import { updateChecks } from "./checks";
import { isVizzyRaiseUpdatesEnabled } from "./flags";
import { changeWords } from "./numberText";
import { updateHref } from "./paths";
import { listAllUpdates, readUpdate, summaryOf, type UpdateStoreDeps } from "./store";
import { heldBack, isRaiseUpdateId, wentTo, type RaiseUpdate } from "./types";

/**
 * For Vizzy's get_raise_update (/api/agent/raise/updates, VIZZY_RAISE_ENABLED with
 * RAISE_UPDATES_ENABLED): the brand's investor updates, read only. The brand comes from the signed
 * canvas token, never the request. Each number comes with its figure as the server filled it, its
 * change since the last update sent and where it came from, so Vizzy never writes one of its own.
 */

export type AgentResult = { status: number; body: unknown };

export const UPDATE_ONE_NOTE =
  "Change only the words with revise_raise_update and the version you read. Numbers are filled by YouGrow: never write a figure. Never write about a round, a valuation, shares or terms. Only an admin sends an update, from its page.";
export const UPDATE_LIST_NOTE = "Read one with get_raise_update and its id before changing it; the newest is first.";
export const UPDATE_NONE_NOTE = "No updates yet. Offer to draft this month's with draft_raise_update.";

export async function updatesAgentGate(req: Request, deps: { limited?: (ctx: TenantContext, limit: RateLimitConfig) => Promise<boolean> } = {}): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: AgentResult }> {
  if (!isVizzyRaiseUpdatesEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  const ctx = tenantContextFromCanvasToken(verified.claims);
  if (await overLimit(ctx, AGENT_LIMIT, deps)) return { ok: false, result: { status: 429, body: { error: "rate_limited" } } };
  return { ok: true, ctx };
}

/** One update as Vizzy reads it. */
export function updateOut(u: RaiseUpdate, now: Date = new Date()) {
  const checks = updateChecks(u, null, now);
  const back = u.sent ? heldBack(u.sent) : { never: 0, unsure: 0 };
  return {
    id: u.id,
    version: u.version,
    status: u.status,
    month: u.month,
    url: updateHref(u.id),
    title: u.title,
    intro: u.intro,
    wins: u.wins,
    hard: u.hard,
    help: u.help,
    numbers: u.numbers.map((n) => ({ name: n.block.name, figure: n.block.display || "none", change: changeWords(n), source: labelWords(n.block, now) })),
    checks: [...checks.blocks, ...checks.warnings],
    ...(u.sent ? { sent: { at: u.sent.at, recipients: wentTo(u.sent), ...(back.never ? { not_sent_brand_stopped: back.never } : {}), ...(back.unsure ? { may_have_it_brand_stopped: back.unsure } : {}) } } : {}),
  };
}

/** An update by id; without one, the newest draft, else the list. */
export async function agentRaiseUpdates(ctx: TenantContext, updateId: string | null, deps: UpdateStoreDeps = {}): Promise<AgentResult> {
  if (updateId) {
    if (!isRaiseUpdateId(updateId)) return { status: 400, body: { error: "invalid_input" } };
    const u = await readUpdate(ctx, updateId, deps);
    return u ? { status: 200, body: { update: updateOut(u), note: UPDATE_ONE_NOTE } } : { status: 404, body: { error: "update_not_found" } };
  }
  const all = await listAllUpdates(ctx, deps);
  const draft = all.find((u) => u.status === "draft");
  if (draft) return { status: 200, body: { update: updateOut(draft), others: all.filter((u) => u.id !== draft.id).slice(0, 12).map(summaryOf), note: UPDATE_ONE_NOTE } };
  return { status: 200, body: { updates: all.slice(0, 12).map(summaryOf), note: all.length ? UPDATE_LIST_NOTE : UPDATE_NONE_NOTE } };
}
