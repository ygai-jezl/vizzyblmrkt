import { NextResponse } from "next/server";
import { integrationsAdmin } from "@/lib/integrations/admin";
import { getTenantById } from "@/lib/tenant";
import { PROVIDERS, isProviderConfigured, type GitProvider } from "@/lib/integrations/providers";
import { isGitCryptoConfigured } from "@/lib/integrations/crypto";
import { githubAppConfig, manageUrlFor } from "@/lib/integrations/githubApp";
import { isGitRepoSelectionEnabled } from "@/lib/integrations/repos";
import { gitNeedsReconnect, socialNeedsReconnect } from "@/lib/integrations/reconnect";
import type { GitConnection } from "@/lib/types/tenant";
import { isXConfigured } from "@/lib/social/x/oauth";
import { isLinkedInConfigured, isLinkedInCMConfigured } from "@/lib/social/linkedin/oauth";
import { isSocialCryptoConfigured } from "@/lib/social/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Per-provider git connection status for the current tenant (never the token). Members can read it. */
export async function GET(req: Request) {
  const gate = await integrationsAdmin(req, { adminOnly: false });
  if (!gate.ok) return gate.response;
  const { ctx } = gate;

  const tenant = await getTenantById(ctx.tenantId);
  const conns = (tenant?.gitConnections ?? {}) as Partial<Record<GitProvider, GitConnection>>;
  const cryptoOk = isGitCryptoConfigured();
  const app = githubAppConfig();
  const githubApp = Boolean(app);
  const repoSelection = isGitRepoSelectionEnabled();
  const nowMs = Date.now();
  // The install's own settings page when we know its account (manageUrlFor), else GitHub's app page.
  const gh = conns.github;
  const githubManageUrl = app && gh?.kind === "app" ? await manageUrlFor(gh, app) : null;

  const providers: Record<string, unknown> = {};
  (Object.keys(PROVIDERS) as GitProvider[]).forEach((p) => {
    const c = conns[p];
    const appMode = p === "github" && githubApp;
    providers[p] = {
      label: PROVIDERS[p].label,
      configured: appMode || (isProviderConfigured(p) && cryptoOk),
      connected: Boolean(c),
      accountLogin: c?.accountLogin ?? null,
      connectedAt: c?.connectedAt ?? null,
      // Marked by a refused refresh or a rejected token, or an older GitLab connection.
      needsReconnect: gitNeedsReconnect(c, nowMs),
      // GitLab's read_repository scope and the GitHub App are read-only; classic GitHub OAuth isn't.
      readOnly: p === "gitlab" || c?.kind === "app",
      // A classic GitHub connection can be replaced with the read-only app.
      upgradeAvailable: appMode && Boolean(c) && c?.kind !== "app",
      appInstall: appMode,
      manageUrl: appMode ? githubManageUrl : null,
      // Repo selection: null = legacy "any repo"; otherwise the chosen repos. A GitHub
      // App connection's repos are chosen on GitHub's install screen instead.
      ...(repoSelection && c?.kind !== "app"
        ? {
            repoSelection: true,
            selectedRepos: c?.repos ? c.repos.map((r) => ({ fullPath: r.fullPath, webUrl: r.webUrl })) : null,
          }
        : {}),
    };
  });
  // Social (Distribute publishing) connections — X + LinkedIn; IG later.
  const x = tenant?.socialConnections?.x;
  providers.x = {
    label: "X (Twitter)",
    configured: isXConfigured() && isSocialCryptoConfigured(),
    connected: Boolean(x),
    accountLogin: x?.handle ?? null,
    connectedAt: x?.connectedAt ?? null,
    needsReconnect: socialNeedsReconnect(x, nowMs),
  };
  const li = tenant?.socialConnections?.linkedin;
  providers.linkedin = {
    label: "LinkedIn",
    configured: isLinkedInConfigured() && isSocialCryptoConfigured(),
    connected: Boolean(li),
    accountLogin: li?.handle ?? null,
    connectedAt: li?.connectedAt ?? null,
    needsReconnect: socialNeedsReconnect(li, nowMs),
  };
  const liOrg = tenant?.socialConnections?.linkedin_org;
  providers.linkedin_org = {
    label: "LinkedIn Pages",
    configured: isLinkedInCMConfigured() && isSocialCryptoConfigured(),
    connected: Boolean(liOrg),
    accountLogin: liOrg?.orgs?.length ? `${liOrg.orgs.length} page(s)` : null,
    connectedAt: liOrg?.connectedAt ?? null,
    needsReconnect: socialNeedsReconnect(liOrg, nowMs),
  };
  // Members can look, only admins connect: the panel hides what a member can't use.
  return NextResponse.json({ providers, canEdit: ctx.role === "admin" });
}
