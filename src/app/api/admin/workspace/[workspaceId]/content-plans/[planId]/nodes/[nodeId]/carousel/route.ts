import { readFromRequest, saveFromRequest } from "@/lib/carousel/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A LinkedIn post's carousel (CAROUSELS_ENABLED, Work task 90). */
export const GET = readFromRequest;
export const PUT = saveFromRequest;
