import { removeContactFromRequest, saveContactFromRequest } from "@/lib/pressReleases/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The brand's press contact, which every copy of its press releases ends with (PRESS_RELEASES_ENABLED, Work task 116). */
export const PUT = saveContactFromRequest;
export const DELETE = removeContactFromRequest;
