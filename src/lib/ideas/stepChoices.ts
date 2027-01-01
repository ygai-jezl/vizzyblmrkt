import { appOptions } from "@/lib/results/options";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { OfferChange } from "./offer";
import { ideaIsOver } from "./over";
import { actionKey, countsOf, type StepChoices } from "./stepCounts";

/**
 * What an idea's steps can count (IDEA_SIGNALS_ENABLED, Work task 87): what the brand's own shops and
 * apps say they send, from the same list the brand's one number is picked from
 * (src/lib/results/options.ts), so nobody types the name of an action.
 */

/** The brand's campaigns looked through for another idea that counts the same thing. */
const IDEAS_MAX = 200;

/**
 * Which of the brand's other open ideas count each action, by name. A customer's record says what
 * they did and not which product it was, so two ideas on one action count the same people and both say so.
 */
export async function countedElsewhere(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<Map<string, string[]>> {
  const all = await forTenant(ctx, db).campaigns.findFields(["waitlistName", "idea", "archivedAt", "linkOnly"], { limit: IDEAS_MAX });
  const out = new Map<string, string[]>();
  for (const c of all) {
    if (c.id === campaignId || c.linkOnly || c.idea?.justAList || ideaIsOver(c)) continue;
    for (const key of new Set((c.idea?.offer?.then ?? []).map((s) => actionKey(countsOf(s, c.idea?.offer?.run))))) {
      if (key) out.set(key, [...(out.get(key) ?? []), c.waitlistName]);
    }
  }
  return out;
}

/** What the editor offers for each step of one idea. */
export async function stepChoices(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<StepChoices> {
  const app = await appOptions(ctx, { db });
  if (!app) return { state: "none" };
  if (app.state !== "ready") return app;
  const elsewhere = await countedElsewhere(ctx, campaignId, db).catch(() => new Map<string, string[]>());
  return {
    state: "ready",
    actions: app.options.flatMap(({ number, name, source }) =>
      number.kind === "event" ? [{ connectionId: number.connectionId, event: number.event, name, source, alsoIn: elsewhere.get(`${number.connectionId}|${number.event}`) ?? [] }] : [],
    ),
  };
}

/** Why a change to the steps can't be saved, or null: a step counts only what this brand's shops and apps send now, or what it counted already. */
export async function stepsRefused(ctx: TenantContext, campaignId: string, steps: NonNullable<OfferChange["then"]>, db?: FirestoreLike): Promise<"action_not_found" | "actions_unread" | null> {
  const asked = new Set(steps.flatMap((s) => actionKey(s.counts ?? null) ?? []));
  if (!asked.size) return null;
  const stored = await forTenant(ctx, db).campaigns.getById(campaignId);
  for (const s of stored?.idea?.offer?.then ?? []) asked.delete(actionKey(s.counts ?? null) ?? "");
  if (!asked.size) return null;
  const app = await appOptions(ctx, { db });
  if (app?.state === "unread") return "actions_unread";
  const offered = new Set(app?.state === "ready" ? app.options.flatMap(({ number: n }) => (n.kind === "event" ? [`${n.connectionId}|${n.event}`] : [])) : []);
  return [...asked].every((key) => offered.has(key)) ? null : "action_not_found";
}
