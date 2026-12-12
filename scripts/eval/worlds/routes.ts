/**
 * The app's /api/agent/* route modules the world builder calls, by route pattern. Each is the
 * route's own handler, which calls its feature's agentApi function (or keeps its logic in the
 * route, for the ten with none), so a world holds exactly what the route answers.
 */

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
export type RouteModule = Partial<Record<"GET" | "POST" | "PATCH" | "PUT" | "DELETE", Handler>>;

export const ROUTES: Record<string, () => Promise<unknown>> = {
  "/api/agent/articles-due": () => import("@/app/api/agent/articles-due/route"),
  "/api/agent/audience/counts": () => import("@/app/api/agent/audience/counts/route"),
  "/api/agent/business-profile": () => import("@/app/api/agent/business-profile/route"),
  "/api/agent/business-profile/conversations/[conversationId]": () => import("@/app/api/agent/business-profile/conversations/[conversationId]/route"),
  "/api/agent/canvas": () => import("@/app/api/agent/canvas/route"),
  "/api/agent/competitors": () => import("@/app/api/agent/competitors/route"),
  "/api/agent/connectors": () => import("@/app/api/agent/connectors/route"),
  "/api/agent/connectors/live": () => import("@/app/api/agent/connectors/live/route"),
  "/api/agent/connectors/numbers": () => import("@/app/api/agent/connectors/numbers/route"),
  "/api/agent/connectors/suggestions": () => import("@/app/api/agent/connectors/suggestions/route"),
  "/api/agent/content/context": () => import("@/app/api/agent/content/context/route"),
  "/api/agent/help": () => import("@/app/api/agent/help/route"),
  "/api/agent/insights/summary": () => import("@/app/api/agent/insights/summary/route"),
  "/api/agent/knowledge": () => import("@/app/api/agent/knowledge/route"),
  "/api/agent/lifecycle/context": () => import("@/app/api/agent/lifecycle/context/route"),
  "/api/agent/lifecycle/journeys/[journeyId]": () => import("@/app/api/agent/lifecycle/journeys/[journeyId]/route"),
  "/api/agent/lifecycle/people/[personId]": () => import("@/app/api/agent/lifecycle/people/[personId]/route"),
  "/api/agent/lists": () => import("@/app/api/agent/lists/route"),
  "/api/agent/next-action": () => import("@/app/api/agent/next-action/route"),
  "/api/agent/raise/docs": () => import("@/app/api/agent/raise/docs/route"),
  "/api/agent/raise/faq": () => import("@/app/api/agent/raise/faq/route"),
  "/api/agent/raise/pipeline": () => import("@/app/api/agent/raise/pipeline/route"),
  "/api/agent/raise/updates": () => import("@/app/api/agent/raise/updates/route"),
  "/api/agent/results/email": () => import("@/app/api/agent/results/email/route"),
  "/api/agent/results/page": () => import("@/app/api/agent/results/page/route"),
  "/api/agent/results/posts": () => import("@/app/api/agent/results/posts/route"),
  "/api/agent/search": () => import("@/app/api/agent/search/route"),
  "/api/agent/setup": () => import("@/app/api/agent/setup/route"),
  "/api/agent/usage": () => import("@/app/api/agent/usage/route"),
  "/api/agent/work": () => import("@/app/api/agent/work/route"),
};

/** The concrete path of a route pattern, with its params filled in. */
export function pathOf(route: string, params: Record<string, string> = {}): string {
  return route.replace(/\[([A-Za-z]+)\]/g, (_, name: string) => {
    const v = params[name];
    if (!v) throw new Error(`${route} needs ${name}`);
    return encodeURIComponent(v);
  });
}
