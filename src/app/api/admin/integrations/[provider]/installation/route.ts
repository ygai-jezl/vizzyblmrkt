import { NextResponse } from "next/server";
import { integrationsAdmin } from "@/lib/integrations/admin";
import { getTenantById } from "@/lib/tenant";
import { githubAppConfig, listInstallationRepos, manageInstallationUrl, manageUrlFor } from "@/lib/integrations/githubApp";
import { isGitHubAppLinkEnabled } from "@/lib/integrations/flags";
import { freshInstallAccount } from "@/lib/integrations/githubAppLink";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The account's GitHub connection, for the places a customer picks repos (Learn
 * from repo, knowledge sources): how it's connected, and — for the read-only
 * GitHub App — exactly the repositories they chose on GitHub, plus the link to
 * change that choice: the install's own settings page when its account is known
 * (manageUrlFor), else GitHub's page for the app. Never a token. With linking on, the
 * install's account is asked of GitHub beside its repositories (no extra wait) and kept
 * on the connection when it changed, so an organisation renamed on GitHub doesn't leave
 * a manage link that 404s.
 */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  // Members can read this too: it shows what's connected, never a token.
  const gate = await integrationsAdmin(req, { adminOnly: false });
  if (!gate.ok) return gate.response;
  const { ctx } = gate;
  if ((await params).provider !== "github") return NextResponse.json({ error: "not_found" }, { status: 404 });

  const app = githubAppConfig();
  if (!app) return NextResponse.json({ mode: "oauth" });
  const conn = (await getTenantById(ctx.tenantId))?.gitConnections?.github;
  const manageUrl = manageInstallationUrl(app);
  if (!conn) return NextResponse.json({ mode: "app", connected: false, manageUrl });
  if (conn.kind !== "app" || !conn.installationId) {
    // A classic (read/write) connection from before the app — offer the switch.
    return NextResponse.json({ mode: "app", connected: true, legacy: true, accountLogin: conn.accountLogin ?? null, manageUrl });
  }
  try {
    const [{ repos, truncated }, fresh] = await Promise.all([
      listInstallationRepos(conn.installationId, app),
      isGitHubAppLinkEnabled() ? freshInstallAccount(ctx.tenantId, conn, app) : null,
    ]);
    return NextResponse.json({
      mode: "app",
      connected: true,
      accountLogin: fresh?.accountLogin ?? conn.accountLogin ?? null,
      manageUrl: manageUrlFor(conn, app, fresh),
      repos,
      truncated,
    });
  } catch {
    // Most often the customer uninstalled the app on GitHub.
    return NextResponse.json({ mode: "app", connected: true, accountLogin: conn.accountLogin ?? null, manageUrl, repos: [], error: "installation_unavailable" });
  }
}
