import { handleAddPageAddress, handleListPageAddresses, handleRemovePageAddress } from "@/lib/sites/pageAddressAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The brand's page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED). */
export async function GET(req: Request) {
  return handleListPageAddresses(req);
}

/** Add a page address. */
export async function POST(req: Request) {
  return handleAddPageAddress(req);
}

/** Remove a page address. */
export async function DELETE(req: Request) {
  return handleRemovePageAddress(req);
}
