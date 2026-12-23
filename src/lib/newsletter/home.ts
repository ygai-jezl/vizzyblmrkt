import { getBrandNewsletter } from "@/lib/tenant/newsletter";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Workspace } from "@/lib/types/workspace";
import { isOneNewsletterEnabled } from "./flags";

/**
 * Where a newsletter Vizzy drafts goes (NEWSLETTER_ONE_PER_BRAND_ENABLED, Work task 57): into the
 * brand's newsletter, whichever programme is on screen, so its sections come from the newsletter's
 * Settings and This week finds it. A blog, an email sequence, a brand with no newsletter yet or the
 * switch off: the programme asked for, as before.
 */
export async function newsletterHomeFor(
  ctx: TenantContext,
  ws: Workspace,
  intake: { strategy: { objective: string }; topology: { hubChannel: string } },
  db?: FirestoreLike,
): Promise<Workspace> {
  if (!isOneNewsletterEnabled()) return ws;
  if (intake.topology.hubChannel !== "newsletter" || intake.strategy.objective === "email_sequence") return ws;
  return (await getBrandNewsletter(ctx, db)) ?? ws;
}
