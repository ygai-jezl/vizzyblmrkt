import { handleCheckPageAddress } from "@/lib/sites/pageAddressAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Check a page address's tag on its home page now. */
export async function POST(req: Request) {
  return handleCheckPageAddress(req);
}
