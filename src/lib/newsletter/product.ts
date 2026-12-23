import { getBrandNewsletter } from "@/lib/tenant/newsletter";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isOneNewsletterEnabled } from "./flags";
import { normalizeNewsletterSettings } from "./settings";
import type { ProductNewsletterView } from "./productNote";

/**
 * The brand's newsletter as one product sees it (Work task 57): its name, whether it takes What's new
 * from this product, and the section's heading. Null with NEWSLETTER_ONE_PER_BRAND_ENABLED off.
 */
export async function productNewsletterOf(ctx: TenantContext, connectionId: string, db?: FirestoreLike): Promise<ProductNewsletterView | null> {
  if (!isOneNewsletterEnabled()) return null;
  const ws = await getBrandNewsletter(ctx, db);
  if (!ws) return { newsletter: null };
  const { whatsNew } = normalizeNewsletterSettings(ws.newsletter);
  return { newsletter: { id: ws.id, name: ws.name, ticked: whatsNew.productIds.includes(connectionId), heading: whatsNew.heading } };
}
