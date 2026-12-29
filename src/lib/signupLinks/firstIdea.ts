import { createHash } from "node:crypto";
import { defaultCampaignSettings } from "@/lib/admin/campaignSettings";
import { newIdea } from "@/lib/admin/newIdea";
import { isIdeaStartEnabled } from "@/lib/auth/flags";
import { newIdeaConfirms, startsConfirming } from "@/lib/consent/confirmByRegion";
import { runPageChecks } from "@/lib/sites/pages/checkRunner";
import { makeSitePage } from "@/lib/sites/pages/service";
import { forgetMaking } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";

/**
 * A founder's first idea (Work task 81, IDEA_START_ENABLED). The sentence they typed as they named
 * their brand becomes an idea with the brand's name, and the line under that name on its page. No
 * model writes any of it and it costs no credits. The page is a draft until they press Publish.
 *
 * Their brand is made first and is theirs whatever happens here. Its record keeps the sentence until
 * the page has it, so when this fails Home tries again (HomeV2), and asking twice, or twice at the
 * same moment, never makes a second idea or a second page.
 */

/** Whether the brand's founder typed a sentence that no page has yet. */
export function owesFirstIdea(tenant: Pick<Tenant, "signupLink"> | null | undefined): boolean {
  return isIdeaStartEnabled() && !!tenant?.signupLink?.making;
}

export interface FirstIdeaDeps {
  /** The database of the brand's region, and the control plane one (tests). */
  db?: FirestoreLike;
  controlDb?: FirestoreLike;
  nowMs?: number;
}

/** Make it, for a brand that is owed one. Whether the idea is there now. Never throws. */
export async function makeFirstIdea(tenant: Tenant, deps: FirstIdeaDeps = {}): Promise<boolean> {
  const { db, nowMs } = deps;
  const ctx: TenantContext = { tenantId: tenant.id, region: tenant.region, userId: tenant.ownerId, role: "admin", source: "system" };
  let there = false;
  try {
    const idea = await newIdea(
      ctx,
      // As New idea starts one: people confirm by email where the brand's region asks for it.
      { id: "", settings: { ...defaultCampaignSettings(), waitlistName: tenant.tenantName, usesSignupVerification: startsConfirming(newIdeaConfirms(ctx), "EMAIL") } },
      { db, nowMs, fromSignup: { id: `idea-${createHash("sha256").update(tenant.id).digest("hex").slice(0, 8)}` } },
    );
    if (!idea.ok) throw Object.assign(new Error(idea.message), { code: idea.error });
    there = true;
    const page = await makeSitePage(ctx, idea.id, { db, nowMs, tenant, check: (draft, campaign, brand) => runPageChecks(ctx, draft, campaign, brand, { db }) });
    // It has one already: an earlier try's, or one they made themselves meanwhile, from the same sentence.
    if (!page.ok && page.error !== "page_exists") throw Object.assign(new Error(page.error), { code: page.error });
    await forgetMaking(tenant.id, deps.controlDb);
  } catch (err) {
    console.error(`[start] ${there ? "a founder's page wasn't finished" : "a founder's first idea wasn't made"}`, { tenantId: tenant.id, code: String((err as { code?: unknown } | null)?.code ?? "unknown") });
  }
  return there;
}
