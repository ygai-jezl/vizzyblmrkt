import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Links tagged as an email leaves the delivery worker (LINK_TAGS_ENABLED): both kinds of newsletter,
 * through the real worker with Mailchimp stubbed. With the switch or the brand's tick off, Mailchimp
 * is handed exactly what the body makes on its own.
 */
const mc = vi.hoisted(() => ({
  lookupTagSegment: vi.fn(async () => ({ ok: true as const, id: 1 })),
  findTagSegmentId: vi.fn(async () => 1),
  segmentMembers: vi.fn(async () => ({ ok: true, data: ["ann@example.com"] })),
  ensureTagSegment: vi.fn(async () => ({ ok: true, data: 9 })),
  changeSegmentMembers: vi.fn(async () => ({ ok: true })),
  createCampaign: vi.fn(async () => ({ ok: true, data: { id: "mc_1" } })),
  setCampaignContent: vi.fn(async (_cfg: unknown, _id: string, _html: string) => ({ ok: true }) as { ok: boolean; reason?: string }),
  getCampaignStatus: vi.fn(async () => "save"),
  sendCampaign: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/mailchimp/client", async (orig) => ({ ...(await orig<typeof import("@/lib/mailchimp/client")>()), ...mc }));
vi.mock("@/lib/mailchimp/config", async (orig) => ({
  ...(await orig<typeof import("@/lib/mailchimp/config")>()),
  resolveMailchimpConfig: () => ({ ok: true, config: { apiKey: "made-up-test-key-us21", serverPrefix: "us21", audienceId: "abc123", source: "shared" } }),
}));

import { compileBroadcast } from "@/lib/agents";
import { linkCode } from "@/lib/linkTags/tag";
import { seedNewsletter } from "@/lib/newsletter/testing/seed";
import type { TenantContext } from "@/lib/tenant/types";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { processEmailJobs } from "./delivery";

const ctx: TenantContext = { tenantId: "ten_kiln", region: "us", source: "system" };
const T = "2020-01-01T00:00:00.000Z";
const CLASSES = "https://harbourkiln.example/classes";
const PRIVACY = "https://harbourkiln.example/privacy";
const tag = `?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=new-glazes-and-a-free-hour&amp;utm_content=${linkCode("newsletter", "bc_1")}`;

/** One link to tag, and one of each kind Mailchimp or a person needs as it is. */
const link = (href: string, label: string) => `<p><a href="${href}">${label}</a></p>`;
const BODY = [
  link(CLASSES, "Book a class"),
  link("https://glazesupply.example/blue", "The glaze we use"),
  link("*|ARCHIVE|*", "View in browser"),
  link("{{referral_link}}", "Bring a friend"),
  link("*|UNSUB|*", "Leave this list"),
].join("");

type Kind = "a launch's" | "the brand's";
let db: FakeFirestore;

function seed(kind: Kind, { on = true, body = BODY, over = {} as Record<string, unknown> } = {}): void {
  db = new FakeFirestore();
  seedNewsletter(db, ctx.tenantId, "ws_nl", { lists: ["cmp_a"] });
  db.seed("tenants", ctx.tenantId, {
    ...(db.raw("tenants", ctx.tenantId) as object),
    tenantName: "Harbour Kiln",
    rootDomain: "harbourkiln.example",
    allowedOrigins: [],
    linkTags: { on },
    emailSenderConfig: { fromName: "Harbour Kiln", privacyPolicyUrl: PRIVACY },
  });
  db.seed("campaigns", "cmp_a", { tenantId: ctx.tenantId, waitlistName: "Studio opening", productName: "Harbour Kiln" });
  db.seed("broadcasts", "bc_1", {
    tenantId: ctx.tenantId,
    ...(kind === "the brand's" ? { campaignId: null, newsletterId: "ws_nl", audienceMode: "newsletter" } : { campaignId: "cmp_a", audienceMode: "weekly" }),
    name: "Issue 1",
    subject: "{{first_name}}, new glazes and a free hour",
    body,
    status: "queued",
    mailchimpCampaignId: null,
    stats: null,
    lastError: null,
    createdAt: T,
    sentAt: null,
    ...over,
  });
  queue();
}
function queue(): void {
  db.seed("email_jobs", "broadcast:bc_1", { tenantId: ctx.tenantId, campaignId: "cmp_a", type: "broadcast", status: "pending", dedupeKey: "broadcast:bc_1", scheduledAt: T, attempts: 0, claimedAt: null, emailSentAt: null, payload: { broadcastId: "bc_1" }, lastError: null, createdAt: T, processedAt: null });
}
const sentHtml = () => mc.setCampaignContent.mock.calls.at(-1)![2];
/** What Mailchimp is handed for this body with none of this. */
const asWritten = (kind: Kind, body = BODY) =>
  compileBroadcast(
    { subject: "s", body, heroImageUrl: null },
    { productName: "Harbour Kiln", waitlistName: "Studio opening", ...(kind === "the brand's" ? { productName: "Acme weekly", waitlistName: "Acme weekly" } : {}) },
    { brand: "Harbour Kiln", unsubscribeUrl: "", managePreferencesUrl: "", privacyUrl: PRIVACY },
    null,
  ).html;

beforeEach(() => {
  vi.stubEnv("EMAIL_REPLY_TO", "hello@example.com");
  vi.stubEnv("LINK_TAGS_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe.each<Kind>(["a launch's", "the brand's"])("%s newsletter", (kind) => {
  it("goes to Mailchimp with only the links to the brand's own pages tagged, and keeps the code", async () => {
    seed(kind);
    expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ done: 1, failed: 0 });
    // Mailchimp's unsubscribe, preferences and view in browser links, the footer's privacy page
    // (on the brand's own site) and someone else's page are all as they were.
    expect(sentHtml()).toBe(asWritten(kind).replace(`"${CLASSES}"`, `"${CLASSES}${tag}"`));
    expect(sentHtml()).toContain('href="*|UNSUB|*"');
    expect(sentHtml()).toContain('href="*|UPDATE_PROFILE|*"');
    expect(sentHtml()).toContain('href="*|ARCHIVE|*"');
    expect(sentHtml()).toContain('href="*|REFLINK|*"');
    expect(sentHtml()).toContain(`href="${PRIVACY}"`);
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent", body: BODY, linkTag: linkCode("newsletter", "bc_1") });
  });

  it("tags an address in a plain text newsletter, which still reads the same", async () => {
    const body = `The kiln is on again & {{first_name}} is first.\n\nBook at ${CLASSES}.`;
    seed(kind, { body });
    await processEmailJobs(ctx, 25, db);
    expect(sentHtml()).toBe(asWritten(kind, body).replace(`at ${CLASSES}.`, `at <a href="${CLASSES}${tag}">${CLASSES}</a>.`));
  });

  it("keeps no code when it has no link to tag", async () => {
    const body = link("https://glazesupply.example/blue", "The glaze we use");
    seed(kind, { body });
    await processEmailJobs(ctx, 25, db);
    expect(sentHtml()).toBe(asWritten(kind, body));
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent" });
    expect(db.raw("broadcasts", "bc_1")).not.toHaveProperty("linkTag");
  });

  it.each([
    ["the switch is off", "", true],
    ["the box isn't ticked", "true", false],
  ])("is exactly what its body makes when %s", async (_, enabled, on) => {
    vi.stubEnv("LINK_TAGS_ENABLED", enabled);
    seed(kind, { on });
    expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ done: 1, failed: 0 });
    expect(sentHtml()).toBe(asWritten(kind));
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent" });
    expect(db.raw("broadcasts", "bc_1")).not.toHaveProperty("linkTag");
  });
});

describe("a newsletter made again after a failed try", () => {
  it("carries the same tag, and drops the code when the box was unticked in between", async () => {
    seed("the brand's");
    mc.setCampaignContent.mockResolvedValueOnce({ ok: false, reason: "http_500" });
    expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ failed: 1 });
    const first = sentHtml();
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sending", linkTag: linkCode("newsletter", "bc_1") });

    mc.setCampaignContent.mockResolvedValueOnce({ ok: false, reason: "http_500" });
    queue();
    await processEmailJobs(ctx, 25, db);
    expect(sentHtml()).toBe(first);

    db.seed("tenants", ctx.tenantId, { ...(db.raw("tenants", ctx.tenantId) as object), linkTags: { on: false } });
    queue();
    expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ done: 1, failed: 0 });
    expect(sentHtml()).toBe(asWritten("the brand's"));
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent" });
    expect(db.raw("broadcasts", "bc_1")).not.toHaveProperty("linkTag");
  });

  it("drops it from a launch's too, made again because the brand changed its Mailchimp account", async () => {
    seed("a launch's", { on: false, over: { mailchimpCampaignId: "mc_old", mailchimpAudienceId: "the old account's", linkTag: linkCode("newsletter", "bc_1") } });
    expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ done: 1, failed: 0 });
    expect(sentHtml()).toBe(asWritten("a launch's"));
    expect(db.raw("broadcasts", "bc_1")).toMatchObject({ status: "sent", mailchimpCampaignId: "mc_1" });
    expect(db.raw("broadcasts", "bc_1")).not.toHaveProperty("linkTag");
  });
});
