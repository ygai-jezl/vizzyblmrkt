import { createHash } from "node:crypto";
import { defaultCampaignSettings } from "@/lib/admin/campaignSettings";
import { newIdea } from "@/lib/admin/newIdea";
import { isIdeaStartEnabled } from "@/lib/auth/flags";
import { inTime } from "@/lib/brandSkills/inTime";
import { newIdeaConfirms, startsConfirming } from "@/lib/consent/confirmByRegion";
import { isIdeaOfferEnabled } from "@/lib/ideas/flags";
import { setIdea } from "@/lib/ideas/service";
import { runPageChecks } from "@/lib/sites/pages/checkRunner";
import { makeSitePage } from "@/lib/sites/pages/service";
import { forgetMaking, forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";

/**
 * A founder's first idea (Work task 81, IDEA_START_ENABLED). The sentence they typed as they named
 * their brand becomes an idea with the brand's name, and the line under that name on its page. No
 * model writes any of it and it costs no credits. The page is a draft until they press Publish.
 *
 * Their brand is made first and is theirs whatever happens here. Its record keeps the sentence until
 * the page has it, so when this fails or takes too long Home tries again (HomeV2), and asking twice, or
 * twice at the same moment, never makes a second idea or a second page. Nor does it make one beside an
 * idea they made themselves before it could: that one is their first, and the sentence is let go.
 *
 * With IDEA_OFFER_ENABLED the sentence is also the idea's What it is line, word for word (Work task 87).
 * Nobody has looked at it for claims that need proof, so its card says so until somebody does.
 */

/** How long it is waited for. A region that is down can keep a write trying for minutes. */
const WAIT_MS = 8_000;

/** Whether the brand's founder typed a sentence that no page has yet. */
export function owesFirstIdea(tenant: Pick<Tenant, "signupLink"> | null | undefined): boolean {
  return isIdeaStartEnabled() && !!tenant?.signupLink?.making;
}

export interface FirstIdeaDeps {
  /** The database of the brand's region, and the control plane one (tests). */
  db?: FirestoreLike;
  controlDb?: FirestoreLike;
  nowMs?: number;
  waitMs?: number;
}

/**
 * Make it, for a brand that is owed one. Whether the idea is there now. Never throws, and answers
 * within WAIT_MS: what is still being made then goes on by itself, and Home looks again.
 */
export async function makeFirstIdea(tenant: Tenant, deps: FirstIdeaDeps = {}): Promise<boolean> {
  return inTime(make(tenant, deps), deps.waitMs ?? WAIT_MS).catch(() => {
    console.error("[start] a founder's first idea is taking too long", { tenantId: tenant.id });
    return false;
  });
}

async function make(tenant: Tenant, deps: FirstIdeaDeps): Promise<boolean> {
  const { db, nowMs } = deps;
  const ctx: TenantContext = { tenantId: tenant.id, region: tenant.region, userId: tenant.ownerId, role: "admin", source: "system" };
  let there = false;
  try {
    // What the brand has already. A link only list, such as the one for investor updates, isn't an idea.
    const ideas = (await forTenant(ctx, db).campaigns.findFields(["fromSignup", "linkOnly", "waitlistEngine", "idea"])).filter((idea) => !idea.linkOnly);
    const earlier = ideas.find((idea) => idea.fromSignup);
    if (!earlier && ideas.length > 0) {
      await forgetMaking(tenant.id, deps.controlDb);
      return true;
    }
    const idea = await newIdea(
      ctx,
      // As New idea starts one: people confirm by email where the brand's region asks for it.
      { id: "", settings: { ...defaultCampaignSettings(), waitlistName: tenant.tenantName, usesSignupVerification: startsConfirming(newIdeaConfirms(ctx), "EMAIL") } },
      { db, nowMs, fromSignup: { id: `idea-${createHash("sha256").update(tenant.id).digest("hex").slice(0, 8)}`, ...(earlier ? { earlier } : {}) } },
    );
    if (!idea.ok) throw Object.assign(new Error(idea.message), { code: idea.error });
    there = true;
    const said = tenant.signupLink?.making;
    // An earlier try's line, or one they wrote on its card since, stays as it is.
    if (isIdeaOfferEnabled() && said && !earlier?.idea?.offer?.what) {
      const line = await setIdea(ctx, idea.id, { offer: { what: said } }, { db, ...(nowMs === undefined ? {} : { nowIso: new Date(nowMs).toISOString() }) });
      if (!line.ok) throw Object.assign(new Error(line.error), { code: line.error });
    }
    const page = await makeSitePage(ctx, idea.id, { db, nowMs, tenant, check: (draft, campaign, brand) => runPageChecks(ctx, draft, campaign, brand, { db }) });
    // It has one already: an earlier try's, or one they made themselves meanwhile, from the same sentence.
    if (!page.ok && page.error !== "page_exists") throw Object.assign(new Error(page.error), { code: page.error });
    await forgetMaking(tenant.id, deps.controlDb);
  } catch (err) {
    console.error(`[start] ${there ? "a founder's page wasn't finished" : "a founder's first idea wasn't made"}`, { tenantId: tenant.id, code: String((err as { code?: unknown } | null)?.code ?? "unknown") });
  }
  return there;
}
