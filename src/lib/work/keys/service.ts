import { z } from "zod";
import {
  countWorkSessionsOfKey,
  createWorkKey,
  getOrganisation,
  getTenantById,
  getWorkKey,
  listWorkKeysByBrands,
  listWorkKeysByUser,
  reserveWorkKeyDay,
  revokeWorkKey as revokeStoredWorkKey,
  type WorkKeyReservation,
} from "@/lib/tenant";
import { sessionSignedInAt } from "@/lib/auth/session";
import { isSitesMcpEnabled, isSitesMoreEditorsEnabled } from "@/lib/sites/flags";
import { isClosedConnection } from "@/lib/connect/builders/signIn";
import { isBase44McpEnabled, isLovableMcpEnabled } from "@/lib/connect/flags";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { FORMER_TEAM_MEMBER } from "@/lib/team/former";
import { teamMembersNow } from "@/lib/team/names";
import type { Region, Tenant } from "@/lib/types/tenant";
import { dayIn } from "../schedule";
import { mapLimit, nowOf, workNameOf, type WorkDeps, type WorkScope } from "../scope";
import { deleteOAuthTokensOfGrant } from "@/lib/tenant/oauthTokens";
import { isMcpSignInEnabled, isWorkSessionLearningEnabled } from "../flags";
import { clientPagePath } from "@/lib/oauth/clientMetadata";
import { forgetSignInTokens, forgetWorkKey } from "./auth";
import { newWorkKey, workKeyHash, workKeyHint, type NewWorkKey } from "./token";
import {
  DEFAULT_WORK_KEY_EXPIRY,
  defaultPermissions,
  isBuilderKeyApp,
  isExpiringWorkKey,
  isLiveWorkKey,
  isSignInConnection,
  isSessionApp,
  keyPermissions,
  permissionsAllowed,
  recordsSessions,
  WORK_KEY_ACCESS,
  WORK_KEY_ACCESS_LABEL,
  WORK_KEY_APP_LABEL,
  WORK_KEY_APPS,
  WORK_KEY_EXPIRY_DAYS,
  WORK_KEY_ID,
  WORK_KEY_LIMITS,
  WORK_KEY_PERMISSION_LABEL,
  WORK_KEY_PERMISSIONS,
  WORK_KEY_REVOKE_LABEL,
  WORK_KEY_REVOKE_WHY,
  WorkKeyNameSchema,
  type BuilderOff,
  type WorkKey,
  type WorkKeyAccess,
  type WorkKeyApp,
  type WorkKeyDayCounter,
  type WorkKeyPermission,
  type WorkKeyRevokeWhy,
} from "./types";
import { keySeesLine, keyStoppedLine, keyWaitsLine, otherBrandsKeysLine, WORK_KEY_LINES, WORK_KEY_MESSAGES, type WorkKeyRefusal } from "./words";

/**
 * Work keys for people (K's Work slice, plan decisions 1 to 6): make, list and revoke, the live
 * caps, and who sees and revokes which key, all worked out from live data on every request.
 *
 * Who sees and revokes a key (decision 5), read each time from the key's brand and the live
 * organisation record, never from anything kept on the key:
 * - the person: their own keys;
 * - a brand's admins: every key made in that brand, a brand on its own included. "Admin" is the
 *   role the person has in the brand they're in now, as Work's own delete rule reads it, so an
 *   admin sees and revokes the keys of the brand they are in;
 * - the organisation's owners: every key made in a brand the organisation lists now.
 * A brand move changes no key: the new organisation's owners see its keys at once, and the old
 * one's no longer do.
 *
 * Making a key needs a sign in in the last 10 minutes (decision 6). A script is always read only,
 * and so is every key on a plan without `work_keys_write` (Free, question 2); with plans off, as
 * on a self-hosted copy, every key may write back.
 */

export interface WorkKeyDeps extends WorkDeps {
  /** When the session was signed in (tests pass their own). */
  signedInAt?: () => Promise<{ userId: string; at: Date } | null>;
  /** Makes a key (tests pass their own, built from parts, so no whole key sits in a test). */
  makeKey?: () => NewWorkKey;
}

export type WorkKeyResult<T> =
  | { ok: true; status: 200 | 201; value: T }
  | { ok: false; status: 400 | 403 | 404 | 409; error: WorkKeyRefusal | "invalid_input"; message: string };

const STATUS: Partial<Record<WorkKeyRefusal, 400 | 403 | 404 | 409>> = {
  sign_in_again: 403,
  keys_full_person: 409,
  keys_full_organisation: 409,
  key_missing: 404,
};

function refuse(error: WorkKeyRefusal): Extract<WorkKeyResult<never>, { ok: false }> {
  return { ok: false, status: STATUS[error] ?? 400, error, message: WORK_KEY_MESSAGES[error] };
}

const ok = <T>(value: T, status: 200 | 201 = 200): WorkKeyResult<T> => ({ ok: true, status, value });

// --- Inputs ------------------------------------------------------------------------------------

/** What the make dialog sends. The brand is the one the person is in; nothing else comes from here. */
export const MakeWorkKeyBodySchema = z
  .object({
    name: WorkKeyNameSchema,
    app: z.enum(WORK_KEY_APPS),
    access: z.enum(WORK_KEY_ACCESS).default("read_write"),
    expiresInDays: z
      .number()
      .refine((n): n is (typeof WORK_KEY_EXPIRY_DAYS)[number] => (WORK_KEY_EXPIRY_DAYS as readonly number[]).includes(n), { message: "30, 90 or 365" })
      .default(DEFAULT_WORK_KEY_EXPIRY),
    /** Record coding sessions: on unless the person turns it off; only a Claude Code key that writes back records. */
    sessions: z.boolean().default(true),
    /** Keep full transcripts of them, where the organisation keeps them (group 8). Off unless ticked. */
    transcripts: z.boolean().default(false),
    /** What the key opens (slice 4): Work, Sites or both, while SITES_MCP_ENABLED is on. Left out: Work, or both for Antigravity. */
    permissions: z.array(z.enum(WORK_KEY_PERMISSIONS)).min(1).max(WORK_KEY_PERMISSIONS.length).optional(),
  })
  .strict();
export type MakeWorkKeyBody = z.infer<typeof MakeWorkKeyBodySchema>;

/** What the revoke dialog sends. */
export const RevokeWorkKeyBodySchema = z.object({ why: z.enum(WORK_KEY_REVOKE_WHY) }).strict();

// --- What the keys page reads ------------------------------------------------------------------

export type WorkKeyState = "live" | "expiring" | "expired" | "revoked" | "stopped";

/** A key as the keys page shows it: never its hash, and never the key. */
export interface WorkKeyView {
  id: string;
  name: string;
  app: WorkKeyApp;
  appLabel: string;
  access: WorkKeyAccess;
  accessLabel: string;
  /** The secret's last 4 characters. */
  hint: string;
  brandId: string;
  brandName: string;
  userId: string;
  /** The person's name, or "Former team member" once they left the brand's team. */
  person: string;
  mine: boolean;
  createdAt: string;
  expiresAt: string;
  /** The expiry's day in the key's brand's time zone. */
  expiresDay: string;
  lastUsedAt: string | null;
  lastTool: string | null;
  state: WorkKeyState;
  /** For a stopped key: why, in words. */
  stopped: string | null;
  revokedAt: string | null;
  /** Who revoked it, by name ("You" for the person reading). */
  revokedBy: string | null;
  revokedWhy: WorkKeyRevokeWhy | null;
  revokedWhyLabel: string | null;
  canRevoke: boolean;
  /** It records coding sessions (a Claude Code key that writes back, with Record coding sessions on, in a brand whose plan lets it write back now). */
  records: boolean;
  /** How many coding sessions it has recorded; null for a key that never records them. */
  sessions: number | null;
  /** It was made to keep full transcripts of its sessions (they're kept only while the organisation keeps them). */
  transcripts: boolean;
  /** What it opens: Work, Sites or both, and Products for an app builder's AI. A key made before slice 4 opens Work only. */
  opens: readonly WorkKeyPermission[];
  /** "Work and Sites", for the list. */
  opensLabel: string;
  /** For an app that signed in (website builder 9): the site that vouches for it (null when it named itself) and where it sends people back. */
  /** For a connection: the host of the app's page and the rest of its address (both null when it named itself), and where it sends people back. */
  signIn: { host: string | null; path: string | null; back: string } | null;
}

export interface WorkKeysPage {
  /** The organisation's name in the organisation view, the brand's in the brand view. */
  name: string;
  /** The brand the person is in: new keys are made in it. */
  brand: { id: string; name: string };
  /** "This key sees every task in Lumen, across Lumen Notes and Lumen Docs, as you do." */
  sees: string;
  /** "Its suggestions and drafted decisions wait in Review when you're in Lumen Notes." */
  waits: string;
  /** Keys made here may write back (the plan allows it). */
  writeBack: boolean;
  /** The plan's line while keys read only: the page's and the make dialog's. */
  readOnly: { page: string; dialog: string } | null;
  intro: string;
  yours: WorkKeyView[];
  /** The apps the person connected by signing in, live ones only; null while MCP_SIGN_IN_ENABLED is off. */
  apps: WorkKeyView[] | null;
  /** Other people's keys, and their connected apps while sign in is on, for a brand's admins and the organisation's owners; null for everyone else. */
  everyone: { scope: "organisation" | "brand"; keys: WorkKeyView[]; apps: WorkKeyView[] | null; leavers: string; otherBrands: string | null } | null;
  expiryDays: readonly number[];
  defaultExpiryDays: number;
  /** Rules are suggested from recorded chats' summaries (WORK_SESSION_LEARNING_ENABLED), so the make dialog says so beside Record coding sessions. */
  learnsRules: boolean;
  /** Keys may open Sites and be made for Antigravity (SITES_MCP_ENABLED). */
  sites: boolean;
  /** Keys may be made for Base44, and open Products (BASE44_MCP_ENABLED). */
  base44: boolean;
  /** Keys may be made for Lovable, and open Products (LOVABLE_MCP_ENABLED). */
  lovable: boolean;
  /** Keys may be made for VS Code, and the lines set up the YouGrow plugin in each editor (SITES_MORE_EDITORS_ENABLED). */
  moreEditors: boolean;
}

// --- Live data ---------------------------------------------------------------------------------

interface BrandFacts {
  id: string;
  name: string;
  region: Region;
  timeZone: string;
}

/** The brands of the person's organisation as its record lists them now: a brand on its own is its own one. */
async function organisationBrandIds(scope: WorkScope, deps: WorkKeyDeps): Promise<string[]> {
  if (scope.standalone) return [scope.session.id];
  const org = await getOrganisation(scope.organisationId, deps.controlDb);
  return org ? [...org.brandIds] : scope.brands.map((b) => b.id);
}

/** Names, regions and zones for the brands keys were made in: from the scope, else read. */
async function brandFacts(scope: WorkScope, ids: readonly string[], deps: WorkKeyDeps): Promise<Map<string, BrandFacts>> {
  const out = new Map<string, BrandFacts>();
  for (const b of scope.brands) out.set(b.id, { id: b.id, name: b.name, region: b.region, timeZone: b.timeZone });
  for (const id of new Set(ids)) {
    if (out.has(id)) continue;
    const t: Tenant | null = await getTenantById(id, deps.controlDb).catch(() => null);
    out.set(id, { id, name: t?.tenantName ?? "Another brand", region: t?.region ?? scope.session.region, timeZone: t?.timeZone ?? "UTC" });
  }
  return out;
}

/** Whether the brand may make keys that write back: the plan feature, read live. */
export async function brandMayWriteBack(brandId: string, deps: Pick<WorkKeyDeps, "controlDb"> = {}): Promise<boolean> {
  return brandCanUse({ tenantId: brandId }, "work_keys_write", (id) => getTenantById(id, deps.controlDb));
}

/** The person may revoke this key: their own, their brand's as its admin, or the organisation's as an owner. */
function mayRevoke(scope: WorkScope, key: WorkKey, orgBrands: readonly string[]): boolean {
  if (key.userId === scope.userId) return true;
  if (scope.owner && orgBrands.includes(key.brandId)) return true;
  return scope.ctx.role === "admin" && key.brandId === scope.session.id;
}

/** Keys the page still shows: every key but one revoked more than 30 days ago. */
function shown(key: WorkKey, now: Date): boolean {
  return key.revokedAt === null || now.getTime() - Date.parse(key.revokedAt) <= WORK_KEY_LIMITS.revokedShownMs;
}

/** What a key opens, in words: "Work", "Work and Sites", or "Work, Sites and Products". */
function opensLabelOf(opens: readonly WorkKeyPermission[]): string {
  const names = opens.map((p) => WORK_KEY_PERMISSION_LABEL[p]);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
}

async function viewsOf(scope: WorkScope, keys: readonly WorkKey[], orgBrands: readonly string[], deps: WorkKeyDeps): Promise<WorkKeyView[]> {
  if (!keys.length) return [];
  const now = nowOf(deps);
  const brands = await brandFacts(scope, keys.map((k) => k.brandId), deps);
  // Each Claude Code and Antigravity key's sessions, counted in its brand's region; a count that fails reads as none.
  const counts = new Map<string, number>();
  await mapLimit(
    keys.filter((k) => isSessionApp(k.app)),
    5,
    async (k) => counts.set(k.id, await countWorkSessionsOfKey(k.id, brands.get(k.brandId)!.region, deps).catch(() => 0)),
  );
  // Whether each brand's plan lets its keys write back now: a key records sessions only then (decision S15).
  const writeBack = new Map<string, boolean>();
  for (const b of new Set(keys.filter((k) => recordsSessions(k)).map((k) => k.brandId))) writeBack.set(b, await brandMayWriteBack(b, deps).catch(() => false));
  // Who is on each brand's team now, and their names: someone who left shows as Former team member.
  const team = new Map<string, { names: Record<string, string>; onTeam: Set<string> } | null>();
  for (const b of new Set(keys.map((k) => k.brandId))) {
    const facts = brands.get(b)!;
    const ids = keys.filter((k) => k.brandId === b).flatMap((k) => [k.userId, k.revokedBy ?? ""]);
    team.set(b, await teamMembersNow({ tenantId: b, region: facts.region, source: "system" }, ids, { db: deps.controlDb, lookup: deps.lookup }));
  }
  return keys.map((k) => {
    const facts = brands.get(k.brandId)!;
    const people = team.get(k.brandId) ?? null;
    const mine = k.userId === scope.userId;
    const left = people !== null && !people.onTeam.has(k.userId);
    const live = isLiveWorkKey(k, now);
    const state: WorkKeyState = k.revokedAt !== null || k.hash === "" ? "revoked" : !live ? "expired" : left ? "stopped" : isExpiringWorkKey(k, now) ? "expiring" : "live";
    const nameOf = (uid: string) => (uid === scope.userId ? "You" : (people?.names[uid] ?? FORMER_TEAM_MEMBER));
    return {
      id: k.id,
      name: k.name,
      app: k.app,
      appLabel: WORK_KEY_APP_LABEL[k.app],
      access: k.access,
      accessLabel: WORK_KEY_ACCESS_LABEL[k.access],
      hint: k.hint,
      brandId: k.brandId,
      brandName: facts.name,
      userId: k.userId,
      person: mine ? "You" : left ? FORMER_TEAM_MEMBER : nameOf(k.userId),
      mine,
      createdAt: k.createdAt,
      expiresAt: k.expiresAt,
      expiresDay: dayIn(k.expiresAt, facts.timeZone),
      lastUsedAt: k.lastUsedAt,
      lastTool: k.lastTool,
      state,
      stopped: state === "stopped" ? keyStoppedLine(facts.name) : null,
      revokedAt: k.revokedAt,
      revokedBy: k.revokedBy ? nameOf(k.revokedBy) : null,
      revokedWhy: k.revokedWhy,
      revokedWhyLabel: k.revokedWhy ? WORK_KEY_REVOKE_LABEL[k.revokedWhy] : null,
      canRevoke: state !== "revoked" && mayRevoke(scope, k, orgBrands),
      records: recordsSessions(k) && writeBack.get(k.brandId) === true,
      sessions: isSessionApp(k.app) ? (counts.get(k.id) ?? 0) : null,
      transcripts: k.transcripts === true,
      opens: keyPermissions(k),
      opensLabel: opensLabelOf(keyPermissions(k)),
      signIn: k.signIn ? { host: k.signIn.host, path: pagePathOf(k.signIn), back: k.signIn.back } : null,
    };
  });
}

/**
 * Keys and connected apps apart (website builder 9). A connection shows only while it works: once
 * disconnected or past its year it is gone, as the app has to sign in again anyway, and so is one from
 * an app builder YouGrow takes no sign in from any more, which can do nothing.
 */
function splitConnections(keys: readonly WorkKey[], now: Date): { keys: WorkKey[]; apps: WorkKey[] } {
  return { keys: keys.filter((k) => !isSignInConnection(k)), apps: keys.filter((k) => isSignInConnection(k) && isLiveWorkKey(k, now) && !isClosedConnection(k)) };
}

/** The keys page: the person's own keys in this organisation, then everyone else's they may see. */
export async function listWorkKeys(scope: WorkScope, deps: WorkKeyDeps = {}): Promise<WorkKeyResult<WorkKeysPage>> {
  const now = nowOf(deps);
  const orgBrands = await organisationBrandIds(scope, deps);
  const mine = (await listWorkKeysByUser(scope.userId, deps.controlDb)).filter((k) => orgBrands.includes(k.brandId) && shown(k, now));
  const adminHere = scope.ctx.role === "admin";
  const everyoneScope: "organisation" | "brand" | null = scope.owner ? "organisation" : adminHere ? "brand" : null;
  const others = everyoneScope
    ? (await listWorkKeysByBrands(everyoneScope === "organisation" ? orgBrands : [scope.session.id], deps.controlDb)).filter((k) => k.userId !== scope.userId && shown(k, now))
    : [];
  const writeBack = await brandMayWriteBack(scope.session.id, deps);
  // Connected apps show only while apps may sign in; they never show among keys.
  const signIn = isMcpSignInEnabled();
  const own = splitConnections(mine, now);
  const theirs = splitConnections(others, now);
  const [yours, everyone, apps, everyoneApps] = await Promise.all([
    viewsOf(scope, own.keys, orgBrands, deps),
    viewsOf(scope, theirs.keys, orgBrands, deps),
    signIn ? viewsOf(scope, own.apps, orgBrands, deps) : Promise.resolve(null),
    signIn ? viewsOf(scope, theirs.apps, orgBrands, deps) : Promise.resolve(null),
  ]);
  // A brand's admin in a multi brand organisation reads whose the other brands' keys are.
  const otherIds = everyoneScope === "brand" && scope.organisationName ? orgBrands.filter((id) => id !== scope.session.id) : [];
  const facts = otherIds.length ? await brandFacts(scope, otherIds, deps) : null;
  const elsewhere = facts ? otherIds.map((id) => facts.get(id)!.name) : [];
  return ok({
    name: workNameOf(scope),
    brand: { id: scope.session.id, name: scope.session.name },
    sees: keySeesLine({ organisation: scope.view === "organisation", name: workNameOf(scope), brandNames: scope.brands.map((b) => b.name) }),
    waits: keyWaitsLine(scope.session.name),
    writeBack,
    readOnly: writeBack ? null : { page: WORK_KEY_LINES.readOnlyPage, dialog: WORK_KEY_LINES.readOnlyPlan },
    intro: writeBack ? WORK_KEY_LINES.intro : WORK_KEY_LINES.introReadOnly,
    yours,
    apps,
    everyone: everyoneScope
      ? {
          scope: everyoneScope,
          keys: everyone,
          apps: everyoneApps,
          leavers: WORK_KEY_LINES.leavers,
          otherBrands: elsewhere.length && scope.organisationName ? otherBrandsKeysLine(elsewhere, scope.organisationName) : null,
        }
      : null,
    expiryDays: WORK_KEY_EXPIRY_DAYS,
    defaultExpiryDays: DEFAULT_WORK_KEY_EXPIRY,
    learnsRules: isWorkSessionLearningEnabled(),
    sites: isSitesMcpEnabled(),
    base44: isBase44McpEnabled(),
    lovable: isLovableMcpEnabled(),
    moreEditors: isSitesMoreEditorsEnabled(),
  });
}

// --- Make --------------------------------------------------------------------------------------

/** A sign in is fresh when it is this person's and in the last 10 minutes (a minute's clock skew allowed ahead). */
function freshSignIn(signed: { userId: string; at: Date } | null, scope: WorkScope, now: Date): boolean {
  if (!signed || signed.userId !== scope.userId) return false;
  const age = now.getTime() - signed.at.getTime();
  return age <= WORK_KEY_LIMITS.freshSignInMs && age >= -60_000;
}

/**
 * What a new key opens: what was ticked, of what its app may open (permissionsAllowed), else its
 * app's default: Sites alone for Antigravity, Sites and Products for an app builder's AI, Work for the
 * rest. An app builder's key always opens Sites, the only server its tools are on. Refused when it
 * ticks nothing its app may open ("opens_not_for_app"), when it asks for Sites, or is for Antigravity,
 * while SITES_MCP_ENABLED is off ("sites_off"), when it is for an app builder whose AI is off
 * ("base44_off" or "lovable_off"; no other key may ask for Products), or is for VS Code while
 * SITES_MORE_EDITORS_ENABLED is off ("vscode_off").
 */
export function permissionsToMake(
  input: Pick<MakeWorkKeyBody, "app" | "permissions">,
  sitesOn: boolean,
  base44On = false,
  moreEditorsOn = false,
  lovableOn = false,
): { ok: true; permissions: WorkKeyPermission[] } | { ok: false; why: "sites_off" | BuilderOff | "vscode_off" | "opens_not_for_app" } {
  if (!moreEditorsOn && input.app === "vscode") return { ok: false, why: "vscode_off" };
  const allowed = permissionsAllowed(input.app);
  let asked: WorkKeyPermission[] = input.permissions?.length ? WORK_KEY_PERMISSIONS.filter((p) => allowed.includes(p) && input.permissions!.includes(p)) : defaultPermissions(input.app);
  // Ticks none of what its app may open, such as Products on a Cursor key: said plainly, never a key that opens nothing.
  if (!asked.length) return { ok: false, why: "opens_not_for_app" };
  const builder = isBuilderKeyApp(input.app);
  if (builder && !asked.includes("sites")) asked = ["sites", ...asked];
  if (!sitesOn && (input.app === "antigravity" || builder || asked.includes("sites"))) return { ok: false, why: "sites_off" };
  if (!base44On && input.app === "base44") return { ok: false, why: "base44_off" };
  if (!lovableOn && input.app === "lovable") return { ok: false, why: "lovable_off" };
  return { ok: true, permissions: asked };
}

/**
 * Make a key in the brand the person is in, shown once: the answer holds the whole key, and Work
 * keeps only its hash and last 4 characters. Refused without a fresh sign in, and past the live
 * caps (5 a person in an organisation, 50 an organisation, counted from the brands it lists now).
 * Two makes at the same moment can pass a cap by one, as the counts are read before the write.
 */
export async function makeWorkKey(scope: WorkScope, input: MakeWorkKeyBody, deps: WorkKeyDeps = {}): Promise<WorkKeyResult<{ key: string; record: WorkKeyView }>> {
  const now = nowOf(deps);
  const sitesOn = isSitesMcpEnabled();
  const opens = permissionsToMake(input, sitesOn, isBase44McpEnabled(), isSitesMoreEditorsEnabled(), isLovableMcpEnabled());
  if (!opens.ok) return refuse(opens.why);
  const permissions = opens.permissions;
  const signed = await (deps.signedInAt ?? sessionSignedInAt)();
  if (!freshSignIn(signed, scope, now)) return refuse("sign_in_again");
  const opensWork = permissions.includes("work");

  const orgBrands = await organisationBrandIds(scope, deps);
  const writeBack = input.app !== "script" && input.access === "read_write" && (await brandMayWriteBack(scope.session.id, deps));
  const mine = (await listWorkKeysByUser(scope.userId, deps.controlDb)).filter((k) => !isSignInConnection(k) && orgBrands.includes(k.brandId) && isLiveWorkKey(k, now));
  if (mine.length >= WORK_KEY_LIMITS.livePerPerson) return refuse("keys_full_person");
  const all = (await listWorkKeysByBrands(orgBrands, deps.controlDb)).filter((k) => !isSignInConnection(k) && isLiveWorkKey(k, now));
  if (all.length >= WORK_KEY_LIMITS.livePerOrganisation) return refuse("keys_full_organisation");

  const made = (deps.makeKey ?? newWorkKey)();
  const record: WorkKey = {
    id: made.keyId,
    userId: scope.userId,
    brandId: scope.session.id,
    name: input.name,
    app: input.app,
    access: writeBack ? "read_write" : "read",
    hash: workKeyHash(made.keyId, made.secret),
    hint: workKeyHint(made.secret),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + input.expiresInDays * 24 * 60 * 60_000).toISOString(),
    lastUsedAt: null,
    lastTool: null,
    today: null,
    revokedAt: null,
    revokedBy: null,
    revokedWhy: null,
    revokedMark: null,
    // Only a Claude Code or Antigravity key that opens Work and writes back records sessions (decision S15);
    // a transcript needs a session, and comes from Claude Code only.
    sessions: isSessionApp(input.app) && opensWork && writeBack && input.sessions,
    transcripts: input.app === "claude_code" && opensWork && writeBack && input.sessions && input.transcripts,
    // Kept only while Sites is on, so a copy with it off stores keys exactly as before.
    ...(sitesOn ? { permissions } : {}),
  };
  await createWorkKey(record, deps.controlDb);
  console.info(JSON.stringify({ severity: "INFO", message: "[work_keys] made", event: "work_key_made", keyId: record.id, organisationId: scope.organisationId, app: record.app, access: record.access, sessions: record.sessions, permissions: keyPermissions(record) }));
  const [view] = await viewsOf(scope, [record], orgBrands, deps);
  return ok({ key: made.token, record: view! }, 201);
}

// --- Revoke ------------------------------------------------------------------------------------

/**
 * Revoke a key the person may revoke: its hash is cleared first, then it is marked revoked, and
 * this instance forgets it at once (others within a minute). A key they can't see is not found, so
 * nobody learns another person's key exists. A key revoked before is answered as it is. For an app
 * that signed in (website builder 9) this is Disconnect, and its tokens are deleted too, so its
 * refresh token can't give it a new one.
 */
export async function revokeWorkKey(scope: WorkScope, keyId: string, why: WorkKeyRevokeWhy, deps: WorkKeyDeps = {}): Promise<WorkKeyResult<WorkKeyView>> {
  if (!WORK_KEY_ID.test(keyId)) return refuse("key_missing");
  const key = await getWorkKey(keyId, deps.controlDb);
  const orgBrands = await organisationBrandIds(scope, deps);
  if (!key || !mayRevoke(scope, key, orgBrands)) return refuse("key_missing");
  const done = key.revokedAt !== null ? key : await revokeStoredWorkKey(key.id, { by: scope.userId, why, at: nowOf(deps).toISOString() }, deps.controlDb);
  forgetWorkKey(key.id);
  if (!done) return refuse("key_missing");
  const connection = isSignInConnection(key);
  // Again on a repeat, in case a first Disconnect stopped before its tokens went.
  if (connection) {
    await deleteOAuthTokensOfGrant(key.id, deps.controlDb);
    forgetSignInTokens(key.id);
  }
  if (done !== key) console.info(JSON.stringify({ severity: "INFO", message: "[work_keys] revoked", event: "work_key_revoked", keyId: key.id, organisationId: scope.organisationId, why, ...(connection ? { connection: true } : {}) }));
  const [view] = await viewsOf(scope, [done], orgBrands, deps);
  return ok(view!);
}

// --- Day caps ----------------------------------------------------------------------------------

/**
 * Take one of a key's day allowance (plan section 5) on its brand's day, before the write it
 * counts. "full" when the day's cap is reached.
 */
export async function reserveKeyDay(key: Pick<WorkKey, "id">, counter: WorkKeyDayCounter, timeZone: string, deps: Pick<WorkKeyDeps, "controlDb" | "now"> = {}): Promise<WorkKeyReservation> {
  return reserveWorkKeyDay(key.id, counter, WORK_KEY_LIMITS.day[counter], dayIn(nowOf(deps), timeZone), deps.controlDb);
}

/** The rest of an app page's address after its host, as the browser sends it; null for an app that named itself. */
function pagePathOf(signIn: { client: string; host: string | null }): string | null {
  if (!signIn.host) return null;
  try {
    return clientPagePath(signIn.client);
  } catch {
    return null;
  }
}
