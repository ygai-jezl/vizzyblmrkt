import { isWaitlistEngineEnabled, isWaitlistEnginePilot, isWaitlistEngineUiEnabled } from "@/lib/lifecycle/waitlist/flags";
import { createWaitlistJourney } from "@/lib/lifecycle/service";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import { isIdeaSignalsEnabled } from "@/lib/ideas/flags";
import { keepQuestions } from "@/lib/waitlist/questions";
import { newLaunchId, type CampaignSettings } from "./campaignSettings";
import { createLaunch, LaunchIdTakenError } from "./createLaunch";

/**
 * Make an idea, the one way every idea a person starts is made: New idea (POST /api/admin/campaigns),
 * and the one a founder describes as they name their brand (src/lib/signupLinks/firstIdea.ts). Its id
 * is the public `/waitlist/<id>` slug: the one somebody typed, or else one made from its name, which
 * gets a number when it is taken (createLaunch).
 */

export type NewIdeaResult = { ok: true; id: string } | { ok: false; error: "invalid_id" | "id_taken"; message: string };

export interface NewIdeaOptions {
  db?: FirestoreLike;
  nowMs?: number;
  /**
   * It is the idea a founder's sentence starts: marked so, and found again rather than made twice when
   * it is asked for once more. `id` is for a brand's name that has no letter or number an id can hold,
   * and `earlier` the one an earlier try left, which is finished instead, whatever the name is now.
   */
  fromSignup?: { id: string; earlier?: Pick<Campaign, "id" | "waitlistEngine"> };
}

/** `asked.id` is what somebody typed for its address, or "" for one made from its name. */
export async function newIdea(ctx: TenantContext, asked: { id: string; settings: CampaignSettings }, opts: NewIdeaOptions = {}): Promise<NewIdeaResult> {
  // A derived id that is reserved ("Any" gives `any`) goes on to createLaunch, which suffixes it.
  let id = newLaunchId(asked.id, asked.settings.waitlistName);
  if (!id.ok && opts.fromSignup) id = { ok: true, id: opts.fromSignup.id, explicit: false };
  if (!id.ok) return { ok: false, error: "invalid_id", message: id.message };

  // Engine move (pilot): a pilot tenant's new launch starts on the lifecycle
  // engine, with a draft welcome journey there. Its first publish enrols everyone.
  const now = new Date(opts.nowMs ?? Date.now()).toISOString();
  const earlier = opts.fromSignup?.earlier;
  const onLifecycle = earlier ? earlier.waitlistEngine === "lifecycle" : isWaitlistEngineEnabled() && isWaitlistEngineUiEnabled() && isWaitlistEnginePilot(ctx.tenantId);
  let made = earlier?.id;
  try {
    made ??= await createLaunch(
      forTenant(ctx, opts.db).campaigns,
      id.id,
      {
        ...asked.settings,
        questions: keepQuestions([], asked.settings.questions, isIdeaSignalsEnabled()),
        createdAt: now,
        ...(opts.fromSignup ? { fromSignup: true as const } : {}),
        ...(onLifecycle
          ? {
              waitlistEngine: "lifecycle" as const,
              waitlistEngineSince: now,
              waitlistEngineHistory: [{ engine: "lifecycle" as const, at: now, by: ctx.email ?? ctx.userId ?? null }],
            }
          : {}),
      },
      { explicit: id.explicit, ...(opts.fromSignup ? { same: (held) => held.fromSignup === true } : {}) },
    );
  } catch (err) {
    // Explicit slug taken, or derived suffixes exhausted.
    if (err instanceof LaunchIdTakenError) return { ok: false, error: "id_taken", message: err.message };
    throw err;
  }
  if (onLifecycle) {
    const created = await createWaitlistJourney(ctx, { campaignId: made }, { db: opts.db, nowMs: opts.nowMs }).catch(() => null);
    // One found again has its journey already.
    if (!created?.ok && created?.error !== "journey_exists") console.warn(`[engine] welcome journey not created for new launch ${made}`);
  }
  return { ok: true, id: made };
}
