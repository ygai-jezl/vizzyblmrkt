import { getTenantById, setTenantGitConnection } from "@/lib/tenant";
import { signState, verifyState } from "./crypto";
import { isConnectorRevokeEnabled } from "./flags";
import { revokeReplacedGitConnection } from "./revoke";
import type { GitHubAccountType } from "./githubApp";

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
    ...(Number.isInteger(partial) && partial > 0 ? { x: Math.min(partial, MAX_CHOICES) } : {}),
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
  const partial = typeof s.x === "number" && Number.isInteger(s.x) && s.x > 0 ? Math.min(s.x, MAX_CHOICES) : 0;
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
