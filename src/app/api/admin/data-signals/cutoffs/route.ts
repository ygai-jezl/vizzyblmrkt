import { answerCutoffRoute, cutoffBackRoute } from "@/lib/connectors/signals/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * How big a number a suggestion from Search Console needs, for this brand
 * (SIGNAL_CUTOFF_LEARNING_ENABLED, Work task 53): admins only, same origin. POST answers Review's
 * offer, with body { rule, from, to, answer: "use" | "keep" }. DELETE puts YouGrow's own number
 * back from Connected, with body { rule, now }. Either answers 409 when the numbers have moved.
 */
export const POST = (req: Request) => answerCutoffRoute(req);
export const DELETE = (req: Request) => cutoffBackRoute(req);
