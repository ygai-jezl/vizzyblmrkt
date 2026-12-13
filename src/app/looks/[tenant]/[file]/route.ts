import { serveLook } from "@/lib/looks/publicLink";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The brand's look for any page (SITES_LOOKS_ENABLED): /looks/<brand id>/look.css and
 * /looks/<brand id>/look.tokens.json. Public, a change shows within 5 minutes, open to any site. See
 * src/lib/looks/publicLink.ts.
 */
export async function GET(req: Request, { params }: { params: Promise<{ tenant: string; file: string }> }) {
  const { tenant, file } = await params;
  return serveLook(req, tenant, file);
}
