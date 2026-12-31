import { isIdeaStartEnabled } from "@/lib/auth/flags";
import type { Tenant } from "@/lib/types/tenant";

/**
 * Whether we know that a brand has no website (IDEA_START_ENABLED), so nothing that needs one is
 * suggested to it: its founder was asked for theirs as they named the brand and left it empty, and no
 * Primary domain has been set since. For any other brand an empty Primary domain says nothing. Its site
 * may be in a programme's knowledge, or be where its form runs.
 */
export function hasNoWebsite(tenant: Pick<Tenant, "signupLink" | "rootDomain"> | null | undefined): boolean {
  return isIdeaStartEnabled() && !!tenant?.signupLink && !tenant.rootDomain?.trim();
}
