import { isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import type { TenantContext } from "@/lib/tenant/types";
import { roomChatIncluded, type ChatAccessDeps } from "./access";
import { isRoomQuestionsEnabled } from "./flags";

/**
 * What Vizzy's chat envelope says about Ask the room's questions (`raiseRoomQuestions`): "1" with
 * ROOM_QUESTIONS_ENABLED on and the brand granted the Raise kit and the plan feature room_chat, ""
 * otherwise so a chat that had it loses it, and nothing at all while Vizzy can't work on decks. The
 * grants are read only with the switch on.
 */
export async function roomQuestionsForVizzy(ctx: TenantContext, deps: ChatAccessDeps = {}): Promise<string | undefined> {
  if (!isVizzyRaiseEnabled()) return undefined;
  if (!isRoomQuestionsEnabled()) return "";
  const r = await roomChatIncluded(ctx, deps).catch(() => ({ kit: false, chat: false }));
  return r.kit && r.chat ? "1" : "";
}
