import { createDecipheriv, createHash, createHmac, createSign } from "node:crypto";
import { getDb } from "./firestore";

/**
 * Resolve a git clone token for a private repo. Prefers the tenant's OAuth
 * connection (encrypted on the control-plane tenant doc), decrypted with
 * GIT_TOKEN_ENC_KEY; falls back to a static job secret (GIT_TOKEN_GITHUB/GITLAB)
 * for the copy's main brand only.
 *
 * The decrypt MUST stay in sync with src/lib/integrations/crypto.ts (the worker
 * is an isolated package and can't import @/lib).
 */

function subKey(purpose: string): Buffer | null {
  const k = process.env.GIT_TOKEN_ENC_KEY;
  if (!k) return null;
  const root = createHash("sha256").update(k).digest();
  return createHmac("sha256", root).update(purpose).digest();
}

function decryptToken(blob: { ct: string; iv: string; tag: string }): string | null {
  const key = subKey("token-enc-v1");
  if (!key) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(blob.iv, "base64"));
    d.setAuthTag(Buffer.from(blob.tag, "base64"));
    return Buffer.concat([
      d.update(Buffer.from(blob.ct, "base64")),
      d.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

/** GitHub's limit on `repository_ids` for one installation token. */
export const MAX_TOKEN_REPOS = 500;

const GITHUB_HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "YouGrow-Connect",
};

/**
 * What one installation token may reach. `repositoryIds` limits it to those repositories (GitHub
 * ids): never empty and at most 500, or no token is minted, so a scope can't fall open to the whole
 * install. `metadataOnly` gives names and counts, never code.
 */
export interface TokenScope {
  repositoryIds?: readonly number[];
  metadataOnly?: boolean;
}

/**
 * GitHub App (read-only) connections store only an installation id. Mint a
 * one-hour installation token, down-scoped to contents:read, signed with the
 * app's private key (GITHUB_APP_ID + GITHUB_APP_PRIVATE_KEY on this Job).
 * Mirrors src/lib/integrations/githubApp.ts — the worker can't import @/lib.
 */
export async function mintGitHubAppToken(
  installationId: number,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
  scope: TokenScope = {},
): Promise<string | undefined> {
  const appId = env.GITHUB_APP_ID?.trim();
  const key = env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (!appId || !key) {
    console.warn("[gitToken] GitHub App connection but GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY aren't set on this Job.");
    return undefined;
  }
  const ids = scope.repositoryIds;
  if (ids && (ids.length === 0 || ids.length > MAX_TOKEN_REPOS || !ids.every((id) => Number.isInteger(id) && id > 0))) {
    console.warn(`[gitToken] github_token_scope_refused: ${ids.length} repository ids, not 1 to ${MAX_TOKEN_REPOS}. No token minted.`);
    return undefined;
  }
  const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const jwt = `${head}.${body}.${b64(createSign("RSA-SHA256").update(`${head}.${body}`).sign(key))}`;
  const permissions = scope.metadataOnly ? { metadata: "read" } : { contents: "read", metadata: "read" };
  const res = await fetchImpl(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    headers: { ...GITHUB_HEADERS, Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({ permissions, ...(ids ? { repository_ids: ids } : {}) }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => ({}))) as { token?: string };
  if (!res.ok || !data.token) {
    console.warn(`[gitToken] GitHub App token request failed (${res.status}).`);
    return undefined;
  }
  return data.token;
}

/**
 * Normalized repo path (lowercased, no `.git`), or null. MUST match
 * repoPathFromUrl in src/lib/integrations/repos.ts.
 */
export function repoPathFromUrl(provider: "github" | "gitlab", raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== (provider === "github" ? "github.com" : "gitlab.com")) return null;
  let path = u.pathname.split("/-/")[0] ?? "";
  path = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "").toLowerCase();
  const parts = path.split("/").filter(Boolean);
  if (provider === "github" ? parts.length !== 2 : parts.length < 2) return null;
  return parts.join("/");
}

/**
 * Whether the connection's token may be used for this repo. `repos` undefined =
 * legacy connection (any repo); otherwise only the repos the admin selected.
 */
export function isRepoSelected(
  provider: "github" | "gitlab",
  repos: { fullPath?: string }[] | undefined,
  sourceUri: string,
): boolean {
  if (!Array.isArray(repos)) return true;
  const path = repoPathFromUrl(provider, sourceUri);
  return path !== null && repos.some((r) => r.fullPath === path);
}

type SeenRepo = { id: number; fullPath: string };

/**
 * The repositories a GitHub App connection may be read for (`seenRepos`, written by the app with
 * GITHUB_APP_LINK_ENABLED on; ADR-0030, addendum of 2026-11-30). undefined when none are stored: the
 * connection reads as before. null when what is stored can't be read: nothing is read, so it fails
 * closed. MUST match GitSeenReposSchema in src/lib/types/tenant.ts.
 */
export function seenReposOf(raw: unknown): SeenRepo[] | null | undefined {
  if (raw === undefined) return undefined;
  const repos = (raw as { repos?: unknown } | null)?.repos;
  if (!Array.isArray(repos) || repos.length > MAX_TOKEN_REPOS) return null;
  const out: SeenRepo[] = [];
  for (const r of repos as Array<{ id?: unknown; fullPath?: unknown } | null>) {
    if (!r || typeof r.id !== "number" || !Number.isInteger(r.id) || r.id <= 0 || typeof r.fullPath !== "string") return null;
    out.push({ id: r.id, fullPath: r.fullPath });
  }
  return out;
}

/**
 * The id of the repository at `sourceUri` when it is on the list, else null. Matched by the path the
 * list kept; a path it doesn't hold (a repository renamed or moved since) is asked of GitHub with a
 * token that reads names only, and passes only when GitHub's id for it is on the list.
 */
async function seenRepoId(
  installationId: number,
  seen: SeenRepo[],
  sourceUri: string,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
): Promise<number | null> {
  const path = repoPathFromUrl("github", sourceUri);
  if (!path) return null;
  const hit = seen.find((r) => r.fullPath === path);
  if (hit) return hit.id;
  const meta = await mintGitHubAppToken(installationId, env, fetchImpl, { metadataOnly: true });
  if (!meta) return null;
  const [owner = "", name = ""] = path.split("/");
  const res = await fetchImpl(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, {
    headers: { ...GITHUB_HEADERS, Authorization: `Bearer ${meta}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const id = ((await res.json().catch(() => ({}))) as { id?: unknown }).id;
  return typeof id === "number" && seen.some((r) => r.id === id) ? id : null;
}

/**
 * A clone token for a GitHub App connection. With no list stored, as before: a token for the
 * install. With one, a token for this one repository only (`repository_ids`), and only when it is on
 * the list; otherwise none, with a code in the log and never a token: `github_repo_held_back` (added
 * to the install after the list was kept, or never on it), `github_seen_repos_unreadable` (the stored
 * list can't be read). A repository removed from the install since gets no token either: GitHub
 * refuses one for it. Never throws (a mint that fails or throws, on either path, is no token), and never
 * falls back to the Job's static secret.
 */
export async function githubAppTokenFor(
  tenantId: string,
  conn: { installationId: number; seenRepos?: unknown },
  sourceUri: string,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> {
  const seen = seenReposOf(conn.seenRepos);
  if (seen === undefined) {
    try {
      return await mintGitHubAppToken(conn.installationId, env, fetchImpl);
    } catch (e) {
      console.warn(`[gitToken] tenant=${tenantId} github_token_failed: ${e instanceof Error ? e.name : "error"}. Cloning without a token.`);
      return undefined;
    }
  }
  if (seen === null) {
    console.warn(`[gitToken] tenant=${tenantId} github_seen_repos_unreadable: cloning without a token.`);
    return undefined;
  }
  try {
    const id = await seenRepoId(conn.installationId, seen, sourceUri, env, fetchImpl);
    if (id === null) {
      console.warn(`[gitToken] tenant=${tenantId} github_repo_held_back: the repository isn't on the list this brand may read. Cloning without a token.`);
      return undefined;
    }
    return await mintGitHubAppToken(conn.installationId, env, fetchImpl, { repositoryIds: [id] });
  } catch (e) {
    console.warn(`[gitToken] tenant=${tenantId} github_token_scope_failed: ${e instanceof Error ? e.name : "error"}. Cloning without a token.`);
    return undefined;
  }
}

/**
 * Whether this Job has the GitHub App set up (GITHUB_APP_ID and its key). Then GitHub access is per brand
 * through the app, and the Job's static GIT_TOKEN_GITHUB is never handed out: not when the tenant document
 * can't be read, not when a mint fails, and not for a brand with no connection, since that token could
 * reach repositories no brand's admin checked (ADR-0030, addendum of 2026-11-30). A Job without the app
 * (a self-hosted copy that clones with one token) keeps the static fallback, for its main brand.
 */
export function githubAppOnJob(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.GITHUB_APP_ID?.trim() && env.GITHUB_APP_PRIVATE_KEY?.trim());
}

/**
 * Whether this run may use the Job's static tokens (GIT_TOKEN_GITHUB, GIT_TOKEN_GITLAB). They open
 * whatever the person who set the copy up can open, so they are for its main brand and no other. This
 * Job can't tell which brand that is: the app sends USE_COPY_GIT_TOKEN with each of that brand's runs
 * (src/lib/knowledge/runJob.ts). A run without it, from another brand or an app older than this
 * reader, gets none: public repos still read, and a private one needs the brand's own connection.
 */
export function mayUseCopyToken(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.USE_COPY_GIT_TOKEN === "true";
}

export async function fetchGitToken(
  tenantId: string,
  provider: "github" | "gitlab",
  sourceUri: string,
): Promise<string | undefined> {
  const appOnly = provider === "github" && githubAppOnJob();
  // 1. Per-tenant OAuth connection (encrypted) on the control-plane tenant doc.
  try {
    const snap = await getDb("(default)").collection("tenants").doc(tenantId).get();
    const conns = (snap.data()?.gitConnections ?? {}) as Record<
      string,
      | {
          kind?: string;
          installationId?: number;
          enc?: { ct: string; iv: string; tag: string };
          repos?: { fullPath?: string }[];
          seenRepos?: unknown;
        }
      | undefined
    >;
    const conn = conns[provider];
    if (conn && (conn.enc || conn.kind === "app") && !isRepoSelected(provider, conn.repos, sourceUri)) {
      // The admin didn't select this repo on the connection: clone without a
      // token (public repos still work) and never fall back to the static secret.
      console.warn(
        `[gitToken] tenant=${tenantId} ${provider} repo not selected on the connection — cloning unauthenticated.`,
      );
      return undefined;
    }
    // Read-only GitHub App: mint a one-hour installation token (it can only
    // reach the repos the customer installed the app on), and with a stored list
    // only for this repository when it is on the list.
    if (provider === "github" && conn?.kind === "app" && typeof conn.installationId === "number") {
      return await githubAppTokenFor(tenantId, { installationId: conn.installationId, seenRepos: conn.seenRepos }, sourceUri);
    }
    const enc = conn?.enc;
    if (enc) {
      const tok = decryptToken(enc);
      if (tok) return tok;
      // A connection exists but decrypt failed — almost always GIT_TOKEN_ENC_KEY
      // missing/rotated on THIS Job (it's a separate deploy unit from the app).
      // Log it (never the token) so the failure isn't silently masked as the
      // legacy-fallback path below.
      console.warn(
        `[gitToken] tenant=${tenantId} has a ${provider} connection but the token ` +
          `could not be decrypted — verify GIT_TOKEN_ENC_KEY is set on this Job ` +
          `and matches the app. Falling back to the static secret only for the copy's main brand, on a Job without the GitHub App.`,
      );
    }
  } catch (e) {
    // The brand's own connection couldn't be read, so what it may open isn't known: nothing, then.
    console.warn(`[gitToken] tenant=${tenantId} ${provider}_connection_read_failed: ${e instanceof Error ? e.name : "error"}. Cloning without a token.`);
    return undefined;
  }
  // 2. Legacy fallback: a static job-level secret, for the copy's main brand on a Job without the GitHub App.
  if (appOnly || !mayUseCopyToken()) return undefined;
  if (provider === "github") return process.env.GIT_TOKEN_GITHUB || undefined;
  if (provider === "gitlab") return process.env.GIT_TOKEN_GITLAB || undefined;
  return undefined;
}
