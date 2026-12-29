import { isWaitlistEngineEnabled, isWaitlistEnginePilot, isWaitlistEngineUiEnabled } from "@/lib/lifecycle/waitlist/flags";
import { createWaitlistJourney } from "@/lib/lifecycle/service";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { newLaunchId, type CampaignSettings } from "./campaignSettings";
import { createLaunch, LaunchIdTakenError } from "./createLaunch";

/**
 * Make an idea, the one way every idea a person starts is made (New idea, POST /api/admin/campaigns).
 * Its id is the public `/waitlist/<id>` slug: the one somebody typed, or else one made from its name,
 * which gets a number when it is taken (createLaunch).
 */

export type NewIdeaResult = { ok: true; id: string } | { ok: false; error: "invalid_id" | "id_taken"; message: string };

export interface NewIdeaOptions {
  db?: FirestoreLike;
  nowMs?: number;
}

/** `asked.id` is what somebody typed for its address, or "" for one made from its name. */
export async function newIdea(ctx: TenantContext, asked: { id: string; settings: CampaignSettings }, opts: NewIdeaOptions = {}): Promise<NewIdeaResult> {
  // A derived id that is reserved ("Any" gives `any`) goes on to createLaunch, which suffixes it.
  const id = newLaunchId(asked.id, asked.settings.waitlistName);
  if (!id.ok) return { ok: false, error: "invalid_id", message: id.message };

  // Engine move (pilot): a pilot tenant's new launch starts on the lifecycle
  // engine, with a draft welcome journey there. Its first publish enrols everyone.
  const now = new Date(opts.nowMs ?? Date.now()).toISOString();
  const onLifecycle = isWaitlistEngineEnabled() && isWaitlistEngineUiEnabled() && isWaitlistEnginePilot(ctx.tenantId);
  let made: string;
  try {
    made = await createLaunch(
      forTenant(ctx, opts.db).campaigns,
      id.id,
      {
        ...asked.settings,
        createdAt: now,
        ...(onLifecycle
          ? {
              waitlistEngine: "lifecycle" as const,
              waitlistEngineSince: now,
              waitlistEngineHistory: [{ engine: "lifecycle" as const, at: now, by: ctx.email ?? ctx.userId ?? null }],
            }
          : {}),
      },
      { explicit: id.explicit },
    );
  } catch (err) {
    // Explicit slug taken, or derived suffixes exhausted.
    if (err instanceof LaunchIdTakenError) return { ok: false, error: "id_taken", message: err.message };
    throw err;
  }
  if (onLifecycle) {
    const created = await createWaitlistJourney(ctx, { campaignId: made }, { db: opts.db, nowMs: opts.nowMs }).catch(() => null);
    if (!created?.ok) console.warn(`[engine] welcome journey not created for new launch ${made}`);
  }
  return { ok: true, id: made };
}
