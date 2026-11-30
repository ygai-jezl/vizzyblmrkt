import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { AgentAction } from "@/lib/types/agentAction";
import { fromVoiceChat } from "./words";

/**
 * Where a suggestion came from, when it came from a sign-up voice chat (ADR-0032): its `voice_chat`
 * signal names the sign-up, and the line names that sign-up's launch. Read when shown, so a
 * renamed launch shows its new name; a sign-up or launch gone, or one with no name, reads as "a
 * sign-up page".
 */

/** The sign-up a suggestion's voice chat signal names, or null. */
export function voiceChatSignupOf(a: Pick<AgentAction, "signals">): string | null {
  return a.signals.find((s) => s.kind === "voice_chat")?.ref ?? null;
}

/** For each suggestion from a voice chat, "From their voice chat on the {launch} sign-up page", by the suggestion's id. */
export async function voiceChatSources(ctx: TenantContext, actions: ReadonlyArray<Pick<AgentAction, "id" | "signals">>, db?: FirestoreLike): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const bySignup = new Map<string, string[]>();
  for (const a of actions) {
    const s = voiceChatSignupOf(a);
    if (s) bySignup.set(s, [...(bySignup.get(s) ?? []), a.id]);
  }
  if (!bySignup.size) return out;
  const repo = forTenant(ctx, db);
  const launches = new Map<string, string | null>();
  for (const [signupId, ids] of bySignup) {
    const signup = await repo.signups.getById(signupId).catch(() => null);
    let name: string | null = null;
    if (signup) {
      if (!launches.has(signup.campaignId)) launches.set(signup.campaignId, (await repo.campaigns.getById(signup.campaignId).catch(() => null))?.waitlistName || null);
      name = launches.get(signup.campaignId) ?? null;
    }
    for (const id of ids) out.set(id, fromVoiceChat(name));
  }
  return out;
}
