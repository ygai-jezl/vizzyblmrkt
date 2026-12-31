import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Links tagged as a post leaves (LINK_TAGS_ENABLED), through the real worker with the platforms
 * stubbed: what LinkedIn and X are handed, what the queue keeps, and what Vizzy learns from. With
 * the switch or the brand's tick off, both are what they are without any of this.
 */

vi.mock("@/lib/social/tokenRefresh", () => ({ ensureFreshAccessToken: vi.fn(async () => "tok") }));
vi.mock("@/lib/social/x/client", () => ({
  publishToX: vi.fn(async () => ({ ok: true, remoteId: "x_1", url: "https://x.test/i/status/x_1" })),
  fetchXPublicMetrics: vi.fn(async () => ({ ok: true, metrics: { likes: 90, replies: 0, reposts: 0, quotes: 0, impressions: 900 } })),
}));
vi.mock("@/lib/social/linkedin/client", async (original) => ({
  ...(await original<typeof import("@/lib/social/linkedin/client")>()),
  postToLinkedIn: vi.fn(async () => ({ ok: true, remoteId: "urn:li:share:1", url: "https://linkedin.test/feed/1" })),
}));
vi.mock("./feedback/reconcile", () => ({ reconcileTenantRewards: vi.fn(async () => 0) }));
vi.mock("./learnFromPostEdit", () => ({ learnFromPublishedPost: vi.fn(async () => "learned") }));

import { publishToX } from "@/lib/social/x/client";
import { postToLinkedIn } from "@/lib/social/linkedin/client";
import { linkCode } from "@/lib/linkTags/tag";
import { countMade, loopWeekOf } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import type { TenantContext } from "@/lib/tenant/types";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ContentPlanSchema } from "@/lib/types/contentPlan";
import type { Made } from "@/lib/types/loopStamp";
import { learnFromPublishedPost } from "./learnFromPostEdit";
import { processScheduledPosts, schedulePost } from "./scheduler";

const ctx: TenantContext = { tenantId: "ten_kiln", region: "us", source: "system" };
const COLLECTION = "campaign_scheduled_posts";
const PLANS = "workspaces/ws_1/content_plans";
const PAST = "2020-01-01T00:00:00.000Z";
const FUTURE = "2999-01-01T00:00:00.000Z";
const CLASSES = "https://harbourkiln.example/classes";
const POST = `Book a team day in clay.\n\nNo wheel experience needed: ${CLASSES} (Saturdays only).`;

const code = (nodeId: string) => linkCode("post", `post:ws_1:plan_1:${nodeId}`);
const tag = (source: string, nodeId: string, campaign = "a-team-day-in-clay") =>
  `?utm_source=${source}&utm_medium=social&utm_campaign=${campaign}&utm_content=${code(nodeId)}`;

let db: FakeFirestore;
beforeEach(() => {
  vi.stubEnv("DISTRIBUTE_SOCIAL_ENABLED", "true");
  vi.stubEnv("DISTRIBUTE_CLOSED_LOOP_ENABLED", "true");
  vi.stubEnv("LINK_TAGS_ENABLED", "true");
  db = new FakeFirestore();
  seedBrand(true);
  db.seed(
    PLANS,
    "plan_1",
    ContentPlanSchema.parse({ id: "plan_1", tenantId: ctx.tenantId, workspaceId: "ws_1", name: "A team day in clay", strategy: { objective: "product_launch" }, scope: {}, knowledge: {}, topology: {}, graph: { nodes: [], edges: [] }, createdAt: PAST, updatedAt: PAST }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function seedBrand(on: boolean): void {
  db.seed("tenants", ctx.tenantId, {
    tenantName: "Harbour Kiln",
    rootDomain: "harbourkiln.example",
    status: "active",
    region: "us",
    allowedOrigins: [],
    billingTier: "free",
    ownerId: "uid_1",
    linkTags: { on },
    createdAt: PAST,
    updatedAt: PAST,
    socialConnections: { linkedin_org: { platform: "linkedin_org", enc: { ct: "x", iv: "y", tag: "z" }, orgs: [{ urn: "urn:li:organization:5", name: "Harbour Kiln" }], connectedAt: PAST } },
  });
}

async function due(nodeId: string, channel: "x" | "linkedin", body: string, extra: Record<string, unknown> = {}, made: Made = { unstamped: "person_wrote" }) {
  const { post } = await schedulePost(ctx, { workspaceId: "ws_1", contentPlanId: "plan_1", nodeId, channel, body, aiBody: body, scheduledBy: "uid_1", scheduledAt: FUTURE, made }, db);
  db.seed(COLLECTION, post.id, { ...(db.raw(COLLECTION, post.id) as object), scheduledAt: PAST, ...extra });
  return post.id;
}
const run = () => processScheduledPosts(ctx, 25, db);
const toLinkedIn = () => vi.mocked(postToLinkedIn).mock.calls.map(([input]) => input.text);
const toX = () => vi.mocked(publishToX).mock.calls.map(([input]) => input.parts);

describe("a post's links are tagged as it leaves", () => {
  it("on LinkedIn: only the link changes, and the post keeps its own words and the code", async () => {
    const id = await due("n_li", "linkedin", POST);
    expect(await run()).toMatchObject({ done: 1 });
    expect(toLinkedIn()).toEqual([POST.replace(CLASSES, CLASSES + tag("linkedin", "n_li"))]);
    expect(db.raw(COLLECTION, id)).toMatchObject({ status: "done", body: POST, linkTag: code("n_li") });
  });

  it("on X: the thread splits where it did, then each part's links are tagged", async () => {
    // The link sits right at the end of the first part, where a longer one would push it to the next.
    const first = `${"Hand building, glazing and firing. ".repeat(7)}${CLASSES}`;
    const copy = `${first} ${"What to bring: an apron and short nails. ".repeat(6)}Then see ${CLASSES}#dates`;
    vi.stubEnv("LINK_TAGS_ENABLED", "");
    await due("n_was", "x", copy);
    await run();
    const [before] = toX();
    expect(before!.length).toBeGreaterThan(1);
    expect(before![0]).toBe(first);

    vi.stubEnv("LINK_TAGS_ENABLED", "true");
    const id = await due("n_x", "x", copy);
    await run();
    const after = toX()[1]!;
    expect(after.map((part) => part.replaceAll(tag("x.com", "n_x"), ""))).toEqual(before);
    expect(after[0]).toBe(first + tag("x.com", "n_x"));
    expect(after.at(-1)!.endsWith(`${CLASSES}${tag("x.com", "n_x")}#dates`)).toBe(true);
    expect(db.raw(COLLECTION, id)).toMatchObject({ status: "done", body: copy, linkTag: code("n_x") });
  });

  it("goes out as it was when a tag would take it past LinkedIn's limit, and keeps no code", async () => {
    const long = `${"Clay, glaze and heat. ".repeat(134)}${CLASSES}`;
    expect(long.length).toBeLessThan(3_000);
    const id = await due("n_li", "linkedin", long);
    expect(await run()).toMatchObject({ done: 1 });
    expect(toLinkedIn()).toEqual([long]);
    expect(db.raw(COLLECTION, id)).not.toHaveProperty("linkTag");
  });

  it("counts LinkedIn's limit with the marks its format needs, to the character", async () => {
    const added = tag("linkedin", "n_fits").length + 4; // its four underscores each take a mark
    const of = (length: number) => `${"Clay and heat ".repeat(230).slice(0, length - CLASSES.length - 1)} ${CLASSES}`;
    const fits = of(3_000 - added);
    const over = of(3_001 - added);
    expect([fits.length, over.length]).toEqual([3_000 - added, 3_001 - added]);
    await due("n_fits", "linkedin", fits);
    await run();
    await due("n_over", "linkedin", over);
    await run();
    expect(toLinkedIn()).toEqual([fits + tag("linkedin", "n_fits"), over]);
  });

  it("leaves a thread alone when it holds a link so long that splitting cuts it", async () => {
    const copy = `${CLASSES}/${"clay-and-".repeat(40)}end then ${CLASSES}`;
    const id = await due("n_x", "x", copy);
    await run();
    const [parts] = toX();
    expect(parts!.join("").replace(/\s/g, "")).toBe(copy.replace(/\s/g, ""));
    expect(db.raw(COLLECTION, id)).not.toHaveProperty("linkTag");
  });

  it("reads nothing more for a post with no link in it", async () => {
    const reads = async (nodeId: string) => {
      const before = [db.collectionCalls(PLANS), db.collectionCalls("product_connections")];
      await due(nodeId, "linkedin", "Book a team day in clay.");
      await run();
      return [db.collectionCalls(PLANS) - before[0]!, db.collectionCalls("product_connections") - before[1]!];
    };
    const ticked = await reads("n_ticked");
    seedBrand(false);
    expect(ticked).toEqual(await reads("n_not"));
    expect(toLinkedIn()).toHaveLength(2);
  });

  it("leaves someone else's page and a link with a tag, and keeps no code", async () => {
    const body = `Our glazes: https://glazesupply.example/blue and ${CLASSES}?utm_campaign=spring`;
    const id = await due("n_li", "linkedin", body);
    await run();
    const onX = await due("n_x", "x", body);
    await run();
    expect(toLinkedIn()).toEqual([body]);
    expect(toX()).toEqual([[body]]);
    for (const kept of [id, onX]) expect(db.raw(COLLECTION, kept)).not.toHaveProperty("linkTag");
  });

  it("carries the same tag when it is tried again", async () => {
    vi.mocked(publishToX).mockResolvedValueOnce({ ok: false, reason: "network_error" });
    const id = await due("n_x", "x", POST);
    await run();
    expect(db.raw(COLLECTION, id)).toMatchObject({ status: "pending", publishedRef: null });
    expect(db.raw(COLLECTION, id)).not.toHaveProperty("linkTag");
    db.seed(COLLECTION, id, { ...(db.raw(COLLECTION, id) as object), scheduledAt: PAST });
    await run();
    const [first, second] = toX();
    expect(first![0]).toContain(tag("x.com", "n_x"));
    expect(second).toEqual(first);
    expect(db.raw(COLLECTION, id)).toMatchObject({ status: "done", linkTag: code("n_x") });
  });

  it("keeps the code when the post may have gone out, and not when it was refused", async () => {
    vi.mocked(publishToX).mockResolvedValueOnce({ ok: false, reason: "timeout" });
    const maybe = await due("n_maybe", "x", POST);
    await run();
    expect(db.raw(COLLECTION, maybe)).toMatchObject({ publishedRef: { platform: "x_unconfirmed" }, linkTag: code("n_maybe") });
    vi.mocked(postToLinkedIn).mockResolvedValueOnce({ ok: false, reason: "timeout" });
    const maybeOnLinkedIn = await due("n_maybe_li", "linkedin", POST);
    await run();
    expect(db.raw(COLLECTION, maybeOnLinkedIn)).toMatchObject({ publishedRef: { platform: "linkedin_unconfirmed" }, linkTag: code("n_maybe_li") });

    vi.mocked(postToLinkedIn).mockResolvedValueOnce({ ok: false, reason: "li_api_422" });
    const refused = await due("n_refused", "linkedin", POST);
    await run();
    expect(db.raw(COLLECTION, refused)).toMatchObject({ status: "failed", publishedRef: null });
    expect(db.raw(COLLECTION, refused)).not.toHaveProperty("linkTag");
  });

  it("is named by its first line when its content plan can't be read", async () => {
    db.seed(PLANS, "plan_1", {});
    await due("n_li", "linkedin", POST);
    expect(await run()).toMatchObject({ done: 1 });
    expect(toLinkedIn()).toEqual([POST.replace(CLASSES, CLASSES + tag("linkedin", "n_li", "book-a-team-day-in-clay"))]);
  });
});

describe("the comment that follows a post", () => {
  const autoPlug = { thresholdMetric: "likes", thresholdValue: 40, commentBody: `Places are open: ${CLASSES}` };

  it("carries its post's code, and the post keeps it", async () => {
    // The post itself has no link: what came from it still reads as the post's.
    const id = await due("n_x", "x", "Book a team day in clay.", { autoPlug });
    await run();
    expect(db.raw(COLLECTION, id)).not.toHaveProperty("linkTag");
    const job = `autoplug:${id}`;
    expect(db.raw(COLLECTION, job)).toMatchObject({ body: autoPlug.commentBody, status: "pending" });

    db.seed(COLLECTION, job, { ...(db.raw(COLLECTION, job) as object), scheduledAt: PAST });
    await run();
    expect(toX()[1]).toEqual([autoPlug.commentBody + tag("x.com", "n_x")]);
    expect(db.raw(COLLECTION, job)).toMatchObject({ status: "done", linkTag: code("n_x"), body: autoPlug.commentBody, autoPlug: { commentBody: autoPlug.commentBody } });
    expect(db.raw(COLLECTION, id)).toMatchObject({ status: "done", linkTag: code("n_x") });
  });

  it.each([
    ["may have gone out", "timeout", true],
    ["was refused", "x_api_403", false],
  ])("puts its code on the post when it %s: %s", async (_, reason, kept) => {
    const id = await due("n_x", "x", "Book a team day in clay.", { autoPlug });
    await run();
    const job = `autoplug:${id}`;
    db.seed(COLLECTION, job, { ...(db.raw(COLLECTION, job) as object), scheduledAt: PAST });
    vi.mocked(publishToX).mockResolvedValueOnce({ ok: false, reason } as Awaited<ReturnType<typeof publishToX>>);
    expect(await run()).toMatchObject({ failed: 1 });
    expect(db.raw(COLLECTION, job)).toMatchObject({ status: "failed" });
    for (const doc of [id, job]) expect((db.raw(COLLECTION, doc) as { linkTag?: string }).linkTag).toBe(kept ? code("n_x") : undefined);
  });

  it("is posted even when its post has gone from the queue", async () => {
    const id = await due("n_x", "x", "Book a team day in clay.", { autoPlug });
    await run();
    const job = `autoplug:${id}`;
    const kept = db.raw(COLLECTION, job) as object;
    db = new FakeFirestore();
    seedBrand(true);
    db.seed(COLLECTION, job, { ...kept, scheduledAt: PAST });
    expect(await run()).toMatchObject({ done: 1, failed: 0 });
    expect(db.raw(COLLECTION, job)).toMatchObject({ status: "done", linkTag: code("n_x") });
  });
});

describe("what Vizzy learns from is the same with tags on and off", () => {
  it("learning, the results job and the draft's count all read the words without the tag", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { stamp } = await learnedFor(ctx, "content_write");
    await countMade(ctx, "content_write", stamp, { type: "scheduled_post", db });
    const id = await due("n_li", "linkedin", POST, {}, stamp);
    await run();
    expect(toLinkedIn()[0]).toContain("utm_content=");
    expect(vi.mocked(learnFromPublishedPost).mock.calls[0]![1]).toMatchObject({ body: POST, aiBody: POST });
    expect(db.raw(COLLECTION, `perf:${id}`)).toMatchObject({ jobKind: "performance_fetch", body: POST, aiBody: POST });
    // Went out as Vizzy wrote it: a tag isn't a person's edit.
    const week = sumWeek(db, ctx.tenantId, loopWeekOf(new Date())) as { c?: Record<string, Record<string, unknown>> };
    expect(week.c?.content_write?.content_write).toEqual({ v0: { none: { made: 1, kept: 1 } } });
  });
});

describe("with the switch off, or the box not ticked", () => {
  it.each([
    ["the switch is off", () => vi.stubEnv("LINK_TAGS_ENABLED", "")],
    ["the box isn't ticked", () => seedBrand(false)],
    ["the switch is off and the box isn't ticked", () => (vi.stubEnv("LINK_TAGS_ENABLED", ""), seedBrand(false))],
  ])("%s: every post goes out as it is written, and nothing about tags is kept", async (_, off) => {
    off();
    const autoPlug = { thresholdMetric: "likes", thresholdValue: 40, commentBody: `Places are open: ${CLASSES}` };
    const li = await due("n_li", "linkedin", POST);
    const x = await due("n_x", "x", POST, { autoPlug });
    await run();
    db.seed(COLLECTION, `autoplug:${x}`, { ...(db.raw(COLLECTION, `autoplug:${x}`) as object), scheduledAt: PAST });
    await run();
    expect(toLinkedIn()).toEqual([POST]);
    expect(toX()).toEqual([[POST], [autoPlug.commentBody]]);
    for (const id of [li, x, `autoplug:${x}`]) expect(db.raw(COLLECTION, id)).not.toHaveProperty("linkTag");
    expect(JSON.stringify(db.dump(COLLECTION))).not.toContain("utm_");
  });

  it("a post for a channel people publish themselves is never tagged", async () => {
    const { post } = await schedulePost(ctx, { workspaceId: "ws_1", contentPlanId: "plan_1", nodeId: "n_blog", channel: "instagram", body: POST, scheduledAt: FUTURE, made: { unstamped: "person_wrote" } }, db);
    db.seed(COLLECTION, post.id, { ...(db.raw(COLLECTION, post.id) as object), scheduledAt: PAST });
    await run();
    expect(db.raw(COLLECTION, post.id)).toMatchObject({ status: "done", publishedRef: { platform: "manual" }, body: POST });
    expect(db.raw(COLLECTION, post.id)).not.toHaveProperty("linkTag");
  });
});
