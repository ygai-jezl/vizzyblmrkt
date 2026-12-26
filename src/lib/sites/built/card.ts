import { getTenantById, type TenantContext } from "@/lib/tenant";
import type { BuiltPageCheck } from "@/lib/types/builtPage";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { workKeyAppLabel } from "@/lib/work/keys/types";
import { isSitesHostingEnabled, isSitesMoreEditorsEnabled } from "../flags";
import { tenantMayHost } from "./access";
import { draftNow, getBuiltPage, type BuiltDeps } from "./drafts";
import { BUILT_CARD_WORDS, CHECKS_OLD_WORDS } from "./words";

/** What Page from your editor shows: the draft, and what couldn't be read or checked again. Never the pass, the key or who saved it. */
export interface BuiltCard {
  draft: { files: number; bytes: number; savedAt: string; editor: string | null; checks: Array<Pick<BuiltPageCheck, "code" | "result" | "message">> } | null;
  problem: string | null;
}

/**
 * Page from your editor for an idea, or null where there is none: the switch is off, the brand may
 * not host, or it's a link only list, whose address stays private. A read that fails is said on the
 * card, never shown as nothing saved. When it's the brand that can't be read, nobody knows whether
 * it may host, so the card only says so where a page is saved.
 */
export async function builtCardOf(
  ctx: TenantContext,
  campaign: Pick<Campaign, "id" | "linkOnly">,
  origin: string,
  deps: BuiltDeps & { loadTenant?: (id: string) => Promise<Tenant | null> } = {},
): Promise<BuiltCard | null> {
  if (!isSitesHostingEnabled() || campaign.linkOnly) return null;
  const unreadable = (err: unknown): BuiltCard => {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[built_pages] the card couldn't read the draft", tenantId: ctx.tenantId, campaignId: campaign.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return { draft: null, problem: BUILT_CARD_WORDS.unreadable };
  };
  let brand: Tenant | null;
  try {
    brand = await (deps.loadTenant ?? getTenantById)(ctx.tenantId);
  } catch (err) {
    const card = unreadable(err);
    return (await getBuiltPage(ctx, campaign.id, deps).catch(() => null))?.draft ? card : null;
  }
  if (!tenantMayHost(brand)) return null;
  try {
    const { draft, old } = await draftNow(ctx, brand, await getBuiltPage(ctx, campaign.id, deps), origin, deps);
    return {
      draft: draft && {
        files: draft.files.length,
        bytes: draft.bytes,
        savedAt: draft.savedAt,
        editor: draft.savedWith ? workKeyAppLabel(draft.savedWith, isSitesMoreEditorsEnabled()) : null,
        checks: draft.checks.map(({ code, result, message }) => ({ code, result, message })),
      },
      problem: old ? CHECKS_OLD_WORDS[old] : null,
    };
  } catch (err) {
    return unreadable(err);
  }
}
