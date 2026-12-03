import { createSign } from "node:crypto";

/**
 * READ-ONLY GitHub access through a GitHub App.
 *
 * Classic OAuth's `repo` scope grants read AND write to every private repo the
 * user can reach, and GitHub has no read-only equivalent for it. We promise
 * customers we never change their code, so GitHub access goes through a GitHub
 * App registered with only `Contents: read` and `Metadata: read`:
 *
 *  - the customer installs the app on the repos they choose (and can revoke it
 *    in GitHub at any time);
 *  - we store only the installation id — not a secret, no long-lived token;
 *  - each clone mints a ONE-HOUR installation token, down-scoped again to
 *    contents:read, signed with the app's private key (Secret Manager).
 *
 * Connecting proves the installation is the signed-in user's: GitHub's
 * "request user authorization during installation" returns a code, we exchange
 * it for a user token and confirm the installation is in /user/installations —
 * so nobody can attach an installation id they don't have access to. The user
 * token is used once and discarded.
 *
 * With GITHUB_APP_LINK_ENABLED on, connecting starts at GitHub's authorize page
 * instead (authorizeUrl), so an app ALREADY installed on the person's account or
 * organisation can be linked: GitHub's install page only offers "Configure" for
 * those, which never returns a code. The person's token lists the installs they
 * can use (listUserInstallations), and only an install whose every repository
 * they can see is offered (canSeeWholeInstall). See ADR-0030.
 *
 * Which token reads what:
 *  - mintInstallationToken: contents and metadata (read) for the knowledge
 *    reads, or metadata alone for listing and counting a whole install.
 *  - mintDeliveryToken: Work's delivery line (ADR-0038). Pull requests, checks,
 *    commit statuses and metadata (read), narrowed to ONE repository, and never
 *    contents. A commit compare uses the same token: GitHub answers it for a
 *    public repository, and refuses it for a private one, where the line stops
 *    at Merged (githubDelivery.ts).
 */

export interface GitHubAppConfig {
  appId: string;
  slug: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
}

const API = "https://api.github.com";
const API_HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "YouGrow-Connect",
};

export function githubAppConfig(env: Record<string, string | undefined> = process.env): GitHubAppConfig | null {
  const appId = env.GITHUB_APP_ID?.trim();
  const slug = env.GITHUB_APP_SLUG?.trim();
  const clientId = env.GITHUB_APP_CLIENT_ID?.trim();
  const clientSecret = env.GITHUB_APP_CLIENT_SECRET?.trim();
  const privateKey = env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (!appId || !slug || !clientId || !clientSecret || !privateKey) return null;
  if (!/^\d+$/.test(appId) || !/^[a-z0-9-]{1,100}$/.test(slug)) return null;
  return { appId, slug, clientId, clientSecret, privateKey };
}

export function isGitHubAppConfigured(): boolean {
  return githubAppConfig() !== null;
}

/** Where the customer installs the app (choosing which repos). `state` round-trips to our callback. */
export function installUrl(cfg: Pick<GitHubAppConfig, "slug">, state: string): string {
  const u = new URL(`https://github.com/apps/${cfg.slug}/installations/new`);
  u.searchParams.set("state", state);
  return u.toString();
}

/**
 * GitHub's "Authorize YouGrow" page. It only proves who is connecting (the app's permissions
 * stay read-only) and returns a code that lists the installs this person can use. GitHub skips
 * the prompt for someone who already authorised. `state` round-trips to our callback.
 */
export function authorizeUrl(cfg: Pick<GitHubAppConfig, "clientId">, redirectUri: string, state: string): string {
  const u = new URL("https://github.com/login/oauth/authorize");
  u.searchParams.set("client_id", cfg.clientId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", state);
  return u.toString();
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** The app's own short-lived JWT (RS256, ≤10 min) for calling GitHub as the app. */
export function appJwt(cfg: Pick<GitHubAppConfig, "appId" | "privateKey">, nowSec = Math.floor(Date.now() / 1000)): string {
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  // iat backdated 60 s for clock drift, per GitHub's guidance; exp well under the 10-minute max.
  const body = b64url(JSON.stringify({ iat: nowSec - 60, exp: nowSec + 540, iss: cfg.appId }));
  const sig = createSign("RSA-SHA256").update(`${head}.${body}`).sign(cfg.privateKey);
  return `${head}.${body}.${b64url(sig)}`;
}

type Fetch = typeof fetch;

/**
 * A one-hour token for ONE installation, down-scoped to reading contents. `metadataOnly` narrows it to
 * names and counts, for the whole-install check and the listing (ADR-0030, addendum of 2026-11-30):
 * those see every repository on the install, so they never get a token that can read code.
 */
export async function mintInstallationToken(
  installationId: number,
  cfg: Pick<GitHubAppConfig, "appId" | "privateKey">,
  fetchImpl: Fetch = fetch,
  opts: { metadataOnly?: boolean } = {},
): Promise<{ token: string; expiresAt: string }> {
  const permissions = opts.metadataOnly ? { metadata: "read" } : { contents: "read", metadata: "read" };
  const res = await fetchImpl(`${API}/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    headers: { ...API_HEADERS, Authorization: `Bearer ${appJwt(cfg)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ permissions }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => ({}))) as { token?: string; expires_at?: string };
  if (!res.ok || !data.token) throw new Error(`github_app_token_failed:${res.status}`);
  return { token: data.token, expiresAt: data.expires_at ?? "" };
}

const WRITE_LEVELS = new Set(["write", "admin"]);

export type GitHubAccountType = "User" | "Organization";

const accountTypeOf = (t: unknown): GitHubAccountType | null => (t === "User" || t === "Organization" ? t : null);

/** One install of this app that the signed-in GitHub user can reach. */
export interface UserInstallation {
  installationId: number;
  accountLogin: string | null;
  accountType: GitHubAccountType | null;
  repositorySelection: string | null;
  /** false when the install grants anything beyond reading: we refuse those. */
  readOnly: boolean;
  /** true when the account suspended the install on GitHub: it can't be read, so it isn't offered. */
  suspended: boolean;
}

/**
 * Exchange the one-time code from GitHub for a user token. The token only proves who is
 * connecting: callers use it for a few reads and drop it. It is never stored or logged.
 */
export async function userTokenFromCode(
  input: { code: string; redirectUri: string },
  cfg: Pick<GitHubAppConfig, "clientId" | "clientSecret">,
  fetchImpl: Fetch = fetch,
): Promise<{ ok: true; token: string } | { ok: false; reason: "token_exchange_failed" }> {
  const tokRes = await fetchImpl("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const tok = (await tokRes.json().catch(() => ({}))) as { access_token?: string };
  if (!tokRes.ok || !tok.access_token) return { ok: false, reason: "token_exchange_failed" };
  return { ok: true, token: tok.access_token };
}

/** The installs of this app the user behind `userToken` can reach (GitHub's first 100). */
export async function listUserInstallations(
  userToken: string,
  fetchImpl: Fetch = fetch,
): Promise<{ ok: true; installations: UserInstallation[] } | { ok: false; reason: "installations_lookup_failed" }> {
  const res = await fetchImpl(`${API}/user/installations?per_page=100`, {
    headers: { ...API_HEADERS, Authorization: `Bearer ${userToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => ({}))) as {
    installations?: Array<{
      id?: unknown;
      account?: { login?: unknown; type?: unknown } | null;
      permissions?: Record<string, string>;
      repository_selection?: unknown;
      suspended_at?: unknown;
    }>;
  };
  if (!res.ok) return { ok: false, reason: "installations_lookup_failed" };
  const installations: UserInstallation[] = [];
  for (const i of data.installations ?? []) {
    if (typeof i.id !== "number" || !Number.isInteger(i.id) || i.id <= 0) continue;
    installations.push({
      installationId: i.id,
      accountLogin: typeof i.account?.login === "string" ? i.account.login : null,
      accountType: accountTypeOf(i.account?.type),
      repositorySelection: typeof i.repository_selection === "string" ? i.repository_selection : null,
      readOnly: !Object.values(i.permissions ?? {}).some((level) => WRITE_LEVELS.has(level)),
      suspended: i.suspended_at != null,
    });
  }
  return { ok: true, installations };
}

/**
 * Confirm `installationId` belongs to the user who just authorised, and that it
 * grants nothing beyond reading. Returns the account it's installed on.
 */
export async function verifyUserInstallation(
  input: { code: string; installationId: number; redirectUri: string },
  cfg: Pick<GitHubAppConfig, "clientId" | "clientSecret">,
  fetchImpl: Fetch = fetch,
): Promise<{ ok: true; accountLogin: string | null; repositorySelection: string | null } | { ok: false; reason: string }> {
  const tok = await userTokenFromCode(input, cfg, fetchImpl);
  if (!tok.ok) return tok;
  const list = await listUserInstallations(tok.token, fetchImpl);
  if (!list.ok) return list;
  const inst = list.installations.find((i) => i.installationId === input.installationId);
  if (!inst) return { ok: false, reason: "installation_not_yours" };
  if (!inst.readOnly) return { ok: false, reason: "app_not_read_only" };
  return { ok: true, accountLogin: inst.accountLogin, repositorySelection: inst.repositorySelection };
}

/** `total_count` from a GitHub list of repositories, asked for one row only. */
async function repoCount(url: string, token: string, fetchImpl: Fetch): Promise<number> {
  const res = await fetchImpl(url, {
    headers: { ...API_HEADERS, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => ({}))) as { total_count?: unknown };
  if (!res.ok || typeof data.total_count !== "number") throw new Error(`github_repo_count_failed:${res.status}`);
  return data.total_count;
}

/**
 * Whether the person can see every repository the install covers: the count their own token
 * sees in it against the count the install itself reads. A member of an organisation with
 * access to 2 of its 9 repositories sees 2 of 9, so linking it would let a brand read code its
 * admin can't read on GitHub (decision 7). Throws when GitHub doesn't answer or the app can't
 * sign in (an outage, a rate limit, a suspended install, a wrong key): callers treat that as
 * unknown, never as partial.
 */
export async function canSeeWholeInstall(
  userToken: string,
  installationId: number,
  cfg: Pick<GitHubAppConfig, "appId" | "privateKey">,
  fetchImpl: Fetch = fetch,
): Promise<boolean> {
  const { mine, all } = await installRepoCounts(userToken, installationId, cfg, fetchImpl);
  return mine >= all;
}

/**
 * The counts canSeeWholeInstall compares: the repositories the person's token sees in the install, and
 * the ones the install covers. The link keeps `all`, so the list it stores later is the install the check
 * passed, not one that grew meanwhile. The app's token here reads names and counts only. Throws as
 * canSeeWholeInstall does.
 */
export async function installRepoCounts(
  userToken: string,
  installationId: number,
  cfg: Pick<GitHubAppConfig, "appId" | "privateKey">,
  fetchImpl: Fetch = fetch,
): Promise<{ mine: number; all: number }> {
  const mine = await repoCount(`${API}/user/installations/${installationId}/repositories?per_page=1`, userToken, fetchImpl);
  const { token } = await mintInstallationToken(installationId, cfg, fetchImpl, { metadataOnly: true });
  const all = await repoCount(`${API}/installation/repositories?per_page=1`, token, fetchImpl);
  return { mine, all };
}

/**
 * The ids of the repositories in the install that the person's own token can reach, the first 500
 * GitHub lists. The link compares them with the install's own list, so a repository is only ever
 * kept when the person could see it (ADR-0030, addendum of 2026-11-30). Throws when GitHub doesn't
 * answer.
 */
export async function listUserInstallationRepoIds(
  userToken: string,
  installationId: number,
  fetchImpl: Fetch = fetch,
): Promise<{ ids: Set<number>; truncated: boolean }> {
  const ids = new Set<number>();
  let truncated = false;
  for (let page = 1; page <= MAX_REPO_PAGES; page += 1) {
    const res = await fetchImpl(`${API}/user/installations/${installationId}/repositories?per_page=100&page=${page}`, {
      headers: { ...API_HEADERS, Authorization: `Bearer ${userToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`github_user_repos_failed:${res.status}`);
    const data = (await res.json().catch(() => ({}))) as { total_count?: number; repositories?: Array<{ id?: unknown }> };
    for (const r of data.repositories ?? []) {
      if (typeof r.id === "number" && Number.isInteger(r.id) && r.id > 0) ids.add(r.id);
    }
    if ((data.repositories ?? []).length < 100) break;
    if (page === MAX_REPO_PAGES) truncated = (data.total_count ?? 0) > ids.size;
  }
  return { ids, truncated };
}

/** Where a customer adds or removes repositories (GitHub lists their installs with "Configure"). */
export function manageInstallationUrl(cfg: Pick<GitHubAppConfig, "slug">): string {
  return `https://github.com/apps/${cfg.slug}/installations/new`;
}

const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/**
 * The install's own settings page on GitHub, where its repositories are changed. Unlike the
 * app's page it can't start a new install on another account by mistake. null when we don't
 * know which kind of account it is on.
 */
export function installationSettingsUrl(i: {
  installationId: number;
  accountLogin?: string | null;
  accountType?: GitHubAccountType | null;
}): string | null {
  if (!Number.isInteger(i.installationId) || i.installationId <= 0) return null;
  if (i.accountType === "User") return `https://github.com/settings/installations/${i.installationId}`;
  if (i.accountType === "Organization" && i.accountLogin && GITHUB_LOGIN.test(i.accountLogin)) {
    return `https://github.com/organizations/${i.accountLogin}/settings/installations/${i.installationId}`;
  }
  return null;
}

export type InstallAccount = { accountLogin: string | null; accountType: GitHubAccountType | null };

/** What GET /app/installations/{id} says, read once for the account and the permissions. */
export type InstallationReading =
  | { ok: true; account: InstallAccount; permissions: Record<string, string>; suspended: boolean }
  | { ok: false; status: number };

async function readInstallation(
  installationId: number,
  cfg: Pick<GitHubAppConfig, "appId" | "privateKey">,
  fetchImpl: Fetch,
  timeoutMs: number,
): Promise<InstallationReading> {
  const res = await fetchImpl(`${API}/app/installations/${installationId}`, {
    headers: { ...API_HEADERS, Authorization: `Bearer ${appJwt(cfg)}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return { ok: false, status: res.status };
  const d = (await res.json().catch(() => ({}))) as {
    account?: { login?: unknown; type?: unknown } | null;
    permissions?: unknown;
    suspended_at?: unknown;
  };
  return {
    ok: true,
    account: { accountLogin: typeof d.account?.login === "string" ? d.account.login : null, accountType: accountTypeOf(d.account?.type) },
    permissions: permissionsOf(d.permissions),
    suspended: d.suspended_at != null,
  };
}

/** Which account an install is on, asked as the app: its login now (an organisation can be renamed)
 *  and its kind. `timeoutMs` keeps a lookup short where a page waits on it. */
export async function getInstallationAccount(
  installationId: number,
  cfg: Pick<GitHubAppConfig, "appId" | "privateKey">,
  fetchImpl: Fetch = fetch,
  timeoutMs = 10_000,
): Promise<InstallAccount | null> {
  const r = await readInstallation(installationId, cfg, fetchImpl, timeoutMs);
  return r.ok ? r.account : null;
}

/** The install's own settings page from what the connection stores, or null when it can't say. */
export function storedSettingsUrl(conn: { kind?: string; installationId?: number; accountLogin?: string; accountType?: GitHubAccountType }): string | null {
  if (conn.kind !== "app" || !conn.installationId) return null;
  return installationSettingsUrl({ installationId: conn.installationId, accountLogin: conn.accountLogin, accountType: conn.accountType });
}

/**
 * Where a connection's repositories are changed. The install's own page from the account GitHub
 * just named (`fresh`), else from the one stored on the connection (a link save, or an earlier
 * lookup, writes it). Otherwise today's page for the app. Never calls GitHub itself.
 */
export function manageUrlFor(
  conn: { kind?: string; installationId?: number; accountLogin?: string; accountType?: GitHubAccountType },
  cfg: Pick<GitHubAppConfig, "slug">,
  fresh?: InstallAccount | null,
): string {
  if (conn.kind !== "app" || !conn.installationId) return manageInstallationUrl(cfg);
  const now = fresh ? installationSettingsUrl({ installationId: conn.installationId, ...fresh }) : null;
  return now ?? storedSettingsUrl(conn) ?? manageInstallationUrl(cfg);
}

export interface InstallationRepo {
  /** GitHub's id for the repository: it survives a rename. */
  id: number;
  /** owner/name */
  fullName: string;
  url: string;
  defaultBranch: string | null;
  private: boolean;
}

const MAX_REPO_PAGES = 5;

/**
 * The repositories this installation can read, exactly what the customer chose on GitHub: the first 500
 * GitHub lists, with `total`, how many the install covers. `metadataOnly` lists with a token that reads
 * names only (GITHUB_APP_LINK_ENABLED, where the list is limited to the repositories a link kept).
 */
export async function listInstallationRepos(
  installationId: number,
  cfg: Pick<GitHubAppConfig, "appId" | "privateKey">,
  fetchImpl: Fetch = fetch,
  opts: { metadataOnly?: boolean } = {},
): Promise<{ repos: InstallationRepo[]; truncated: boolean; total: number }> {
  const { token } = await mintInstallationToken(installationId, cfg, fetchImpl, opts);
  const repos: InstallationRepo[] = [];
  let truncated = false;
  let total = 0;
  for (let page = 1; page <= MAX_REPO_PAGES; page += 1) {
    const res = await fetchImpl(`${API}/installation/repositories?per_page=100&page=${page}`, {
      headers: { ...API_HEADERS, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`github_app_repos_failed:${res.status}`);
    const data = (await res.json().catch(() => ({}))) as {
      total_count?: number;
      repositories?: Array<{ id?: unknown; full_name?: string; html_url?: string; default_branch?: string; private?: boolean }>;
    };
    if (typeof data.total_count === "number") total = data.total_count;
    for (const r of data.repositories ?? []) {
      const id = r.id;
      if (
        typeof id === "number" &&
        Number.isInteger(id) &&
        id > 0 &&
        typeof r.full_name === "string" &&
        typeof r.html_url === "string" &&
        r.html_url.startsWith("https://github.com/")
      ) {
        repos.push({ id, fullName: r.full_name, url: r.html_url, defaultBranch: r.default_branch ?? null, private: Boolean(r.private) });
      }
    }
    if ((data.repositories ?? []).length < 100) break;
    if (page === MAX_REPO_PAGES) truncated = (data.total_count ?? 0) > repos.length;
  }
  repos.sort((a, b) => a.fullName.localeCompare(b.fullName));
  return { repos, truncated, total: Math.max(total, repos.length) };
}

// ---------------------------------------------------------------------------
// Work's delivery line (ADR-0038): pull requests, checks and commit statuses, read only
// ---------------------------------------------------------------------------

/** The reads Work's delivery line needs, beyond metadata. Never contents. */
export const DELIVERY_READS = ["pull_requests", "checks", "statuses"] as const;

/** The permissions a delivery token asks for: every one read, and no contents, ever. */
export const DELIVERY_TOKEN_PERMISSIONS: Readonly<Record<string, "read">> = Object.freeze({
  metadata: "read",
  pull_requests: "read",
  checks: "read",
  statuses: "read",
});

const GRANTED_LEVELS = new Set(["read", "write", "admin"]);

function permissionsOf(v: unknown): Record<string, string> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, level] of Object.entries(v as Record<string, unknown>)) if (typeof level === "string") out[k] = level;
  return out;
}

/** Whether a set of GitHub permissions grants every read the delivery line needs. */
export function hasDeliveryReads(permissions: Record<string, string> | null | undefined): boolean {
  return DELIVERY_READS.every((k) => GRANTED_LEVELS.has(permissions?.[k] ?? ""));
}

/** Why GitHub won't give the delivery line a reading, in the order it is told apart. */
export type DeliveryAccessWhy = "app_missing" | "permission" | "not_installed" | "error";

/** The time a GitHub call may take: at most 10 s, and never past the caller's deadline. */
function timeoutFor(deadline: number | undefined, now: number): number {
  const left = deadline === undefined ? 10_000 : Math.min(10_000, deadline - now);
  if (left <= 0) throw new GitHubDeliveryError("github_delivery_deadline");
  return left;
}

/** An Error whose message is a code only (never a URL or repository path), with GitHub's status. */
export class GitHubDeliveryError extends Error {
  constructor(
    readonly code: string,
    readonly status: number | null = null,
  ) {
    super(code);
    this.name = "GitHubDeliveryError";
  }
}

const CACHE_MAX = 500;
const APP_READS_TTL_MS = 10 * 60_000;
const TOKEN_SPARE_MS = 10 * 60_000;
const appReadsCache = new Map<string, { reads: boolean; until: number }>();
const deliveryTokenCache = new Map<string, { token: string; expiresAt: string; until: number }>();

function remember<V>(cache: Map<string, V>, key: string, value: V): void {
  if (!cache.has(key) && cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

/** Tests only: forget every cached App reading and delivery token. */
export function __resetDeliveryCaches(): void {
  appReadsCache.clear();
  deliveryTokenCache.clear();
}

/**
 * Whether this copy's GitHub App itself asks for the delivery reads (GET /app, as the app). An App
 * made before this version doesn't, until its owner adds them on GitHub. Kept for 10 minutes per
 * instance. Throws a code only error when GitHub doesn't answer, so callers can tell unknown from no.
 */
export async function appDeliveryReads(
  cfg: Pick<GitHubAppConfig, "appId" | "privateKey">,
  fetchImpl: Fetch = fetch,
  opts: { deadline?: number; now?: () => number } = {},
): Promise<boolean> {
  const now = opts.now ?? Date.now;
  const cached = appReadsCache.get(cfg.appId);
  if (cached && cached.until > now()) return cached.reads;
  const res = await fetchImpl(`${API}/app`, {
    headers: { ...API_HEADERS, Authorization: `Bearer ${appJwt(cfg)}` },
    signal: AbortSignal.timeout(timeoutFor(opts.deadline, now())),
  });
  if (!res.ok) throw new GitHubDeliveryError(`github_app_read_failed:${res.status}`, res.status);
  const d = (await res.json().catch(() => ({}))) as { permissions?: unknown };
  const reads = hasDeliveryReads(permissionsOf(d.permissions));
  remember(appReadsCache, cfg.appId, { reads, until: now() + APP_READS_TTL_MS });
  return reads;
}

/**
 * What one installation has accepted (GET /app/installations/{id}, the call getInstallationAccount
 * makes), with its account. `{ ok: false, status }` when GitHub doesn't answer with it.
 */
export async function installationPermissions(
  installationId: number,
  cfg: Pick<GitHubAppConfig, "appId" | "privateKey">,
  fetchImpl: Fetch = fetch,
  timeoutMs = 10_000,
): Promise<InstallationReading> {
  return readInstallation(installationId, cfg, fetchImpl, timeoutMs);
}

/**
 * A one-hour token for ONE repository on ONE installation, for the delivery line: pull requests,
 * checks, commit statuses and metadata, all read, and never contents (ADR-0038). Kept per instance
 * until 10 minutes before it expires; forgetDeliveryToken drops it on a 401. Throws a
 * GitHubDeliveryError with GitHub's status when GitHub refuses (a 422 is a repository off the install).
 */
export async function mintDeliveryToken(
  installationId: number,
  repoId: number,
  cfg: Pick<GitHubAppConfig, "appId" | "privateKey">,
  fetchImpl: Fetch = fetch,
  opts: { deadline?: number; now?: () => number } = {},
): Promise<{ token: string; expiresAt: string }> {
  if (!Number.isInteger(installationId) || installationId <= 0 || !Number.isInteger(repoId) || repoId <= 0) {
    throw new GitHubDeliveryError("github_delivery_token_refused");
  }
  const now = opts.now ?? Date.now;
  const key = `${installationId}:${repoId}`;
  const cached = deliveryTokenCache.get(key);
  if (cached && cached.until > now()) return { token: cached.token, expiresAt: cached.expiresAt };
  deliveryTokenCache.delete(key);
  const res = await fetchImpl(`${API}/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    headers: { ...API_HEADERS, Authorization: `Bearer ${appJwt(cfg)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ repository_ids: [repoId], permissions: DELIVERY_TOKEN_PERMISSIONS }),
    signal: AbortSignal.timeout(timeoutFor(opts.deadline, now())),
  });
  const data = (await res.json().catch(() => ({}))) as { token?: string; expires_at?: string };
  if (!res.ok || !data.token) throw new GitHubDeliveryError(`github_delivery_token_failed:${res.status}`, res.status);
  const expiresAt = data.expires_at ?? "";
  const expires = Date.parse(expiresAt);
  // A token without a readable expiry is used once and not kept.
  if (Number.isFinite(expires) && expires - TOKEN_SPARE_MS > now()) {
    remember(deliveryTokenCache, key, { token: data.token, expiresAt, until: expires - TOKEN_SPARE_MS });
  }
  return { token: data.token, expiresAt };
}

/** Drop a kept delivery token, after GitHub answered 401 to it. */
export function forgetDeliveryToken(installationId: number, repoId: number): void {
  deliveryTokenCache.delete(`${installationId}:${repoId}`);
}

/** Whether an installation may give the delivery line a reading, and the account it is on. */
export type DeliveryGate =
  | { ok: true; account: string | null }
  | { ok: false; why: DeliveryAccessWhy; code: string; account: string | null };

/** A timeout this close to the caller's deadline is the deadline's, not GitHub's. */
const DEADLINE_SLACK_MS = 250;

/**
 * A code for any failure: never a URL or repository path. A timeout at the caller's own deadline is
 * `github_delivery_deadline`, apart from GitHub not answering within 10 s (`github_delivery_timeout`).
 */
function codeOf(e: unknown, deadline?: number, now: number = Date.now()): string {
  if (e instanceof GitHubDeliveryError) return e.code;
  if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
    return deadline !== undefined && deadline - now <= DEADLINE_SLACK_MS ? "github_delivery_deadline" : "github_delivery_timeout";
  }
  if (e instanceof Error && /^github_[a-z_]+(?::\d{3})?$/.test(e.message)) return e.message;
  return "github_delivery_failed";
}

/**
 * The first two checks, once per installation: the App asks for the reads (else app_missing, and
 * nothing else is called), then the installation has accepted them (else permission). An install
 * that is gone reads not_installed. Never throws.
 */
export async function installationDeliveryGate(
  installationId: number,
  cfg: Pick<GitHubAppConfig, "appId" | "privateKey">,
  fetchImpl: Fetch = fetch,
  opts: { deadline?: number; now?: () => number } = {},
): Promise<DeliveryGate> {
  const now = opts.now ?? Date.now;
  try {
    if (!(await appDeliveryReads(cfg, fetchImpl, opts))) return { ok: false, why: "app_missing", code: "github_app_missing_reads", account: null };
    const inst = await installationPermissions(installationId, cfg, fetchImpl, timeoutFor(opts.deadline, now()));
    if (!inst.ok) {
      return inst.status === 404
        ? { ok: false, why: "not_installed", code: "github_installation_failed:404", account: null }
        : { ok: false, why: "error", code: `github_installation_failed:${inst.status}`, account: null };
    }
    const account = inst.account.accountLogin;
    if (inst.suspended) return { ok: false, why: "error", code: "github_installation_suspended", account };
    if (!hasDeliveryReads(inst.permissions)) return { ok: false, why: "permission", code: "github_installation_missing_reads", account };
    return { ok: true, account };
  } catch (e) {
    return { ok: false, why: "error", code: codeOf(e, opts.deadline, now()), account: null };
  }
}

/** A delivery token for one repository, or why there is none. Never throws. */
export type DeliveryToken = { ok: true; token: string } | { ok: false; why: DeliveryAccessWhy; code: string };

/**
 * The third check: the mint itself, after both gate checks passed. A 422 (or a 404) then means the
 * repository is off the install: not_installed. Anything else is an error.
 */
export async function deliveryToken(
  installationId: number,
  repoId: number,
  cfg: Pick<GitHubAppConfig, "appId" | "privateKey">,
  fetchImpl: Fetch = fetch,
  opts: { deadline?: number; now?: () => number } = {},
): Promise<DeliveryToken> {
  try {
    const { token } = await mintDeliveryToken(installationId, repoId, cfg, fetchImpl, opts);
    return { ok: true, token };
  } catch (e) {
    const status = e instanceof GitHubDeliveryError ? e.status : null;
    return { ok: false, why: status === 422 || status === 404 ? "not_installed" : "error", code: codeOf(e, opts.deadline, (opts.now ?? Date.now)()) };
  }
}
