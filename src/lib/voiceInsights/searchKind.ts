import { indexSource, removeFromIndex, type IndexDeps } from "@/lib/search/indexer";
import { voiceChatSource } from "@/lib/search/feeders";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { SearchStore } from "@/lib/search/types";
import type { Signup } from "@/lib/types/signup";
import { isSearchKindVoiceChatEnabled } from "./flags";

/**
 * Voice chats in brand search (SEARCH_KIND_VOICE_CHAT_ENABLED, ADR-0032): a summary written
 * through as soon as it is done, and a launch's chats taken out before its sign-ups go. The person's
 * erase takes theirs out in src/lib/crm/eraseWorker.ts, and the scheduled check removes what is left
 * once the kind is off. Loaded only where one of these runs.
 */

/**
 * Index a chat's summary now, after it is done; the scheduled check would on the brand's next turn.
 * Never throws. Then the sign-up is read again: one erased (or its launch deleted) while this ran
 * comes straight back out, forced, so a summary is never left findable after its person's erase.
 */
export async function indexVoiceChat(
  ctx: TenantContext,
  signup: Pick<Signup, "id" | "email" | "phone" | "aiConversation">,
  launchName: string | null,
  deps: Pick<IndexDeps, "store" | "embed"> & { db?: FirestoreLike } = {},
): Promise<void> {
  if (!isSearchKindVoiceChatEnabled()) return;
  const source = voiceChatSource(ctx.tenantId, signup, launchName);
  if (!source) return;
  const store = deps.store ? { store: deps.store } : {};
  await indexSource(ctx, source, { ...store, ...(deps.embed ? { embed: deps.embed } : {}) }).catch(() => undefined);
  const now = await forTenant(ctx, deps.db)
    .signups.getById(signup.id)
    .catch(() => undefined);
  // A failed read leaves it: the erase removes it, forced, before the sign-up goes.
  if (now === undefined || (now && now.aiConversation?.insight?.state === "done")) return;
  await removeFromIndex(ctx, "voice_chat", signup.id, { force: true, ...store }).catch(() => undefined);
}

/**
 * Take every summed up chat of a launch out of search, before the launch's sign-ups are deleted:
 * forced, whatever any switch says, as an erase is. By equality on the launch and the summary's
 * state, paged by id. Returns how many were taken out; throws when one can't be, so the launch's
 * deletion stops before its sign-ups go.
 */
export async function removeLaunchVoiceChats(ctx: TenantContext, campaignId: string, deps: { db?: FirestoreLike; store?: SearchStore } = {}): Promise<number> {
  const repo = forTenant(ctx, deps.db);
  let removed = 0;
  let after: string | null = null;
  for (;;) {
    const rows: Array<Pick<Signup, "id">> = await repo.signups.find({
      where: [
        ["campaignId", "==", campaignId],
        ["aiConversation.insight.state", "==", "done"],
      ],
      orderBy: [["__name__", "asc"]],
      ...(after ? { startAfter: [after] } : {}),
      limit: 200,
      select: ["tenantId"],
    });
    for (const s of rows) {
      const outcome = await removeFromIndex(ctx, "voice_chat", s.id, { force: true, ...(deps.store ? { store: deps.store } : {}) });
      // Stop before the launch's sign-ups go, while they still say which chats to take out: the delete is refused and can be tried again.
      if (outcome === "failed") throw new Error("voice_chat_search_remove_failed");
      if (outcome === "removed") removed += 1;
    }
    if (rows.length < 200) return removed;
    after = rows[rows.length - 1]!.id;
  }
}
