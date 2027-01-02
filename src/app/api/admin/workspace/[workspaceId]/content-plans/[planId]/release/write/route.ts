import { writeFromRequest } from "@/lib/pressReleases/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Has the AI write a press release from its news (PRESS_RELEASES_ENABLED, Work task 116). */
export const POST = writeFromRequest;
