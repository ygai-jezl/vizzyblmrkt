import { previewFromRequest } from "@/lib/carousel/drawApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** How a carousel's slides look while somebody writes them (CAROUSELS_ENABLED, Work task 90). Nothing is saved. */
export const POST = previewFromRequest;
