import { handleTakeSiteAddress } from "@/lib/sites/built/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Give the brand the name it picked for its own address (SITES_HOSTING_ENABLED). */
export async function POST(req: Request) {
  return handleTakeSiteAddress(req);
}
