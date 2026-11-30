import { getTenantById, refreshTenantGitAppAccount, setTenantGitConnection } from "@/lib/tenant";
import type { GitSeenRepos } from "@/lib/types/tenant";
import { signState, verifyState } from "./crypto";
import { isConnectorRevokeEnabled } from "./flags";
import { revokeReplacedGitConnection } from "./revoke";
import { repoSetDigest, seenFromListing, type Listing } from "./seenRepos";
import {
  getInstallationAccount,
  installRepoCounts,
  listInstallationRepos,
  listUserInstallationRepoIds,
  listUserInstallations,
  userTokenFromCode,
  type GitHubAccountType,
  type GitHubAppConfig,
  type InstallAccount,
  type UserInstallation,
} from "./githubApp";

/**
 * The signed steps of linking the read-only GitHub App (GITHUB_APP_LINK_ENABLED, ADR-0030).
 * Every token is bound to the brand and a nonce, and lasts ten minutes:
 *  - link and install: the OAuth `state` of a hop to GitHub's authorize page or its install
 *    page. The nonce matches the git_oauth_state cookie the hop set, as every hop does
 *    (ADR-0006). A link state may carry an install GitHub already named (`i`), listed first.
 *  - refresh: the hop through the authorize page after someone changed an install's repositories on
 *    GitHub, for an admin of a brand that holds it (`i` names the install). It never finishes a
 *    connection and writes nothing: an admin who sees the whole install gets a card to confirm
 *    (refreshCardToken), and only that card's POST replaces the brand's list.
 *  - choose: the installs this person may link, held in the git_link_choice cookie for
 *    "Which GitHub account?". It is never accepted as OAuth state, and an OAuth state is
 *    never accepted as a choice.
 */
export const LINK_MAX_AGE_MS = 10 * 60 * 1000;

export type ConnectStep = "link" | "install";
export type HopStep = ConnectStep | "refresh";

export function connectState(tenantId: string, step: HopStep, nonce: string, hint?: number | null): string {
  return signState({
    t: tenantId,
    p: "github",
    n: nonce,
    ts: Date.now(),
    m: step,
    ...(typeof hint === "number" && Number.isInteger(hint) && hint > 0 ? { i: hint } : {}),
  });
}

/** Whether a verified state's step may finish a connection: none (a start from before linking),
 *  link or install. A choose token, or anything else, never. */
export function isConnectStep(m: unknown): m is ConnectStep | undefined {
  return m === undefined || m === "link" || m === "install";
}

export interface InstallChoice {
  installationId: number;
  accountLogin: string | null;
  accountType: GitHubAccountType | null;
  repositorySelection: string | null;
  /** Which repositories the install covered when the person passed the whole-install check (repoSetDigest). */
  repoDigest?: string;
}

/** A cookie holds about 4 KB, so the card lists at most this many installs. */
export const MAX_CHOICES = 20;

/** GitHub lists at most this many of a person's installs (one page), so no count goes higher. */
export const MAX_INSTALLS = 100;

/**
 * The installs this person may link, signed so a pick can't name any other. `partial` is how many
 * read-only installs were left out because the person sees only some of their repositories, so
 * the card can say why an account they expected isn't listed (decision 7).
 */
export function chooseToken(tenantId: string, nonce: string, installs: InstallChoice[], partial = 0): string {
  return signState({
    t: tenantId,
    p: "github",
    n: nonce,
    ts: Date.now(),
    m: "choose",
    c: installs.slice(0, MAX_CHOICES).map((i) => ({
      i: i.installationId,
      l: i.accountLogin,
      y: i.accountType,
      s: i.repositorySelection,
      ...(isDigest(i.repoDigest) ? { d: i.repoDigest } : {}),
    })),
    ...(Number.isInteger(partial) && partial > 0 ? { x: Math.min(partial, MAX_INSTALLS) } : {}),
  });
}

/**
 * The choices in a choose token, with its nonce and how many installs were left out as partial.
 * null when it is forged or tampered with, older than ten minutes, another brand's, not a choose
 * token, or (when `nonce` is given) for another card than the one the person was shown.
 */
export function readChooseToken(
  token: string,
  tenantId: string,
  opts: { nonce?: string; now?: number } = {},
): { nonce: string; choices: InstallChoice[]; partial: number } | null {
  const s = token ? verifyState(token) : null;
  if (!s || s.m !== "choose" || s.t !== tenantId || s.p !== "github") return null;
  if (typeof s.ts !== "number" || (opts.now ?? Date.now()) - s.ts > LINK_MAX_AGE_MS) return null;
  if (typeof s.n !== "string" || !s.n) return null;
  if (opts.nonce !== undefined && opts.nonce !== s.n) return null;
  if (!Array.isArray(s.c)) return null;
  const choices: InstallChoice[] = [];
  for (const raw of s.c as Array<Record<string, unknown> | null>) {
    const id = raw?.i;
    if (!raw || typeof id !== "number" || !Number.isInteger(id) || id <= 0) continue;
    choices.push({
      installationId: id,
      accountLogin: typeof raw.l === "string" ? raw.l : null,
      accountType: raw.y === "User" || raw.y === "Organization" ? raw.y : null,
      repositorySelection: typeof raw.s === "string" ? raw.s : null,
      ...(isDigest(raw.d) ? { repoDigest: raw.d } : {}),
    });
  }
  const partial = typeof s.x === "number" && Number.isInteger(s.x) && s.x > 0 ? Math.min(s.x, MAX_INSTALLS) : 0;
  return { nonce: s.n, choices, partial };
}

const isDigest = (d: unknown): d is string => typeof d === "string" && /^[A-Za-z0-9_-]{22}$/.test(d);

/**
 * Save an install as the brand's GitHub connection: its id, never a token. As the callback did
 * before linking, with CONNECTOR_REVOKE_ENABLED on it reads the connection it replaces first and,
 * after the save, revokes an older classic token (best effort, never throws). An install is
 * never uninstalled, so another brand on the same install is untouched. A link with
 * GITHUB_APP_LINK_ENABLED on also stores the repositories the brand may read (seenForLink).
 */
export async function saveAppConnection(
  tenantId: string,
  connectedBy: string | undefined,
  inst: { installationId: number; accountLogin: string | null; accountType: GitHubAccountType | null },
  seenRepos?: GitSeenRepos,
): Promise<void> {
  const revoke = isConnectorRevokeEnabled();
  const prior = revoke ? (await getTenantById(tenantId))?.gitConnections?.github : undefined;
  await setTenantGitConnection(tenantId, "github", {
    provider: "github",
    kind: "app",
    installationId: inst.installationId,
    accountLogin: inst.accountLogin ?? undefined,
    ...(inst.accountType ? { accountType: inst.accountType } : {}),
    ...(seenRepos ? { seenRepos } : {}),
    scope: "contents:read",
    connectedBy,
    connectedAt: new Date().toISOString(),
  });
  if (revoke) await revokeReplacedGitConnection(tenantId, prior, { accessToken: null, refreshToken: null });
}

const toChoice = (i: UserInstallation, repoDigest?: string | null): InstallChoice => ({
  installationId: i.installationId,
  accountLogin: i.accountLogin,
  accountType: i.accountType,
  repositorySelection: i.repositorySelection,
  ...(isDigest(repoDigest) ? { repoDigest } : {}),
});

type Fetch = typeof fetch;

/** What the whole-install check found: GitHub not answering is "unknown", never "partial". */
export type WholeCheck = "whole" | "partial" | "unknown";

/** Our own GitHub error codes ("github_app_token_failed:401") say what failed and hold no secret. */
const failureOf = (e: unknown): string =>
  e instanceof Error && /^github_[a-z_]+:\d{3}$/.test(e.message) ? e.message : e instanceof Error ? e.name : "error";

/**
 * canSeeWholeInstall, with a failure kept apart from a short count. A GitHub outage, a rate limit,
 * a token the app can't mint or a wrong private key is "unknown", logged for whoever runs the copy,
 * so a person is never told they see only part of an install they own.
 */
export async function checkWholeInstall(
  userToken: string,
  installationId: number,
  app: GitHubAppConfig,
  fetchImpl: Fetch = fetch,
): Promise<WholeCheck> {
  return (await checkInstall(userToken, installationId, app, fetchImpl)).seen;
}

type InstallCheck = { seen: "whole"; listing: Listing; digest: string } | { seen: "partial" | "unknown" };

/**
 * checkWholeInstall, by set as well as by count (ADR-0030, addendum of 2026-11-30). The counts come first,
 * so an install the person sees only part of costs two calls. Then the install's repositories are listed
 * (names only) and so are the ones the person's own token reaches in it: whole only when every repository
 * on the install's list is on theirs, listed in that order so one added in between is never let in. Past
 * 500, where neither list is complete, the counts decide. A pass returns that listing and its digest.
 */
async function checkInstall(userToken: string, installationId: number, app: GitHubAppConfig, fetchImpl: Fetch): Promise<InstallCheck> {
  try {
    const { mine, all } = await installRepoCounts(userToken, installationId, app, fetchImpl);
    if (mine < all) return { seen: "partial" };
    const listing = await listInstallationRepos(installationId, app, fetchImpl, { metadataOnly: true });
    const theirs = await listUserInstallationRepoIds(userToken, installationId, fetchImpl);
    if (!listing.truncated && !theirs.truncated && listing.repos.some((r) => !theirs.ids.has(r.id))) return { seen: "partial" };
    return { seen: "whole", listing, digest: repoSetDigest(listing) };
  } catch (e) {
    console.warn(`[github-link] whole-install check failed for installation ${installationId}: ${failureOf(e)}`);
    return { seen: "unknown" };
  }
}

/** How many installs are checked at once, so a person with many installs doesn't burst GitHub's limits. */
const CHECK_BATCH = 5;

/**
 * After the person authorised: the installs they may link (read-only, not suspended, and every
 * repository visible to them, decision 7), with the one GitHub named first, and how many were left
 * out because they see only part of them. Every install GitHub lists is checked, a few at a time,
 * until the card is full. When none can be linked and a check failed, the answer is `exception`, so
 * a GitHub outage reads as one. The user token is used here and dropped.
 */
export async function linkableInstalls(
  input: { code: string; redirectUri: string },
  app: GitHubAppConfig,
  hint: number | null,
  fetchImpl: Fetch = fetch,
): Promise<{ ok: true; whole: InstallChoice[]; partial: number } | { ok: false; reason: string }> {
  const tok = await userTokenFromCode(input, app, fetchImpl);
  if (!tok.ok) return tok;
  const list = await listUserInstallations(tok.token, fetchImpl);
  if (!list.ok) return list;
  const candidates = list.installations
    .filter((i) => i.readOnly && !i.suspended)
    .sort((a, b) => Number(b.installationId === hint) - Number(a.installationId === hint));
  const whole: InstallChoice[] = [];
  let partial = 0;
  let unknown = 0;
  for (let k = 0; k < candidates.length && whole.length < MAX_CHOICES; k += CHECK_BATCH) {
    const batch = candidates.slice(k, k + CHECK_BATCH);
    const seen = await Promise.all(batch.map((i) => checkInstall(tok.token, i.installationId, app, fetchImpl)));
    batch.forEach((i, n) => {
      const r = seen[n]!;
      if (r.seen === "whole") whole.push(toChoice(i, r.digest));
      else if (r.seen === "partial") partial += 1;
      else unknown += 1;
    });
  }
  if (!whole.length && unknown) return { ok: false, reason: "exception" };
  return { ok: true, whole: whole.slice(0, MAX_CHOICES), partial };
}

/**
 * An install GitHub returned with our signed state, checked as linking checks one: it is the
 * person's, it only reads, and they see every repository it covers. A check GitHub didn't
 * answer is `exception`, not `installation_partial`.
 */
export async function verifyLinkableInstall(
  input: { code: string; redirectUri: string; installationId: number },
  app: GitHubAppConfig,
  fetchImpl: Fetch = fetch,
): Promise<{ ok: true; install: InstallChoice; listing: Listing } | { ok: false; reason: string }> {
  const tok = await userTokenFromCode(input, app, fetchImpl);
  if (!tok.ok) return tok;
  const list = await listUserInstallations(tok.token, fetchImpl);
  if (!list.ok) return list;
  const inst = list.installations.find((i) => i.installationId === input.installationId);
  if (!inst) return { ok: false, reason: "installation_not_yours" };
  if (!inst.readOnly) return { ok: false, reason: "app_not_read_only" };
  const r = await checkInstall(tok.token, inst.installationId, app, fetchImpl);
  if (r.seen !== "whole") return { ok: false, reason: r.seen === "unknown" ? "exception" : "installation_partial" };
  return { ok: true, install: toChoice(inst, r.digest), listing: r.listing };
}

/**
 * The install's repositories now, only while they are exactly the set a card's check passed (its digest):
 * one removed and another added keeps the count but not the set, so the card is expired and the person
 * starts again (`choice_expired`). A card without a digest is expired too. GitHub not answering is
 * `exception`. A card sent again later can only ever store the set its own check passed.
 */
export async function listingMatching(
  installationId: number,
  digest: string | undefined,
  app: GitHubAppConfig,
  fetchImpl: Fetch = fetch,
): Promise<{ ok: true; listing: Listing } | { ok: false; reason: "choice_expired" | "exception" }> {
  if (!isDigest(digest)) return { ok: false, reason: "choice_expired" };
  let listing: Listing;
  try {
    listing = await listInstallationRepos(installationId, app, fetchImpl, { metadataOnly: true });
  } catch (e) {
    console.warn(`[github-link] listing installation ${installationId} failed: ${failureOf(e)}`);
    return { ok: false, reason: "exception" };
  }
  return repoSetDigest(listing) === digest ? { ok: true, listing } : { ok: false, reason: "choice_expired" };
}

/** The repositories a link from "Which GitHub account?" stores for the install picked: the set its check passed. */
export async function seenForLink(
  install: InstallChoice,
  app: GitHubAppConfig,
  takenBy: string | undefined,
  fetchImpl: Fetch = fetch,
): Promise<{ ok: true; seen: GitSeenRepos } | { ok: false; reason: "choice_expired" | "exception" }> {
  const r = await listingMatching(install.installationId, install.repoDigest, app, fetchImpl);
  return r.ok ? { ok: true, seen: seenFromListing(r.listing, takenBy) } : r;
}

/**
 * "Add repositories to this brand?" (ADR-0030, addendum of 2026-11-30): the card an admin sees after
 * changing an install's repositories on GitHub, when they passed the whole-install check and the install
 * has repositories the brand's list doesn't. A signed token in the git_refresh_card cookie, bound to the
 * brand, the person who passed the check, a nonce, ten minutes, the install and the digest of the set the
 * check passed. Nothing is written until that person presses Add, by a same-origin POST. It is never OAuth
 * state and never a choose token.
 */
export function refreshCardToken(tenantId: string, userId: string, nonce: string, installationId: number, digest: string): string {
  return signState({ t: tenantId, p: "github", n: nonce, ts: Date.now(), m: "refresh_card", u: userId, i: installationId, d: digest });
}

/** A refresh card's install, digest and nonce, or null when it is forged, old, another brand's or person's,
 *  not a refresh card, or (with `nonce`) for another card than the one shown. */
export function readRefreshCard(
  token: string,
  tenantId: string,
  userId: string | undefined,
  opts: { nonce?: string; now?: number } = {},
): { nonce: string; installationId: number; digest: string } | null {
  const s = token ? verifyState(token) : null;
  if (!s || s.m !== "refresh_card" || s.t !== tenantId || s.p !== "github") return null;
  if (!userId || s.u !== userId) return null;
  if (typeof s.ts !== "number" || (opts.now ?? Date.now()) - s.ts > LINK_MAX_AGE_MS) return null;
  if (typeof s.n !== "string" || !s.n || (opts.nonce !== undefined && opts.nonce !== s.n)) return null;
  const id = s.i;
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0 || !isDigest(s.d)) return null;
  return { nonce: s.n, installationId: id, digest: s.d };
}

/** What the check after a change on GitHub found. `held`: the person doesn't see all of the install, or isn't on it. */
export type RefreshCheck =
  | { ok: true; listing: Listing; digest: string }
  | { ok: false; reason: "held" | "exception" | "token_exchange_failed" | "installations_lookup_failed" | "app_not_read_only" };

/**
 * Back through the authorize page (a `refresh` state) after someone changed an install's repositories on
 * GitHub: whether the person behind the code sees every repository on it, with the listing that check
 * passed. Writes nothing. The user token is used here and dropped.
 */
export async function checkRefresh(
  input: { code: string; redirectUri: string; installationId: number },
  app: GitHubAppConfig,
  fetchImpl: Fetch = fetch,
): Promise<RefreshCheck> {
  const v = await verifyLinkableInstall(input, app, fetchImpl);
  if (v.ok) return { ok: true, listing: v.listing, digest: v.install.repoDigest ?? repoSetDigest(v.listing) };
  if (v.reason === "installation_partial" || v.reason === "installation_not_yours") return { ok: false, reason: "held" };
  if (v.reason === "token_exchange_failed" || v.reason === "installations_lookup_failed" || v.reason === "app_not_read_only") {
    return { ok: false, reason: v.reason };
  }
  return { ok: false, reason: "exception" };
}

/** The install's repositories that aren't on the brand's list (all of them for a connection with no list). */
export function addedSince(listing: Listing, seen: GitSeenRepos | undefined) {
  const ids = new Set((seen?.repos ?? []).map((r) => r.id));
  return listing.repos.filter((r) => !ids.has(r.id));
}

/** How long the Connections list waits on GitHub for an install's account, the one time it asks. */
export const QUICK_LOOKUP_MS = 2_000;

/**
 * The account an app connection's install is on, as GitHub names it now, kept on the connection
 * when it changed: an organisation renamed on GitHub, or a connection saved before its kind was
 * stored. Later loads then build the manage link from the stored account without asking GitHub.
 * The save is best effort and only while the brand still holds that install. null when GitHub
 * doesn't answer in time; never throws.
 */
export async function freshInstallAccount(
  tenantId: string,
  conn: { installationId?: number; accountLogin?: string; accountType?: GitHubAccountType },
  app: GitHubAppConfig,
  opts: { timeoutMs?: number; fetchImpl?: Fetch } = {},
): Promise<InstallAccount | null> {
  const id = conn.installationId;
  if (!id) return null;
  const account = await getInstallationAccount(id, app, opts.fetchImpl ?? fetch, opts.timeoutMs).catch(() => null);
  if (!account) return null;
  const changed =
    (account.accountLogin !== null && account.accountLogin !== conn.accountLogin) ||
    (account.accountType !== null && account.accountType !== conn.accountType);
  if (changed) {
    await refreshTenantGitAppAccount(tenantId, id, account).catch((e: unknown) => {
      console.warn(`[github-link] account refresh failed for ${tenantId}: ${failureOf(e)}`);
    });
  }
  return account;
}
