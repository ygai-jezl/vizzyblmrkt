import { filesFromRequest } from "@/lib/carousel/drawApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The longest carousel is 20 slides, a second or two each. */
export const maxDuration = 120;

/** The PDF and the pictures of a LinkedIn post's carousel (CAROUSELS_ENABLED, Work task 90). */
export const POST = filesFromRequest;
