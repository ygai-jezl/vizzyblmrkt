import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { integrationsHopAdmin, type HopGate } from "@/lib/integrations/admin";
import {
  GIT_LINK_CHOICE_COOKIE,
  GIT_REFRESH_CARD_COOKIE,
  GIT_STATE_COOKIE,
  PROVIDERS,
  gitCallbackPath,
  gitLinkChoiceCookieOptions,
  gitRefreshCardCookieOptions,
  gitStateCookieOptions,
  isGitProvider,
  oauthOrigin,
  grantedScopes,
  type GitProvider,
} from "@/lib/integrations/providers";
import { verifyState, encryptToken, gitRefreshAad } from "@/lib/integrations/crypto";
import { getTenantById, setTenantGitConnection } from "@/lib/tenant";
import { isGitRepoSelectionEnabled } from "@/lib/integrations/repos";
import { authorizeUrl, githubAppConfig, installUrl, verifyUserInstallation, type GitHubAppConfig } from "@/lib/integrations/githubApp";
import { isConnectorRevokeEnabled, isGitHubAppLinkEnabled } from "@/lib/integrations/flags";
import { revokeReplacedGitConnection } from "@/lib/integrations/revoke";
import {
  chooseToken,
  connectState,
  isConnectStep,
  type HopStep,
  linkableInstalls,
  addedSince,
  checkRefresh,
  refreshCardToken,
  saveAppConnection,
  verifyLinkableInstall,
  type InstallChoice,
} from "@/lib/integrations/githubAppLink";
import type { GitSeenRepos } from "@/lib/types/tenant";
import { seenFromListing } from "@/lib/integrations/seenRepos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATE_MAX_AGE_MS = 10 * 60 * 1000;

/** Back to the connections page. Clears the nonce cookie whenever the provider is known. */
function back(origin: string, params: Record<string, string>): NextResponse {
  const u = new URL(`${origin}/admin/account/connections`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const res = NextResponse.redirect(u.toString());
  const provider = params.provider;
  if (provider && isGitProvider(provider)) {
    res.cookies.delete({ name: GIT_STATE_COOKIE, path: gitCallbackPath(provider) });
  }
  return res;
}

/** The brand's stored connection for this provider, before this callback replaces it. */
async function priorConnection(tenantId: string, provider: GitProvider) {
  return (await getTenantById(tenantId))?.gitConnections?.[provider];
}

/** On to GitHub with a fresh nonce cookie: the authorize page (link) or the install page. */
function hopWithNonce(url: string, nonce: string, origin: string): NextResponse {
  const res = NextResponse.redirect(url);
  res.cookies.set(GIT_STATE_COOKIE, nonce, gitStateCookieOptions("github", origin));
  return res;
}

/** Through GitHub's authorize page with a fresh state and nonce: to "Which GitHub account?" (`link`,
 *  where `hint` is an install GitHub named, listed first when the person may link it), or to refresh
 *  the list of repositories a brand may read after a change on GitHub (`refresh`, naming the install). */
function toAuthorize(app: GitHubAppConfig, origin: string, tenantId: string, hint: number | null, step: HopStep = "link"): NextResponse {
  const nonce = randomUUID();
  const state = connectState(tenantId, step, nonce, hint);
  return hopWithNonce(authorizeUrl(app, `${origin}${gitCallbackPath("github")}`, state), nonce, origin);
}

/** The signed-in person's session whatever their role, or null when signed out. */
function sessionOf(gate: HopGate) {
  if (gate.ok) return gate.ctx;
  return gate.why === "forbidden" ? gate.member : null;
}

/** Whether the brand's GitHub connection is this install. */
async function holdsInstall(tenantId: string, installationId: number): Promise<boolean> {
  const conn = (await getTenantById(tenantId))?.gitConnections?.github;
  return conn?.kind === "app" && conn.installationId === installationId;
}

/**
 * OAuth callback: provider redirects here with code+state. CSRF is the signed,
 * tenant-bound state plus the nonce cookie set by /start, which binds the flow to the
 * browser that began it (no origin check: this hop is cross-site by nature). On
 * success: exchange code → token, fetch the account handle, encrypt + store, then
 * redirect back to the connections page. With repo selection on, a new connection
 * starts with NO repos chosen and the page opens the repo picker (`select=`), so the
 * token isn't usable until the admin picks which repos across their orgs to use.
 * With CONNECTOR_REVOKE_ENABLED on, a token this callback replaces (a reconnect, or an
 * older GitHub connection switched to the GitHub App) is revoked after the save, only
 * when it differs from the new one.
 *
 * GitHub without our state (ADR-0030): a change to the app's repositories made on GitHub
 * says "updated" only when the brand the person has open holds that install, and otherwise
 * not_connected, for members too and with linking off. With GITHUB_APP_LINK_ENABLED on, an
 * admin is sent on through the authorize page instead, as is an install made on GitHub (its
 * unbound code is never exchanged). A link state comes back from the authorize page with no
 * install: the installs the person may link go into the git_link_choice cookie and the page
 * opens "Which GitHub account?" (`choose=github`), with how many were left out (even when that is
 * all of them), or GitHub's install page when the app is on none they can reach.
 *
 * The list of repositories a brand may read (ADR-0030, addendum of 2026-11-30): with linking on, a
 * change made on GitHub to an install the brand holds sends an admin through the authorize page with
 * a `refresh` state. Back with their code (bound to this browser like every hop), when they see the
 * whole install and it has repositories the brand's list doesn't, the page opens "Add repositories to
 * this brand?" (`confirm=github`), naming the brand and the repositories, from a signed card in the
 * git_refresh_card cookie. Only that card's POST writes. This route never writes the list, so a
 * crafted link, or a brand left open by mistake, can't change it. Anyone who sees only part of the
 * install, and every member, gets no card: what was added stays held back (`held=1`).
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  const origin = oauthOrigin(req.headers);
  const { provider } = await params;
  const gate = await integrationsHopAdmin();
  if (!gate.ok && gate.why === "signed_out") {
    // Signed out: to sign-in, and like every other exit, clear the nonce cookie.
    const res = NextResponse.redirect(`${origin}/login`);
    if (isGitProvider(provider)) res.cookies.delete({ name: GIT_STATE_COOKIE, path: gitCallbackPath(provider) });
    return res;
  }

  if (!isGitProvider(provider)) return back(origin, { status: "error", reason: "unknown_provider" });
  const cfg = PROVIDERS[provider];

  const sp = new URL(req.url).searchParams;
  if (sp.get("error")) {
    return back(origin, { status: "error", reason: sp.get("error") ?? "denied", provider });
  }
  const code = sp.get("code");
  const stateRaw = sp.get("state");
  const redirectUri = `${origin}${gitCallbackPath(provider)}`;
  // GitHub App installation (read-only): store the installation, never a token.
  const app = provider === "github" ? githubAppConfig() : null;
  const linking = app && isGitHubAppLinkEnabled() ? app : null;
  const installationId = Number(sp.get("installation_id"));
  const hasInstallation = Number.isInteger(installationId) && installationId > 0;
  // A customer changed the GitHub App's repositories on GitHub, which sends them back
  // here without our state. Nothing to store: the installation id is unchanged and
  // GitHub enforces the new repo list. Say so only when the brand they have open holds
  // that install; otherwise it would be a false success (decision 11, with linking off too).
  if (app && sp.get("setup_action") === "update" && !stateRaw) {
    const session = sessionOf(gate);
    if (!session) return back(origin, { status: "error", reason: "forbidden", provider });
    try {
      if (hasInstallation && (await holdsInstall(session.tenantId, installationId))) {
        // With linking on, an admin's code may refresh the brand's list (only if they see the whole
        // install); a member's change stands on GitHub and anything added waits.
        if (linking && gate.ok) return toAuthorize(linking, origin, gate.ctx.tenantId, installationId, "refresh");
        return back(origin, { status: "ok", provider, updated: "1", ...(linking ? { held: "1" } : {}) });
      }
    } catch {
      return back(origin, { status: "error", reason: "exception", provider });
    }
    if (linking && gate.ok) return toAuthorize(linking, origin, gate.ctx.tenantId, hasInstallation ? installationId : null);
    return back(origin, { status: "error", reason: "not_connected", provider });
  }
  // An organisation MEMBER (not an owner) asked their org to install the app.
  // GitHub has notified the owners; there's no installation to store yet.
  if (app && sp.get("setup_action") === "request") {
    return back(origin, { status: "requested", provider });
  }
  // Everything below can store a connection: admins only. The two GitHub branches
  // above write nothing and stay open to anyone signed in, because GitHub sends
  // whoever changed the app there.
  if (!gate.ok) return back(origin, { status: "error", reason: "forbidden", provider });
  const { ctx } = gate;
  // Installed straight from GitHub (or an owner approved a request): no state, so we
  // can't tell who started it. Its code is never exchanged; the admin goes through the
  // authorize page with a fresh state and nonce, and picks the install on the card.
  if (linking && !stateRaw && sp.get("setup_action") === "install") {
    return toAuthorize(linking, origin, ctx.tenantId, hasInstallation ? installationId : null);
  }
  if (!code || !stateRaw) return back(origin, { status: "error", reason: "missing_code", provider });

  const state = verifyState(stateRaw);
  // A choose token only lists installs to pick from; it never stands in for OAuth state. A refresh
  // state is accepted only with linking on, and never finishes a connection.
  const refreshing = Boolean(linking) && state?.m === "refresh";
  if (!state || state.t !== ctx.tenantId || state.p !== provider || !(isConnectStep(state.m) || refreshing)) {
    return back(origin, { status: "error", reason: "bad_state", provider });
  }
  if (typeof state.ts !== "number" || Date.now() - state.ts > STATE_MAX_AGE_MS) {
    return back(origin, { status: "error", reason: "state_expired", provider });
  }
  // Bind to the browser that started: the state's nonce must match the cookie from
  // /start, before any code is exchanged. Without it a signed state could be replayed
  // in another admin's browser to attach an attacker's account.
  const cookieNonce = (await cookies()).get(GIT_STATE_COOKIE)?.value ?? "";
  if (!cookieNonce || typeof state.n !== "string" || cookieNonce !== state.n) {
    return back(origin, { status: "error", reason: "bad_state", provider });
  }

  // Back from the authorize page after a change on GitHub: when this person sees the whole install and
  // it has repositories the brand's list doesn't, a card to confirm them. Nothing is written here.
  if (linking && refreshing) {
    const id = state.i;
    if (typeof id !== "number" || !Number.isInteger(id) || id <= 0 || !ctx.userId) {
      return back(origin, { status: "error", reason: "bad_state", provider });
    }
    try {
      const r = await checkRefresh({ code, redirectUri, installationId: id }, linking);
      if (!r.ok) {
        if (r.reason === "held") return back(origin, { status: "ok", provider, updated: "1", held: "1" });
        return back(origin, { status: "error", reason: r.reason, provider });
      }
      const conn = (await getTenantById(ctx.tenantId))?.gitConnections?.github;
      if (conn?.kind !== "app" || conn.installationId !== id) return back(origin, { status: "error", reason: "not_connected", provider });
      // Nothing new: a removal needs no confirming, and drops out of the list on its own.
      if (!addedSince(r.listing, conn.seenRepos).length) return back(origin, { status: "ok", provider, updated: "1" });
      const res = back(origin, { status: "ok", provider, updated: "1", confirm: provider });
      res.cookies.set(GIT_REFRESH_CARD_COOKIE, refreshCardToken(ctx.tenantId, ctx.userId, randomUUID(), id, r.digest), gitRefreshCardCookieOptions(origin));
      return res;
    } catch {
      return back(origin, { status: "error", reason: "exception", provider });
    }
  }

  // Back from the authorize page: list the installs this person may link. Never linked
  // without a click, even with one (decision 9): a crafted link can't attach an install
  // to whichever brand is open.
  if (linking && state.m === "link" && !hasInstallation) {
    try {
      const hint = typeof state.i === "number" ? state.i : null;
      const r = await linkableInstalls({ code, redirectUri }, linking, hint);
      if (!r.ok) return back(origin, { status: "error", reason: r.reason, provider });
      if (!r.whole.length && !r.partial) {
        // Not installed anywhere they can reach yet: on to GitHub's install page.
        const nonce = randomUUID();
        return hopWithNonce(installUrl(linking, connectState(ctx.tenantId, "install", nonce)), nonce, origin);
      }
      // The card even when every install is one they see only part of: it says how many it left
      // out, and Install on another account is the way on.
      const res = back(origin, { choose: provider, provider });
      res.cookies.set(GIT_LINK_CHOICE_COOKIE, chooseToken(ctx.tenantId, randomUUID(), r.whole, r.partial), gitLinkChoiceCookieOptions(origin));
      return res;
    } catch {
      return back(origin, { status: "error", reason: "exception", provider });
    }
  }

  const revokeReplaced = isConnectorRevokeEnabled();
  if (app && hasInstallation) {
    try {
      // With linking on, an install is linked only when the person sees all of it (decision 7), and the
      // very list that check passed is kept as the repositories the brand may read (ADR-0030, 2026-11-30).
      let install: Omit<InstallChoice, "repositorySelection">;
      let seen: GitSeenRepos | undefined;
      if (linking) {
        const v = await verifyLinkableInstall({ code, redirectUri, installationId }, linking);
        if (!v.ok) return back(origin, { status: "error", reason: v.reason, provider });
        install = v.install;
        seen = seenFromListing(v.listing, ctx.userId);
      } else {
        const v = await verifyUserInstallation({ code, installationId, redirectUri }, app);
        if (!v.ok) return back(origin, { status: "error", reason: v.reason, provider });
        install = { installationId, accountLogin: v.accountLogin, accountType: null };
      }
      // Switch now: an older GitHub connection's token is replaced by the installation,
      // and revoked after the save (CONNECTOR_REVOKE_ENABLED). An install is never uninstalled.
      await saveAppConnection(ctx.tenantId, ctx.userId, install, seen);
      return back(origin, { status: "ok", provider });
    } catch {
      return back(origin, { status: "error", reason: "exception", provider });
    }
  }
  // With the read-only app configured, GitHub never falls back to the classic
  // OAuth app (which can also write).
  if (app) return back(origin, { status: "error", reason: "no_installation", provider });

  try {
    const tokRes = await fetch(cfg.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        client_id: cfg.clientId()!,
        client_secret: cfg.clientSecret()!,
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }),
    });
    const tok = (await tokRes.json().catch(() => ({}))) as {
      access_token?: string;
      scope?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!tokRes.ok || !tok.access_token) {
      return back(origin, { status: "error", reason: "token_exchange_failed", provider });
    }
    // If the provider reports granted scopes, ensure the clone scope was actually
    // granted (GitHub org-SSO / fine-grained de-selection) — else the connection
    // looks fine but private clones fail later with a generic error.
    if (tok.scope && !grantedScopes(tok.scope).has(cfg.requiredScope)) {
      return back(origin, { status: "error", reason: "insufficient_scope", provider });
    }

    let accountLogin: string | undefined;
    try {
      const userRes = await fetch(cfg.userApiUrl, {
        headers: {
          Authorization: `Bearer ${tok.access_token}`,
          Accept: "application/json",
          "User-Agent": "Vizzybl-Knowledge",
        },
      });
      const user = (await userRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (typeof user[cfg.loginField] === "string") accountLogin = user[cfg.loginField] as string;
    } catch {
      /* handle is best-effort */
    }

    const repoSelection = isGitRepoSelectionEnabled();
    const prior = repoSelection || revokeReplaced ? await priorConnection(ctx.tenantId, provider) : undefined;
    // A reconnect keeps the repos already chosen; a first connect starts with none.
    const priorRepos = repoSelection ? prior?.repos : undefined;
    const now = Date.now();
    // GitLab access tokens last 2 hours, so keep the refresh token (sealed and bound
    // to this brand) and the expiry; src/lib/integrations/tokenRefresh.ts renews it
    // before each use. Classic GitHub tokens don't expire and are stored as before.
    // The whole connection is rewritten, so a reconnect also clears any reconnect mark.
    const gitlabRefresh =
      provider === "gitlab"
        ? {
            refreshEnc: tok.refresh_token
              ? encryptToken(tok.refresh_token, gitRefreshAad(ctx.tenantId, provider))
              : null,
            expiresAt:
              typeof tok.expires_in === "number" && tok.expires_in > 0
                ? new Date(now + tok.expires_in * 1000).toISOString()
                : null,
          }
        : {};
    await setTenantGitConnection(ctx.tenantId, provider, {
      provider,
      kind: "oauth",
      enc: encryptToken(tok.access_token),
      ...gitlabRefresh,
      accountLogin,
      scope: tok.scope ?? cfg.scope,
      connectedBy: ctx.userId,
      connectedAt: new Date(now).toISOString(),
      ...(repoSelection ? { repos: priorRepos ?? [] } : {}),
    });
    // After the save, best effort (never throws): revoke the token this reconnect
    // replaced, unless the provider handed back the same access or refresh token.
    if (revokeReplaced) {
      await revokeReplacedGitConnection(ctx.tenantId, prior, {
        accessToken: tok.access_token,
        refreshToken: tok.refresh_token ?? null,
      });
    }
    return back(origin, {
      status: "ok",
      provider,
      ...(repoSelection && !priorRepos?.length ? { select: provider } : {}),
    });
  } catch {
    return back(origin, { status: "error", reason: "exception", provider });
  }
}
