import { resolvePrivacyUrl } from "@/lib/email/footer";
import { place } from "@/lib/nav/places";
import { platformOrigin } from "@/lib/platform/origin";
import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { currentPageKey } from "../pageKeys";
import type { CheckFacts } from "./checks";

/**
 * What the checks read from the brand and the idea (./checks.ts): the privacy policy link its emails
 * and pages show, the idea's page key, and this copy's own addresses, `origin` being the one the
 * call came to. Read now, each time.
 */
export async function checkFacts(ctx: TenantContext, brand: Tenant | null, campaignId: string, origin: string, deps: { db?: FirestoreLike } = {}): Promise<CheckFacts> {
  const key = await currentPageKey(ctx, campaignId, { db: deps.db });
  return {
    privacyUrl: resolvePrivacyUrl(brand),
    privacyPlace: place("sending").label,
    pageKey: key?.keyId ?? null,
    origins: [...new Set([platformOrigin(), origin].filter(Boolean))],
  };
}
