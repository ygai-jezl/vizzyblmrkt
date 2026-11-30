import type { TenantRole } from "@/lib/types/tenantUser";
import { isSearchKindVoiceChatEnabled } from "@/lib/voiceInsights/flags";

/**
 * Who may find people's words in brand search (PEOPLE_SEARCH_KINDS, ADR-0032): a person in the app
 * whose role is admin, while SEARCH_KIND_VOICE_CHAT_ENABLED is on. Never Vizzy, a member or a
 * search with no viewer. Kept apart from ./query.ts so a route can ask without loading the search.
 */
export function findsPeopleKinds(viewer: { role: TenantRole | undefined; uid: string } | { agent: "vizzy"; forRole: TenantRole | undefined } | undefined): boolean {
  return viewer !== undefined && !("agent" in viewer) && viewer.role === "admin" && isSearchKindVoiceChatEnabled();
}
