import { pageLookOf } from "@/lib/looks/looks";
import { pageTokens } from "@/lib/looks/tokens";
import { loadThemeInput } from "@/lib/raise/docs/theme";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { isSitesFormFollowsPageEnabled } from "./flags";
import { formLookOf, type FormLook } from "./formLook";
import { liveSitePageVersion } from "./pages/service";
import { pageState } from "./pages/states";

/** The live page's look for the form, and the look's name for Embed & Design to show. */
export interface PageFormLook {
  look: FormLook;
  label: string;
}

/**
 * The look an idea's form takes from its live page (SITES_FORM_FOLLOWS_PAGE_ENABLED): the live
 * version's look in the brand's current colours, as the page itself draws it. Null with the switch
 * off, for a link only list (it has no page), while the idea's status keeps today's page at its
 * address (exploring), before the first publish, or when a read fails, so the form keeps the idea's
 * own colours whenever visitors can't see the page. Whether the idea uses its own colours is the caller's
 * check (usesOwnColours), since Embed & Design still names the look then. Reads the page, its live
 * version and the brand already loaded: no logos or fonts.
 */
export async function pageFormLook(
  ctx: TenantContext,
  campaign: Pick<Campaign, "id" | "linkOnly" | "archivedAt" | "idea">,
  tenant: Tenant | null,
  deps: { db?: FirestoreLike } = {},
): Promise<PageFormLook | null> {
  if (!isSitesFormFollowsPageEnabled() || campaign.linkOnly) return null;
  // The address draws its page only when the idea's status shows it, as hosted.tsx asks.
  if (pageState({ campaign }).show !== "block") return null;
  try {
    const live = await liveSitePageVersion(ctx, campaign.id, deps);
    if (!live) return null;
    const theme = await loadThemeInput(ctx, { loadTenant: async () => tenant, logos: async () => [], fonts: async () => [] });
    const key = pageLookOf(live.draft.look) ? live.draft.look : "clean";
    const tokens = pageTokens(theme, key);
    if (!tokens) return null;
    return { look: formLookOf(tokens), label: pageLookOf(key)?.label ?? key };
  } catch {
    return null;
  }
}
