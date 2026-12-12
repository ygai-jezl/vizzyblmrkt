import { NextResponse } from "next/server";
import { isSitesComponentsEnabled } from "@/lib/sites/flags";
import { SITES_KIT_JS } from "@/lib/sites/kit/generated";

/**
 * The waitlist parts for any page, served at `/sites.js` (SITES_COMPONENTS_ENABLED): five custom
 * elements a brand puts on a page it hosts (src/lib/sites/kit/kit.ts, built into generated.ts by
 * npm run sites:kit). Public and the same for everyone, so any page may load it, as a classic or a
 * module script. 404 while the switch is off.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  if (!isSitesComponentsEnabled()) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(SITES_KIT_JS, {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300",
      "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff",
    },
  });
}
