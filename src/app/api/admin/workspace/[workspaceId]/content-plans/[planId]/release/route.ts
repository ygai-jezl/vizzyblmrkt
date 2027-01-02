import { readFromRequest, saveFromRequest } from "@/lib/pressReleases/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A press release's parts (PRESS_RELEASES_ENABLED, Work task 116). */
export const GET = readFromRequest;
export const PUT = saveFromRequest;
