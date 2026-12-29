import { domainToASCII } from "node:url";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isValidDomain } from "@/lib/admin/senderConfig";
import { doorRefusal } from "@/lib/auth/doorRefusal";
import { destroySession, startBrand } from "@/lib/auth/session";
import { clientIp } from "@/lib/http/clientIp";
import { readRequestTextCapped } from "@/lib/http/readBody";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { BRAND_NAME_MAX, isBrandName } from "@/lib/signupLinks/brandName";
import { brandRegions, isRateLimited, type RateLimitConfig } from "@/lib/tenant";
import { normalizeDomain } from "@/lib/tenant/tenantId";
import { Region } from "@/lib/types/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Per visitor. A founder needs one or two; a room of them behind one address, as many as there are places on a link. */
const START_LIMIT: RateLimitConfig = { prefix: "start-brand-ip", burstLimit: 60, hourlyLimit: 200 };

/** An ID token is a couple of kilobytes; nothing here needs more. */
const MAX_BODY_BYTES = 16_384;

const Body = z
  .object({
    idToken: z.string().min(1).max(10_000),
    signupLink: z.string().min(1).max(200),
    name: z.string().trim().max(BRAND_NAME_MAX).refine(isBrandName),
    website: z.string().trim().max(300).optional(),
    region: Region,
  })
  .strict();

function parsed(text: string | null): z.infer<typeof Body> | null {
  try {
    const body = Body.safeParse(JSON.parse(text ?? ""));
    return body.success ? body.data : null;
  } catch {
    return null;
  }
}

/** A website as the brand keeps it, its host alone: "" for none, and null for what isn't one. */
function hostOf(website: string): string | null {
  const typed = normalizeDomain(website);
  if (!typed) return website ? null : "";
  const host = domainToASCII(typed);
  return isValidDomain(host) ? host : null;
}

/**
 * Name your brand (Work task 81): make the brand a newcomer named with a sign-up link. Nobody is signed
 * in by it. The browser asks the door next (POST /api/auth/session), which finds the brand.
 *
 * Body: `{ idToken, signupLink, name, website?, region }`, `signupLink` being what the link's address
 * ends with. Same-origin requests only.
 *  - 200 { ok: true } once they have a brand, also when they had one already: nothing more is made
 *  - 400 { error: "invalid_input" | "invalid_website" | "invalid_region" }
 *  - 401 { error: "invalid_id_token" }, and every way the door says no (src/lib/auth/doorRefusal.ts),
 *    such as 403 link_closed when the last place went while they typed
 *  - 429 { error: "rate_limited" }
 *  - 503 { error: "brand_not_made" } when it couldn't be made: nothing is left behind, try again
 */
export async function POST(req: Request) {
  const elsewhere = sameOriginGuard(req);
  if (elsewhere) return elsewhere;
  if (await isRateLimited(clientIp(req.headers), START_LIMIT)) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const body = parsed(await readRequestTextCapped(req, MAX_BODY_BYTES));
  if (!body) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const rootDomain = hostOf(body.website ?? "");
  if (rootDomain === null) return NextResponse.json({ error: "invalid_website" }, { status: 400 });
  const regions = await brandRegions().catch(() => null);
  if (!regions) return NextResponse.json({ error: "brand_not_made" }, { status: 503 });
  if (!regions.includes(body.region)) return NextResponse.json({ error: "invalid_region" }, { status: 400 });

  let made: Awaited<ReturnType<typeof startBrand>>;
  try {
    made = await startBrand(body.idToken, body.signupLink, { name: body.name, rootDomain, region: body.region });
  } catch {
    return NextResponse.json({ error: "invalid_id_token" }, { status: 401 });
  }
  if (typeof made === "object") {
    await destroySession();
    return NextResponse.json({ error: "brand_stopped", brand: made.stoppedBrand }, { status: 403 });
  }
  switch (made) {
    case "made":
    // They have one, made here before or on the admin list: the door lets them in.
    case "ready":
    case "needs_refresh":
      return NextResponse.json({ ok: true });
    case "not_made":
    // Never answered: startBrand makes the brand instead.
    case "name_your_brand":
      return NextResponse.json({ error: "brand_not_made" }, { status: 503 });
    default:
      return doorRefusal(made);
  }
}
