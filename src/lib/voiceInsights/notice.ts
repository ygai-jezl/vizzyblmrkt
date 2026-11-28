import { brandCanUse } from "@/lib/plans/brandAccess";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { isVoiceInsightsEnabled } from "./flags";
import { VOICE_NOTICE_VERSION } from "./words";

type Launch = Pick<Campaign, "aiConversation">;

/** Whether a launch reads its voice chats with AI: the voice chat on and its box ticked. Pure. */
export function launchReadsWithAi(campaign: Launch | null | undefined): boolean {
  return campaign?.aiConversation?.enabled === true && campaign.aiConversation.readWithAi === true;
}

/**
 * The notice in force on a launch's voice chat (ADR-0032, decision 40), or null for none: the
 * switch, the launch's box and the brand's voice_insights all there. The public pages show the
 * notice line only then; the token route keeps the version the widget sent only when it matches;
 * the complete route keeps it on the chat only when it still does. A chat without it is never read.
 */
export async function voiceNoticeFor(
  ctx: Pick<TenantContext, "tenantId">,
  campaign: Launch | null | undefined,
  load?: (id: string) => Promise<Tenant | null>,
): Promise<string | null> {
  if (!isVoiceInsightsEnabled() || !launchReadsWithAi(campaign)) return null;
  const granted = await (load ? brandCanUse(ctx, "voice_insights", load) : brandCanUse(ctx, "voice_insights")).catch(() => false);
  return granted ? VOICE_NOTICE_VERSION : null;
}

/** What the widget needs to show the notice line: the brand's name, or undefined when no notice is in force. */
export async function widgetVoiceNotice(
  ctx: Pick<TenantContext, "tenantId">,
  campaign: Launch & Pick<Campaign, "productName" | "waitlistName">,
  tenant: Pick<Tenant, "tenantName"> | null | undefined,
  load?: (id: string) => Promise<Tenant | null>,
): Promise<{ brand: string } | undefined> {
  const notice = await voiceNoticeFor(ctx, campaign, load);
  if (!notice) return undefined;
  const brand = tenant?.tenantName?.trim() || campaign.productName?.trim() || campaign.waitlistName?.trim() || "This brand";
  return { brand };
}
