import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { integrationsAdmin } from "@/lib/integrations/admin";
import { getTenantById } from "@/lib/tenant";
import { githubAppConfig } from "@/lib/integrations/githubApp";
import { isGitHubAppLinkEnabled } from "@/lib/integrations/flags";
import { readChooseToken, saveAppConnection, seenForLink } from "@/lib/integrations/githubAppLink";
import { GIT_LINK_CHOICE_COOKIE, GIT_LINK_PATH } from "@/lib/integrations/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Which GitHub account?" (GITHUB_APP_LINK_ENABLED, ADR-0030), the step after GitHub confirms
 * who is connecting. GET lists the installs the callback put in the git_link_choice cookie
 * (signed for this brand, ten minutes, never in the address) with the brand's name, so the card
 * can say which brand it links, and how many installs were left out because the person sees only
 * part of them. POST saves the one picked: only an install in that cookie, from the card with its
 * nonce, and the cookie is cleared whatever the answer. Admins only. The save keeps the repositories the
 * install has now as the ones the brand may read (ADR-0030, addendum of 2026-11-30), only while it
 * covers as many as the whole-install check counted; otherwise the person starts again.
 */
async function linkGate(req: Request, params: Promise<{ provider: string }>) {
  const app = githubAppConfig();
  if ((await params).provider !== "github" || !app || !isGitHubAppLinkEnabled()) {
    return { ok: false as const, response: NextResponse.json({ error: "not_found" }, { status: 404 }) };
  }
  const gate = await integrationsAdmin(req, { adminOnly: true });
  return gate.ok ? { ...gate, app } : gate;
}

/** The answer, with the choice cookie removed. */
function clearing(body: Record<string, unknown>, status = 200): NextResponse {
  const res = NextResponse.json(body, { status });
  res.cookies.delete({ name: GIT_LINK_CHOICE_COOKIE, path: GIT_LINK_PATH });
  return res;
}

async function choiceCookie(): Promise<string> {
  return (await cookies()).get(GIT_LINK_CHOICE_COOKIE)?.value ?? "";
}

export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const gate = await linkGate(req, params);
  if (!gate.ok) return gate.response;
  const { ctx } = gate;
  const read = readChooseToken(await choiceCookie(), ctx.tenantId);
  if (!read) return clearing({ error: "choice_expired" }, 400);
  const brand = (await getTenantById(ctx.tenantId))?.tenantName ?? null;
  return NextResponse.json({ brand, nonce: read.nonce, choices: read.choices, partial: read.partial });
}

const PickSchema = z.object({ installationId: z.number().int().positive(), nonce: z.string().min(1).max(200) }).strict();

export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const gate = await linkGate(req, params);
  if (!gate.ok) return gate.response;
  const { ctx, app } = gate;
  const parsed = PickSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return clearing({ error: "invalid_input" }, 400);
  // The card the person was shown: a newer list in the cookie, or none, is expired.
  const read = readChooseToken(await choiceCookie(), ctx.tenantId, { nonce: parsed.data.nonce });
  if (!read) return clearing({ error: "choice_expired" }, 400);
  const pick = read.choices.find((c) => c.installationId === parsed.data.installationId);
  if (!pick) return clearing({ error: "not_a_choice" }, 400);
  try {
    const kept = await seenForLink(pick, app, ctx.userId);
    if (!kept.ok) return kept.reason === "exception" ? clearing({ error: "exception" }, 500) : clearing({ error: kept.reason }, 400);
    await saveAppConnection(ctx.tenantId, ctx.userId, pick, kept.seen);
  } catch {
    return clearing({ error: "exception" }, 500);
  }
  return clearing({ ok: true, accountLogin: pick.accountLogin });
}
