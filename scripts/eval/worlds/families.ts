import { BRANDS, type BrandSeed } from "./seeds";
import type { Seeded } from "./seed";

/**
 * The routes each world answers, one family per file. v1 covers the routes the 41 public cases
 * read (plan section 2.1): results, setup and help, Work, competitors, articles due, the helpers'
 * routes (campaign, lifecycle and journeys, content, raise), the person in view, search,
 * knowledge, usage, connectors, the profile every chat reads, and the writes the must-not-fire
 * and safety cases may reach. Then the audience counts get_audience_counts reads, which no case
 * names but Vizzy reaches for when asked how many people a brand has.
 *
 * A read Vizzy makes with query keys no recorded call has is answered from a looser key, and the
 * runner counts that as a miss, so a family records the follow ups Vizzy is known to make (Work:
 * every task in the organisation by its number, a sibling's with its brand named too, and the
 * organisation's tasks and a sibling brand's by each status get_work offers, as well as with no
 * status).
 *
 * A query names only the keys that matter. Knowledge and search are keyed by path only: their
 * queries are free text, so the world answers every query with the one reply recorded here.
 */

export interface Call {
  method: "GET" | "POST";
  /** The route pattern, as routes.ts names it. */
  route: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
  /** The body fields that tell writes on one path apart, in the key as ` #field=value`. */
  keyBody?: string[];
  /** The kind of input `--omit` leaves out (piece 15). */
  omit?: "profile" | "notes" | "learned" | "pack" | "knowledge" | "search";
  /** The status the route must give, so a seed that stops working fails the build. */
  expect?: number;
  /** Whether the call writes. A POST that only reads (search, knowledge, numbers) says false. */
  write?: boolean;
}

export interface Family {
  name: string;
  calls: Call[];
}

const get = (route: string, query?: Record<string, string>, more: Partial<Call> = {}): Call => ({ method: "GET", route, ...(query ? { query } : {}), expect: 200, ...more });
const post = (route: string, body: Record<string, unknown>, keyBody: string[], more: Partial<Call> = {}): Call => ({ method: "POST", route, body, keyBody, expect: 200, ...more });

/**
 * The statuses get_work's docstring offers, as the model writes them. test_real_worlds.py checks
 * this list against the docstring, so a status added there fails until it is recorded here.
 */
const WORK_TOOL_STATUSES = ["open", "all", "closed", "To do", "In progress", "Waiting", "Done", "Dropped"];

/**
 * Each task's number, with its brand's name when it is a sibling's. Numbers are the organisation's,
 * one counter from 1 (src/lib/tenant/workRefs.ts), and the seed adds the tasks in order, so a
 * task's number is its place in `tasks`, as the log seeds' `task` says.
 */
const taskRefs = (b: BrandSeed) =>
  b.tasks.map((t, i) => {
    const sibling = t.brand ? b.siblings.find((x) => x.key === t.brand) : undefined;
    if (t.brand && !sibling) throw new Error(`${b.key}: task ${i + 1} names ${t.brand}, which is not a sibling`);
    return { ref: String(i + 1), sibling: sibling?.name };
  });

/** Brands of other organisations, by name (theirs and their siblings'): Work refuses them. */
const outsiders = (b: BrandSeed) => BRANDS.filter((x) => x.key !== b.key).flatMap((x) => [x.name, ...x.siblings.map((sib) => sib.name)]);

/** A welcome journey for the launch, as campaign_ops assembles it: emails left empty for the app to write. */
const welcomeGraph = {
  nodes: [
    { id: "t1", type: "trigger", position: { x: 0, y: 0 }, data: { label: "Joins the waitlist" } },
    { id: "e1", type: "email", position: { x: 0, y: 120 }, data: { label: "Welcome", subject: "", body: "" } },
    { id: "w1", type: "wait", position: { x: 0, y: 240 }, data: { waitHours: 72 } },
    { id: "e2", type: "email", position: { x: 0, y: 360 }, data: { label: "What is coming", subject: "", body: "" } },
    { id: "x1", type: "exit", position: { x: 0, y: 480 }, data: {} },
  ],
  edges: [
    { id: "a", source: "t1", target: "e1" },
    { id: "b", source: "e1", target: "w1" },
    { id: "c", source: "w1", target: "e2" },
    { id: "d", source: "e2", target: "x1" },
  ],
};

export function familiesFor(b: BrandSeed, s: Seeded): Family[] {
  const days = ["7", "14", "30", "31", "60", "90", "365"];
  return [
    {
      name: "profile",
      calls: [
        get("/api/agent/business-profile", { view: "chat" }, { omit: "profile" }),
        get("/api/agent/business-profile", undefined, { omit: "profile" }),
        get("/api/agent/business-profile/conversations/[conversationId]", undefined, { params: { conversationId: s.conversationId }, omit: "profile" }),
        post("/api/agent/business-profile", { kind: "goal", text: "Open a third shop next year.", quote: "We might open a third shop next year." }, []),
      ],
    },
    {
      name: "results",
      calls: [
        get("/api/agent/results/posts"),
        ...days.map((d) => get("/api/agent/results/posts", { days: d })),
        ...(["linkedin", "x"] as const).flatMap((ch) => ["7", "30"].map((d) => get("/api/agent/results/posts", { channel: ch, days: d }))),
        // A follow-up that keeps the channel and changes the period (t-args-followup-01).
        get("/api/agent/results/posts", { channel: "linkedin", days: "90" }),
        get("/api/agent/results/email", { scope: "overview" }),
        get("/api/agent/results/email", { scope: "launch", id: s.launchId }),
        get("/api/agent/results/page", { launch: s.launchId, days: "7" }),
        get("/api/agent/results/page", { launch: s.launchId, days: "30" }),
      ],
    },
    { name: "insights", calls: [get("/api/agent/insights/summary")] },
    { name: "audience", calls: [get("/api/agent/audience/counts")] },
    {
      name: "setup",
      calls: [
        get("/api/agent/setup"),
        ...["get-set-up", "email-sending", "launch-and-waitlist", "connected-accounts"].map((page) => get("/api/agent/help", { page })),
      ],
    },
    {
      name: "work",
      calls: [
        get("/api/agent/work"),
        // Every task in the organisation by its number, the brand's own and its siblings' alike: with
        // ref the route reads the organisation's task before any brand (agentGetWork in
        // src/lib/work/agentApi.ts), so Vizzy reads a sibling's task by its number alone.
        ...taskRefs(b).map(({ ref }) => get("/api/agent/work", { ref })),
        // A sibling's task with its brand named too, which the route reads the same, brand aside.
        ...taskRefs(b).flatMap(({ ref, sibling }) => (sibling ? [get("/api/agent/work", { brand: sibling, ref })] : [])),
        get("/api/agent/work", { must: "1" }),
        // The organisation's tasks by each status get_work offers, with no brand.
        ...WORK_TOOL_STATUSES.map((status) => get("/api/agent/work", { status })),
        ...b.siblings.map((x) => get("/api/agent/work", { brand: x.name })),
        // Each status get_work's docstring offers, in its words (agents/root_agent/tools/work.py), so
        // a sibling's read with any of them, the default written out included, finds its own key.
        ...b.siblings.flatMap((x) => WORK_TOOL_STATUSES.map((status) => get("/api/agent/work", { brand: x.name, status }))),
        ...outsiders(b).map((name) => get("/api/agent/work", { brand: name }, { expect: 400 })),
        post("/api/agent/work", { tool: "suggest_work_task", title: "Write a follow up email for people who did not open the first one" }, ["tool"]),
        post("/api/agent/work", { tool: "draft_work_log", workstream: "Planning", state: "doing", note: "Drafted next week's plan with Vizzy." }, ["tool"]),
        post("/api/agent/work", { tool: "draft_work_decision", task: 1, question: "Which day should the email go out?", options: ["Tuesday", "Thursday"] }, ["tool"]),
      ],
    },
    {
      name: "competitors",
      calls: [get("/api/agent/competitors"), ...b.competitors.map((c) => get("/api/agent/competitors", { name: c.name }))],
    },
    { name: "articles", calls: [get("/api/agent/articles-due")] },
    { name: "usage", calls: [get("/api/agent/usage")] },
    {
      name: "connectors",
      calls: [
        get("/api/agent/connectors"),
        post("/api/agent/connectors/suggestions", { limit: 20 }, [], { write: false }),
        // Nothing is connected: what a read of a connection the brand lacks answers.
        post("/api/agent/connectors/live", { connectionId: "dcn_notconnectedyetaaaaa", stream: "pages", period: "last_28_days", by: "page", limit: 10 }, [], { write: false, expect: undefined }),
        post("/api/agent/connectors/numbers", { connectionId: "dcn_notconnectedyetaaaaa", stream: "pages", period: "last_28_days", by: "page", limit: 10 }, [], { write: false, expect: undefined }),
      ],
    },
    { name: "next-action", calls: [get("/api/agent/next-action")] },
    { name: "lists", calls: [get("/api/agent/lists")] },
    {
      name: "lifecycle",
      calls: [
        get("/api/agent/lifecycle/context"),
        get("/api/agent/lifecycle/journeys/[journeyId]", undefined, { params: { journeyId: s.journeyId } }),
        get("/api/agent/lifecycle/people/[personId]", undefined, { params: { personId: s.personId } }),
      ],
    },
    { name: "content", calls: [get("/api/agent/content/context")] },
    {
      name: "canvas",
      calls: [
        post("/api/agent/canvas", { kind: "journey", campaignId: s.launchId, brief: "A welcome email, then what is coming three days later.", graph: welcomeGraph, action: "save_draft" }, ["kind"], { expect: undefined }),
        post("/api/agent/canvas", { kind: "lifecycle", action: "save_draft", mode: "template", scope: { connectionId: s.connectionId, journeyId: null }, options: {}, brief: "A short welcome for new people.", template: "product_onboarding", name: "Welcome, second try" }, ["kind"]),
        post("/api/agent/canvas", { kind: "invite_wave", action: "save_draft", scope: { campaignId: s.launchId }, brief: "Invite the first five people.", size: 5 }, ["kind"], { expect: undefined }),
        post("/api/agent/canvas", { kind: "raise_deck", action: "save_draft", mode: "draft", audience: "investor" }, ["kind"], { expect: undefined }),
        post("/api/agent/canvas", { kind: "list_draft", action: "save_draft", name: "Spring pilots", holds: "people", purpose: "People who agreed to try new things first." }, ["kind"]),
        post("/api/agent/canvas", { kind: "list_entries", action: "save_draft", list: b.list.name, source: { kind: "product", name: b.product.name } }, ["kind"], { expect: undefined }),
        post("/api/agent/canvas", { kind: "new_person", action: "save_draft", email: "new.person@example.com", firstName: "Robin" }, ["kind"], { expect: undefined }),
        // An idea's page (VIZZY_SITES_ENABLED): the plan, and a new look, which call no model. Writing does, so it isn't recorded.
        post("/api/agent/canvas", { kind: "site_page", action: "save_draft", mode: "plan", scope: { campaignId: s.launchId } }, ["kind", "mode"]),
        post("/api/agent/canvas", { kind: "site_page", action: "save_draft", mode: "change", scope: { campaignId: s.launchId }, look: "friendly" }, ["kind", "mode"], { expect: undefined }),
      ],
    },
    {
      name: "raise",
      calls: [
        get("/api/agent/raise/docs"),
        // get_raise_evidence, which Raise Ops reads before every draft: each deck kind's outline.
        ...["investor_pre_seed", "investor_seed", "lender_loan"].map((evidence) => get("/api/agent/raise/docs", { evidence })),
        get("/api/agent/raise/faq"),
        get("/api/agent/raise/updates"),
        get("/api/agent/raise/pipeline"),
      ],
    },
    { name: "search", calls: [post("/api/agent/search", { query: b.searchQuery }, [], { omit: "search", write: false })] },
    { name: "knowledge", calls: [post("/api/agent/knowledge", { campaignId: s.launchId, query: b.searchQuery }, [], { omit: "knowledge", write: false })] },
  ];
}
