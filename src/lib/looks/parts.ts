import { isSitesLooksEnabled } from "@/lib/sites/flags";
import type { Tenant } from "@/lib/types/tenant";
import { brandLookKey } from "./looks";
import { pageTokens } from "./tokens";

/**
 * What the waitlist parts take from the brand's look (SITES_LOOKS_ENABLED): the button's fill and
 * text, and the corners. Only these, since they read on any page; a look's grounds and field
 * colours would not (a Dark look's fields on a light page). The parts set them as their own
 * defaults, under any `--yg-` variable the page sets. Null with the switch off or no look picked.
 * Reads only the brand record already loaded: no fonts, no logo.
 */
export interface PartsLook {
  accent: string;
  accentText: string;
  radius: number;
  buttonRadius: number;
}

export function partsLook(tenant: Pick<Tenant, "id" | "look" | "brandKit" | "brandTypography"> | null): PartsLook | null {
  if (!isSitesLooksEnabled() || !tenant) return null;
  const key = brandLookKey(tenant);
  if (!key) return null;
  const t = pageTokens({ tenantId: tenant.id, brandKit: tenant.brandKit, brandTypography: tenant.brandTypography }, key);
  return t ? { accent: t.button.fill, accentText: t.button.ink, radius: t.radius, buttonRadius: t.buttonRadius } : null;
}
