import { getBrandNewsletter } from "@/lib/tenant/newsletter";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isOneNewsletterEnabled } from "./flags";
import { normalizeNewsletterSettings } from "./settings";
import type { LaunchNewsletterView } from "./launchEnd";

/**
 * The brand's newsletter as one launch sees it (Work task 57): its name, and whether it sends to
 * this launch's weekly list. Null with NEWSLETTER_ONE_PER_BRAND_ENABLED off, so the launch's
 * screens stay as they were.
 */
export async function launchNewsletterOf(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<LaunchNewsletterView | null> {
  if (!isOneNewsletterEnabled()) return null;
  const ws = await getBrandNewsletter(ctx, db);
  if (!ws) return { newsletter: null };
  return { newsletter: { id: ws.id, name: ws.name, listed: normalizeNewsletterSettings(ws.newsletter).lists.includes(campaignId) } };
}
