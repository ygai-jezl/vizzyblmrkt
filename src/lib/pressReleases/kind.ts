import type { ContentGraph, ContentNode, ContentPlan } from "@/lib/types/contentPlan";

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

/** Its piece always has this id, so laying the workflow out twice can't make two. */
export const RELEASE_PIECE = "hub_release";

/**
 * The whole workflow: the one piece, with nothing written yet. Its brief is the news as somebody put
 * it in Create, or the workflow's name when they gave no angle. Its page shows that and asks for the
 * rest before anything is written. `byAgent`: an AI put the news down, Vizzy or Suggest an angle. No
 * model is asked, and no template fits one.
 */
export const releaseGraph = ({ name, spark, byAgent }: { name: string; spark: string; byAgent?: boolean }): ContentGraph => ({
  nodes: [
    {
      id: RELEASE_PIECE,
      type: "hub",
      channel: PRESS_RELEASE_CHANNEL,
      blockType: "full-post",
      role: PRESS_RELEASE,
      position: { x: 0, y: 0 },
      brief: (spark.trim() || name.trim()).slice(0, 2000),
      body: "",
      placeholderValues: {},
      status: "empty",
      warnings: [],
      subjectVariants: [],
      ...(byAgent && { newsBy: "agent" as const }),
    },
  ],
  edges: [],
});

/**
 * What the release is about, as somebody put it. All of it is kept as the workflow's angle, and its
 * piece's brief holds the start of it, for everything else that reads briefs. A workflow made with no
 * angle has only its name.
 */
export function newsOf(plan: Pick<ContentPlan, "scope">, node: Pick<ContentNode, "brief">): string {
  const all = plan.scope.spark.trim();
  const brief = node.brief?.trim() ?? "";
  return all.startsWith(brief) ? all : brief;
}

/** The news where a person wrote it. An AI may have got a number or a quote wrong, or thought of one, so what it put down vouches for neither. */
export const ownNews = (plan: Pick<ContentPlan, "scope">, node: Pick<ContentNode, "brief" | "newsBy">): string => (node.newsBy === "agent" ? "" : newsOf(plan, node));

/** Whether this is the release itself. */
export const isRelease = (plan: Made, node: Pick<ContentNode, "type">): boolean => isReleasePlan(plan) && node.type === "hub";
