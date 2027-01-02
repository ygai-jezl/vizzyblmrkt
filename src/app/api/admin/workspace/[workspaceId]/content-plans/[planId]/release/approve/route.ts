import { approveFromRequest } from "@/lib/pressReleases/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** An admin's approval of a press release, and taking it back (PRESS_RELEASES_ENABLED, Work task 116). */
export const POST = approveFromRequest;
