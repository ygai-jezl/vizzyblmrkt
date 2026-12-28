import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TenantCollection } from "@/lib/tenant/repository";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ContentPlanSchema } from "@/lib/types/contentPlan";
import { nameLinkCodes } from "./names";
import { linkCode } from "./tag";
import { LINK_TAGS_WORDS as W } from "./words";

/** Harbour Kiln, a pottery studio, reads back what brought people in. */
const ctx: TenantContext = { tenantId: "ten_kiln", region: "us", source: "system" };
let db: FakeFirestore;

const seedIn = (tenantId: string) => {
  const post = (node: string, over: Record<string, unknown> = {}) => {
    const id = `post:ws_1:plan_1:${node}`;
    db.seed("campaign_scheduled_posts", id, {
      tenantId, workspaceId: "ws_1", contentPlanId: "plan_1", nodeId: node, channel: "linkedin", jobKind: "publish", status: "done", dedupeKey: id,
      scheduledAt: "2026-11-02T09:00:00.000Z", attempts: 1, body: "Six people, six bowls.\n\nHere is how a team day goes.", linkTag: linkCode("post", id), createdAt: "2026-11-01T09:00:00.000Z", ...over,
    });
    return linkCode("post", id);
  };
  const plan = (name: string) =>
    db.seed(
      "workspaces/ws_1/content_plans",
      "plan_1",
      ContentPlanSchema.parse({ id: "plan_1", tenantId, workspaceId: "ws_1", name, strategy: { objective: "product_launch" }, scope: {}, knowledge: {}, topology: {}, graph: { nodes: [], edges: [] }, createdAt: "2026-11-01T09:00:00.000Z", updatedAt: "2026-11-01T09:00:00.000Z" }),
    );
  const newsletter = (id: string, subject: string, over: Record<string, unknown> = {}) => {
    db.seed("broadcasts", id, { tenantId, campaignId: null, name: "Issue 4", subject, body: "b", status: "sent", audienceMode: "newsletter", linkTag: linkCode("newsletter", id), sentAt: "2026-11-04T09:00:00.000Z", createdAt: "2026-11-03T09:00:00.000Z", ...over });
    return linkCode("newsletter", id);
  };
  return { post, plan, newsletter };
};
const label = async (...values: string[]) => (await nameLinkCodes(ctx, values.map((value) => ({ value, count: 2 })), db)).map((r) => r.label);

beforeEach(() => {
  vi.stubEnv("LINK_TAGS_ENABLED", "true");
  db = new FakeFirestore();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a tag YouGrow made", () => {
  it("shows the post, by the name of its content plan and where it went", async () => {
    const s = seedIn("ten_kiln");
    s.plan("A team day in clay");
    expect(await label(s.post("li"), s.post("x", { channel: "x" }))).toEqual(["LinkedIn post “A team day in clay”", "X post “A team day in clay”"]);
  });

  it("tells two posts from one content plan apart by the day they went out", async () => {
    const s = seedIn("ten_kiln");
    s.plan("Spring classes");
    // Planned for the 2nd, and out on the 3rd.
    const first = s.post("li_1", { publishedRef: { platform: "linkedin", publishedAt: "2026-11-03T09:01:00.000Z" } });
    expect(await label(first, s.post("li_2", { scheduledAt: "2026-11-09T09:00:00.000Z" }))).toEqual(["LinkedIn post “Spring classes”, 3 Nov", "LinkedIn post “Spring classes”, 9 Nov"]);
  });

  it("names every one of more tags than one read may ask for", async () => {
    const s = seedIn("ten_kiln");
    const names = Array.from({ length: 65 }, (_, i) => `Issue ${i + 1}`);
    const codes = names.map((name, i) => s.newsletter(`nl_${i}`, name));
    const find = vi.spyOn(TenantCollection.prototype, "find");
    expect(await label(...codes)).toEqual(names.map((name) => `Newsletter “${name}”`));
    // Firestore refuses a question about more than 30 values at once.
    const asked = find.mock.calls.flatMap(([opts]) => (opts?.where ?? []).filter(([, op]) => op === "in").map(([, , values]) => (values as string[]).length));
    expect(asked.length).toBeGreaterThan(0);
    expect(Math.max(...asked)).toBeLessThanOrEqual(30);
  });

  it("shows a post's first line when its content plan is gone, and a comment as the post it follows", async () => {
    const s = seedIn("ten_kiln");
    const code = s.post("x", { channel: "x" });
    db.seed("campaign_scheduled_posts", "plug:1", { ...(db.raw("campaign_scheduled_posts", "post:ws_1:plan_1:x") as object), jobKind: "auto_plug_comment", body: "Book here" });
    expect(await label(code)).toEqual(["X post “Six people, six bowls.”"]);
  });

  it("shows a newsletter, or a broadcast to one waitlist, by its subject", async () => {
    const s = seedIn("ten_kiln");
    const long = "New glazes, a free hour on the wheel, and everything else that is happening at the studio in May";
    const to = (audienceMode: string | undefined) => ({ campaignId: "cmp_a", audienceMode });
    expect(await label(s.newsletter("nl_4", "New glazes and a free hour"), s.newsletter("nl_5", long, to("weekly")), s.newsletter("nl_6", "We open on Friday", to("launch")), s.newsletter("nl_7", "Doors at ten", to(undefined)))).toEqual([
      "Newsletter “New glazes and a free hour”",
      "Newsletter “New glazes, a free hour on the wheel, and everything else that is happening at…”",
      "Broadcast “We open on Friday”",
      "Broadcast “Doors at ten”",
    ]);
  });

  it("shows a journey's email and the journey, on either engine", async () => {
    const email = (id: string, data: object) => ({ id, type: "email", position: { x: 0, y: 0 }, data });
    const at = { createdAt: "2026-11-01T09:00:00.000Z", updatedAt: "2026-11-01T09:00:00.000Z" };
    db.seed("campaigns", "cmp_a", { tenantId: "ten_kiln", waitlistName: "Studio opening", ...at });
    db.seed("journeys", "journey_cmp_a", { tenantId: "ten_kiln", campaignId: "cmp_a", status: "active", graph: { nodes: [email("e1", { subject: "You're in", body: "b" })], edges: [] }, ...at });
    const pools = [{ id: "p1", label: "First", items: [{ id: "a", label: "A", subject: "Your first visit", body: "b" }] }];
    const journey = (id: string, nodes: object[], over: object = {}) =>
      db.seed("lifecycle_journeys", id, { tenantId: "ten_kiln", name: "First class", connectionId: "pcn_1", status: "live", publishedVersion: 2, draft: { graph: { nodes, edges: [] }, pools }, ...at, ...over });
    journey("lcj_1", [email("s1", { label: "Email", poolId: "p1" }), email("s4", { label: "Email" })]);
    journey("lcjw_cmp_a", [email("e1", { label: "Welcome", poolId: "p1" })], { audience: { kind: "waitlist", campaignId: "cmp_a" }, publishedVersion: null });
    // Taken out of the draft, and still in the version people are getting.
    db.seed("lifecycle_versions", "lcj_1_v2", { tenantId: "ten_kiln", journeyId: "lcj_1", version: 2, graph: { nodes: [email("s2", { label: "Come back soon" })], edges: [] }, pools, publishedAt: at.createdAt });

    expect(await label(linkCode("journey", "journey_cmp_a", "e1"), linkCode("journey", "lcjw_cmp_a", "e1"), linkCode("journey", "lcj_1", "s1"), linkCode("journey", "lcj_1", "s2"), linkCode("journey", "lcj_1", "s4"), linkCode("journey", "lcj_1", "s3"))).toEqual([
      "Email “You're in” in Welcome & nurture · Studio opening",
      "Email “Welcome” in Welcome & nurture · Studio opening",
      "Email “Your first visit” in First class",
      "Email “Come back soon” in First class",
      "Email in First class",
      W.noMatch,
    ]);
  });

  it("shows an email only an older version has, which people who started on it still get, as the newest with it called it", async () => {
    const email = (id: string, data: object) => ({ id, type: "email", position: { x: 0, y: 0 }, data });
    const pool = (subject: string) => [{ id: "p1", label: "First", items: [{ id: "a", label: "A", subject, body: "b" }] }];
    db.seed("lifecycle_journeys", "lcj_1", { tenantId: "ten_kiln", name: "First class", connectionId: "pcn_1", status: "active", publishedVersion: 4, draft: { graph: { nodes: [email("s9", {})], edges: [] }, pools: [] } });
    const version = (n: number, nodes: object[], subject: string, tenantId = "ten_kiln", id = `lcj_1_v${n}`) =>
      db.seed("lifecycle_versions", id, { tenantId, journeyId: "lcj_1", version: n, graph: { nodes, edges: [] }, pools: pool(subject), publishedAt: `2026-11-0${n}T09:00:00.000Z` });
    version(1, [email("s1", { label: "Email", poolId: "p1" }), email("s2", { label: "Email", poolId: "p1" })], "The first words");
    version(2, [email("s1", { label: "Email", poolId: "p1" })], "What it said last");
    version(3, [email("s9", {})], "Not in this one");
    version(4, [email("s9", {})], "Nor the one live now");
    version(5, [email("s7", { label: "Somebody else's" })], "Not yours", "ten_other", "theirs");
    const code = (step: string) => linkCode("journey", "lcj_1", step);
    const steps = vi.spyOn(TenantCollection.prototype, "findFields");
    const whole = vi.spyOn(TenantCollection.prototype, "getById");
    expect(await label(code("s1"), code("s2"), code("s7"))).toEqual(["Email “What it said last” in First class", "Email “The first words” in First class", W.noMatch]);
    // Every version's steps are one read, without the emails, which come from no more versions than it takes.
    expect(steps.mock.calls).toEqual([[["journeyId", "graph"], expect.objectContaining({ limit: 500 })]]);
    expect(whole.mock.calls.map(([id]) => id).filter((id) => id.startsWith("lcj_1_v")).sort()).toEqual(["lcj_1_v1", "lcj_1_v2"]);
    expect(await label(code("s9"))).toEqual(["Email in First class"]);
    expect(steps).toHaveBeenCalledOnce();
  });

  it.each(["journeys", "lifecycle_journeys", "lifecycle_versions"])("never says it matches nothing with more %s than it looks in", async (many) => {
    const at = "2026-11-01T09:00:00.000Z";
    const graph = { nodes: [], edges: [] };
    const seed = (i: number) => db.seed(many, `row_${i}`, { tenantId: "ten_kiln", name: "First class", journeyId: "lcj_1", graph, pools: [], draft: { graph, pools: [] }, publishedAt: at });
    const asked = linkCode("journey", "lcj_gone", "s1");
    for (let i = 1; i < 500; i++) seed(i);
    expect(await label(asked)).toEqual([W.noMatch]);
    seed(500);
    expect(await label(asked)).toEqual([W.unnamed]);
  });

  it("says so when nothing here carries it: what it named was deleted, or somebody typed it", async () => {
    const s = seedIn("ten_kiln");
    s.plan("A team day in clay");
    expect(await label(s.post("li"), linkCode("post", "post:ws_1:plan_1:deleted"), "yg-00000000")).toEqual(["LinkedIn post “A team day in clay”", W.noMatch, W.noMatch]);
    expect(W.noMatch).not.toMatch(/deleted/);
  });

  it("never names another brand's post, plan or newsletter", async () => {
    const s = seedIn("ten_other");
    s.plan("Somebody else's plan");
    expect(await label(s.post("li"), s.newsletter("nl_9", "Not yours"))).toEqual([W.noMatch, W.noMatch]);
  });

  it("never says it matches nothing when something couldn't be read, and keeps the names it found", async () => {
    const s = seedIn("ten_kiln");
    s.plan("A team day in clay");
    const code = s.post("li");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const read = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name) => {
      if (name === "lifecycle_journeys") throw new Error("unavailable");
      return read(name);
    });
    expect(await label(code, linkCode("journey", "lcj_1", "s1"))).toEqual(["LinkedIn post “A team day in clay”", W.unnamed]);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe("every other tag", () => {
  it("is shown as it is, with nothing read", async () => {
    const find = vi.spyOn(TenantCollection.prototype, "find");
    const rows = ["blue-button", "yg-7k2m9q", "YG-7K2M9QAB", "yg-7k2m9qab-2"].map((value) => ({ value, count: 1 }));
    expect(await nameLinkCodes(ctx, rows, db)).toBe(rows);
    expect(find).not.toHaveBeenCalled();
  });

  it("keeps its place beside ours", async () => {
    const code = seedIn("ten_kiln").newsletter("nl_4", "New glazes");
    const rows = [{ value: "blue-button", count: 5 }, { value: code, count: 2 }];
    expect(await nameLinkCodes(ctx, rows, db)).toEqual([rows[0], { ...rows[1], label: "Newsletter “New glazes”" }]);
  });
});

it("with the switch off, a code is shown as it is and nothing is read", async () => {
  vi.stubEnv("LINK_TAGS_ENABLED", "");
  const find = vi.spyOn(TenantCollection.prototype, "find");
  const rows = [{ value: seedIn("ten_kiln").newsletter("nl_4", "New glazes"), count: 2 }];
  expect(await nameLinkCodes(ctx, rows, db)).toBe(rows);
  expect(find).not.toHaveBeenCalled();
});
