import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";

/**
 * A LinkedIn post that stands on its own (CAROUSELS_ENABLED, Work task 90): a workflow that is one
 * post, with no newsletter or article behind it. The post takes the hub's place, so approving it,
 * Review and the calendar work as they do for any hub. It is written as a post, though: short, and
 * never as a piece that other posts point to. Pure and client-safe.
 */

type Made = { topology?: Pick<ContentPlan["topology"], "hubChannel"> | null };

/** What the post is called on the canvas and in lists. */
export const OWN_POST = "LinkedIn post";

/** Channels whose pieces have a writer of their own: a post moved to one of these is written as that. */
const WHOLE_PIECES: ReadonlySet<string> = new Set(["newsletter", "blog", "ebook"]);

/** Whether the workflow was made as one post. */
export const isPostPlan = (plan: Made): boolean => plan.topology?.hubChannel === "linkedin";

/**
 * Whether this is that post. A hub someone moved to LinkedIn in any other workflow isn't: it still
 * has posts that point to it, and is written as it always was.
 */
export const isOwnPost = (plan: Made, node: Pick<ContentNode, "type" | "channel">): boolean =>
  isPostPlan(plan) && node.type === "hub" && !WHOLE_PIECES.has(node.channel);
