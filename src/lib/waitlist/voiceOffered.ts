import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import type { Campaign } from "@/lib/types/campaign";
import { brandCanUseCostly } from "@/lib/plans/brandAccess";

/**
 * The launch as its sign-up pages show it (AI credits, decision 34): the sign-up voice chat turned
 * off where the brand's plan leaves it out, so neither the hosted page nor the embed offers a chat
 * the token route would refuse, and a voice chat link from an email opens the page without it.
 * The launch as stored while AI_CREDITS_ENABLED is off, or when the plan includes the chat.
 * `tenant` is the brand the page has read already (read again only when that read failed).
 */
export async function withVoiceChatAsOffered<C extends Pick<Campaign, "aiConversation">>(
  ctx: Pick<TenantContext, "tenantId">,
  campaign: C,
  tenant: Tenant | null,
): Promise<C> {
  if (!campaign.aiConversation?.enabled) return campaign;
  const load = async (id: string) => tenant ?? getTenantById(id).catch(() => null);
  if (await brandCanUseCostly(ctx, "waitlist_voice", load)) return campaign;
  return { ...campaign, aiConversation: { ...campaign.aiConversation, enabled: false } };
}
