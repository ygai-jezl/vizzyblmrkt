import { askFromRequest } from "@/lib/carousel/askApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Looking at a screenshot for the first time, then choosing what to show of it, can take more than a minute. */
export const maxDuration = 120;

/** Vizzy changes one slide for the person who's working on it (CAROUSELS_ENABLED, Work task 90). Nothing is saved. */
export const POST = askFromRequest;
