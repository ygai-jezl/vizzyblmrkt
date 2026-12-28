import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { A_TEAM_MEMBER, FORMER_TEAM_MEMBER } from "./former";

/**
 * Team members' names for history screens. History keeps who did something as a user id only
 * (settings versions, catalog versions, agent decisions), and the name is looked up when shown:
 * only for people who are on this brand's team now, by a `tenant_users` row or because their
 * verified sign-in claims put them on this brand (the brand they first signed in with, which gives
 * them no row). Anyone else shows as "Former team member".
 */

/** What someone no longer on the team is called wherever history names who did something. */
export { A_TEAM_MEMBER, FORMER_TEAM_MEMBER };

/** A team member's name from `names` (teamMemberNames), or "Former team member". */
export function memberLabel(userId: string | null | undefined, names: Readonly<Record<string, string>>): string {
  return (userId && Object.hasOwn(names, userId) ? names[userId] : undefined) || FORMER_TEAM_MEMBER;
}

/** A user as Firebase Auth knows them: what a name is made from. */
export interface TeamUser {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  /** The brand their verified sign-in claims put them on (the brand they first signed in with), if any. */
  tenantId?: string | null;
}

/** Looks users up by id. The default asks Firebase Auth; tests pass their own. */
export type UserLookup = (uids: string[]) => Promise<TeamUser[]>;

/** Ids in one membership query (Firestore's `in` limit). */
const IN_CHUNK = 30;
/** Ids looked up at once (Firebase Auth's getUsers limit), and the most one screen asks about. */
const MAX_IDS = 100;

/** Firebase Auth's own answer, for ids the server already knows belong to this business. */
export async function firebaseLookup(uids: string[]): Promise<TeamUser[]> {
  const { adminAuth } = await import("@/lib/auth/adminAuth");
  const r = await adminAuth().getUsers(uids.map((uid) => ({ uid })));
  return r.users.map((u) => {
    const claimed = (u.customClaims as { tenant_id?: unknown } | undefined)?.tenant_id;
    return { uid: u.uid, displayName: u.displayName ?? null, email: u.email ?? null, tenantId: typeof claimed === "string" ? claimed : null };
  });
}

/** The user ids among those given, each once, as many as one screen asks about. An address is never one. */
const idsIn = (userIds: ReadonlyArray<string | null | undefined>): string[] =>
  [...new Set(userIds.filter((id): id is string => typeof id === "string" && id !== "" && !id.includes("@")))].slice(0, MAX_IDS);

const warnFailed = (whose: string, err: unknown) => console.warn(`[team] names lookup failed for ${whose}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);

/**
 * `{ userId: name }` for the ids given who are on this brand's team now: a `tenant_users` row for
 * it, or verified claims that put them on it. Their display name, else their sign-in address, or
 * "A team member" with `addresses: false` (what Vizzy is told, which never carries an address).
 * Ids of people who left, or that Firebase Auth no longer knows, are left out. Never throws: a
 * lookup that fails leaves everyone out, so the history still shows.
 */
export async function teamMemberNames(
  ctx: TenantContext,
  userIds: ReadonlyArray<string | null | undefined>,
  opts: { db?: FirestoreLike; lookup?: UserLookup; addresses?: boolean } = {},
): Promise<Record<string, string>> {
  return (await teamMembersNow(ctx, userIds, opts))?.names ?? {};
}

/**
 * Who of the ids given is on this brand's team now (`onTeam`, named or not), with their names as
 * teamMemberNames gives them, or null when the lookup failed, so a caller can tell "left the team"
 * from "couldn't tell". Never throws.
 */
export async function teamMembersNow(
  ctx: TenantContext,
  userIds: ReadonlyArray<string | null | undefined>,
  opts: { db?: FirestoreLike; lookup?: UserLookup; addresses?: boolean } = {},
): Promise<{ names: Record<string, string>; onTeam: Set<string> } | null> {
  const ids = idsIn(userIds);
  if (!ids.length) return { names: {}, onTeam: new Set() };
  try {
    const members = forTenant(ctx, opts.db).members;
    const rowed = new Set<string>();
    for (let i = 0; i < ids.length; i += IN_CHUNK) {
      const rows = await members.find({ where: [["userId", "in", ids.slice(i, i + IN_CHUNK)]] });
      for (const r of rows) rowed.add(r.userId);
    }
    // Everyone asked about is looked up: someone with no row may be on the team by their claims.
    const users = await (opts.lookup ?? firebaseLookup)(ids);
    const asked = new Set(ids);
    const names: Record<string, string> = {};
    const onTeam = new Set<string>();
    for (const u of users) {
      if (!asked.has(u.uid) || !(rowed.has(u.uid) || u.tenantId === ctx.tenantId)) continue;
      onTeam.add(u.uid);
      const name = u.displayName?.trim() || (opts.addresses === false ? A_TEAM_MEMBER : u.email?.trim());
      if (name) names[u.uid] = name;
    }
    return { names, onTeam };
  } catch (err) {
    warnFailed(ctx.tenantId, err);
    return null;
  }
}

/**
 * The display names of the ids given, on this brand's team or not, or null when the lookup failed.
 * Only for taking people out of what a model reads, where someone who left the team, or an owner who
 * isn't on this brand, is still a person a draft may name. Never show or send these: a screen names
 * people through teamMemberNames. Never throws.
 */
export async function namesToHide(ctx: TenantContext, userIds: ReadonlyArray<string | null | undefined>, opts: { lookup?: UserLookup } = {}): Promise<string[] | null> {
  const ids = idsIn(userIds);
  if (!ids.length) return [];
  try {
    const asked = new Set(ids);
    return (await (opts.lookup ?? firebaseLookup)(ids)).flatMap((u) => (asked.has(u.uid) && u.displayName?.trim()) || []);
  } catch (err) {
    warnFailed(ctx.tenantId, err);
    return null;
  }
}
