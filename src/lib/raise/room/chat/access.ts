import { brandCanUse } from "@/lib/plans/brandAccess";
import type { TenantContext } from "@/lib/tenant";
import type { Tenant } from "@/lib/types/tenant";
import { isRoomChatEnabled } from "./flags";

/**
 * Whether a brand may use Ask the room at all (ROOM_CHAT_ENABLED): the switch, the plan feature
 * room_chat (Ultra and above, or the brand's own grant) and the Raise kit, checked on every question
 * and every change. The brand's own setting and each link's are checked by the caller. A failed read
 * answers no.
 */
export interface ChatAccessDeps {
  /** The Raise kit grant (tests pass their own). */
  granted?: (ctx: TenantContext) => Promise<boolean>;
  /** The room_chat plan feature (tests pass their own). */
  chatGranted?: (ctx: TenantContext) => Promise<boolean>;
}

export async function roomChatIncluded(ctx: TenantContext, deps: ChatAccessDeps = {}): Promise<{ kit: boolean; chat: boolean }> {
  const [kit, chat] = await Promise.all([
    (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false),
    (deps.chatGranted ?? ((c) => brandCanUse(c, "room_chat")))(ctx).catch(() => false),
  ]);
  return { kit, chat };
}

export async function roomChatAllowed(ctx: TenantContext, deps: ChatAccessDeps = {}): Promise<boolean> {
  if (!isRoomChatEnabled()) return false;
  const r = await roomChatIncluded(ctx, deps);
  return r.kit && r.chat;
}

/**
 * The brand's own privacy policy, which the room page links to under the box as "<brand>'s privacy
 * policy": never the deployment's default (EMAIL_DEFAULT_PRIVACY_URL), which is someone else's. Only
 * an http or https address. Null when the brand has none: the box isn't offered and can't be turned on.
 */
export function brandPrivacyUrl(tenant: Pick<Tenant, "emailSenderConfig"> | null | undefined): string | null {
  const url = tenant?.emailSenderConfig?.privacyPolicyUrl?.trim();
  return url && /^https?:\/\//i.test(url) ? url : null;
}
