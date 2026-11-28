import { getTenantById, refreshTenantGitAppAccount, setTenantGitConnection } from "@/lib/tenant";
import { signState, verifyState } from "./crypto";
import { isConnectorRevokeEnabled } from "./flags";
import { revokeReplacedGitConnection } from "./revoke";
import {
  canSeeWholeInstall,
  getInstallationAccount,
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
 *  - choose: the installs this person may link, held in the git_link_choice cookie for
 *    "Which GitHub account?". It is never accepted as OAuth state, and an OAuth state is
 *    never accepted as a choice.
 */
export const LINK_MAX_AGE_MS = 10 * 60 * 1000;

export type ConnectStep = "link" | "install";

export function connectState(tenantId: string, step: ConnectStep, nonce: string, hint?: number | null): string {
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
    c: installs.slice(0, MAX_CHOICES).map((i) => ({ i: i.installationId, l: i.accountLogin, y: i.accountType, s: i.repositorySelection })),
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
    });
  }
  const partial = typeof s.x === "number" && Number.isInteger(s.x) && s.x > 0 ? Math.min(s.x, MAX_INSTALLS) : 0;
  return { nonce: s.n, choices, partial };
}

/**
 * Save an install as the brand's GitHub connection: its id, never a token. As the callback did
 * before linking, with CONNECTOR_REVOKE_ENABLED on it reads the connection it replaces first and,
 * after the save, revokes an older classic token (best effort, never throws). An install is
 * never uninstalled, so another brand on the same install is untouched.
 */
export async function saveAppConnection(
  tenantId: string,
  connectedBy: string | undefined,
  inst: { installationId: number; accountLogin: string | null; accountType: GitHubAccountType | null },
): Promise<void> {
  const revoke = isConnectorRevokeEnabled();
  const prior = revoke ? (await getTenantById(tenantId))?.gitConnections?.github : undefined;
  await setTenantGitConnection(tenantId, "github", {
    provider: "github",
    kind: "app",
    installationId: inst.installationId,
    accountLogin: inst.accountLogin ?? undefined,
    ...(inst.accountType ? { accountType: inst.accountType } : {}),
    scope: "contents:read",
    connectedBy,
    connectedAt: new Date().toISOString(),
  });
  if (revoke) await revokeReplacedGitConnection(tenantId, prior, { accessToken: null, refreshToken: null });
}

const toChoice = (i: UserInstallation): InstallChoice => ({
  installationId: i.installationId,
  accountLogin: i.accountLogin,
  accountType: i.accountType,
  repositorySelection: i.repositorySelection,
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
  try {
    return (await canSeeWholeInstall(userToken, installationId, app, fetchImpl)) ? "whole" : "partial";
  } catch (e) {
    console.warn(`[github-link] whole-install check failed for installation ${installationId}: ${failureOf(e)}`);
    return "unknown";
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
    const seen = await Promise.all(batch.map((i) => checkWholeInstall(tok.token, i.installationId, app, fetchImpl)));
    batch.forEach((i, n) => {
      if (seen[n] === "whole") whole.push(toChoice(i));
      else if (seen[n] === "partial") partial += 1;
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
): Promise<{ ok: true; install: InstallChoice } | { ok: false; reason: string }> {
  const tok = await userTokenFromCode(input, app, fetchImpl);
  if (!tok.ok) return tok;
  const list = await listUserInstallations(tok.token, fetchImpl);
  if (!list.ok) return list;
  const inst = list.installations.find((i) => i.installationId === input.installationId);
  if (!inst) return { ok: false, reason: "installation_not_yours" };
  if (!inst.readOnly) return { ok: false, reason: "app_not_read_only" };
  const seen = await checkWholeInstall(tok.token, inst.installationId, app, fetchImpl);
  if (seen === "unknown") return { ok: false, reason: "exception" };
  if (seen === "partial") return { ok: false, reason: "installation_partial" };
  return { ok: true, install: toChoice(inst) };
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
