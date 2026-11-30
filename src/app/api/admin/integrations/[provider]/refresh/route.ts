import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { integrationsAdmin } from "@/lib/integrations/admin";
import { getTenantById, setTenantGitSeenRepos } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant";
import { githubAppConfig, type GitHubAppConfig } from "@/lib/integrations/githubApp";
import { isGitHubAppLinkEnabled } from "@/lib/integrations/flags";
import { addedSince, listingMatching, readRefreshCard } from "@/lib/integrations/githubAppLink";
import { seenFromListing } from "@/lib/integrations/seenRepos";
import { GIT_REFRESH_CARD_COOKIE, GIT_REFRESH_PATH } from "@/lib/integrations/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Add repositories to this brand?" (GITHUB_APP_LINK_ENABLED, ADR-0030, addendum of 2026-11-30), after an
 * admin who sees a whole install changed it on GitHub. The callback put a signed card in the
 * git_refresh_card cookie: this brand, that admin, a nonce, ten minutes, the install and the digest of the
 * set its check passed. GET shows the card: the brand's name and the repositories it would add, by name.
 * POST, from the card with its nonce, replaces the brand's list with that set, only while the install still
 * has exactly that set (otherwise `choice_expired`) and the brand still holds it (`not_connected`). The
 * cookie is cleared whatever the answer. Admins only, the card's own admin only, behind the origin check.
 * A GET never writes.
 */
async function refreshGate(req: Request, params: Promise<{ provider: string }>) {
  const app = githubAppConfig();
  if ((await params).provider !== "github" || !app || !isGitHubAppLinkEnabled()) {
    return { ok: false as const, response: NextResponse.json({ error: "not_found" }, { status: 404 }) };
  }
  const gate = await integrationsAdmin(req, { adminOnly: true });
  return gate.ok ? { ...gate, app } : gate;
}

/** The answer, with the card's cookie removed. */
function clearing(body: Record<string, unknown>, status = 200): NextResponse {
  const res = NextResponse.json(body, { status });
  res.cookies.delete({ name: GIT_REFRESH_CARD_COOKIE, path: GIT_REFRESH_PATH });
  return res;
}

async function cardCookie(): Promise<string> {
  return (await cookies()).get(GIT_REFRESH_CARD_COOKIE)?.value ?? "";
}

type Card = { installationId: number; digest: string };

/** The brand's connection to the card's install, and the install's repositories while they are the card's set. */
async function cardState(ctx: TenantContext, app: GitHubAppConfig, card: Card) {
  const tenant = await getTenantById(ctx.tenantId);
  const conn = tenant?.gitConnections?.github;
  if (conn?.kind !== "app" || conn.installationId !== card.installationId) return { ok: false as const, response: clearing({ error: "not_connected" }, 409) };
  const m = await listingMatching(card.installationId, card.digest, app);
  if (!m.ok) return { ok: false as const, response: clearing({ error: m.reason }, m.reason === "exception" ? 500 : 400) };
  return { ok: true as const, brand: tenant?.tenantName ?? null, conn, listing: m.listing };
}

export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const gate = await refreshGate(req, params);
  if (!gate.ok) return gate.response;
  const { ctx, app } = gate;
  const card = readRefreshCard(await cardCookie(), ctx.tenantId, ctx.userId);
  if (!card) return clearing({ error: "choice_expired" }, 400);
  try {
    const s = await cardState(ctx, app, card);
    if (!s.ok) return s.response;
    const added = addedSince(s.listing, s.conn.seenRepos).map((r) => ({ fullName: r.fullName, private: r.private }));
    return NextResponse.json({ brand: s.brand, nonce: card.nonce, accountLogin: s.conn.accountLogin ?? null, added });
  } catch {
    return clearing({ error: "exception" }, 500);
  }
}

const ConfirmSchema = z.object({ nonce: z.string().min(1).max(200) }).strict();

export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const gate = await refreshGate(req, params);
  if (!gate.ok) return gate.response;
  const { ctx, app } = gate;
  const parsed = ConfirmSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return clearing({ error: "invalid_input" }, 400);
  // The card the person was shown: a newer card in the cookie, or none, is expired.
  const card = readRefreshCard(await cardCookie(), ctx.tenantId, ctx.userId, { nonce: parsed.data.nonce });
  if (!card) return clearing({ error: "choice_expired" }, 400);
  try {
    const s = await cardState(ctx, app, card);
    if (!s.ok) return s.response;
    const added = addedSince(s.listing, s.conn.seenRepos).length;
    if (!(await setTenantGitSeenRepos(ctx.tenantId, card.installationId, seenFromListing(s.listing, ctx.userId)))) {
      return clearing({ error: "not_connected" }, 409);
    }
    return clearing({ ok: true, added });
  } catch {
    return clearing({ error: "exception" }, 500);
  }
}
