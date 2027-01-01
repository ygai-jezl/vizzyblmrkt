import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";

/**
 * A press release (PRESS_RELEASES_ENABLED, Work task 116): a workflow that is one release, with
 * nothing around it. The release takes the hub's place, as a LinkedIn post on its own does, so the
 * drafts list, Review and search meet it there. Pure and client-safe.
 */

/**
 * What its piece and its workflow are kept under. It isn't one of CHANNELS (src/lib/content/channels.ts):
 * nobody posts or schedules to it, so no list of channels may offer it.
 */
export const PRESS_RELEASE_CHANNEL = "press_release" as const;

/** What it is called in lists, in Create and on its page. */
export const PRESS_RELEASE = "Press release";

type Made = { topology?: Pick<ContentPlan["topology"], "hubChannel"> | null };

/** Whether the workflow was made as a press release. It stays one: its channel is the server's to keep. */
export const isReleasePlan = (plan: Made): boolean => plan.topology?.hubChannel === PRESS_RELEASE_CHANNEL;

/** Whether this is the release itself. */
export const isRelease = (plan: Made, node: Pick<ContentNode, "type">): boolean => isReleasePlan(plan) && node.type === "hub";
