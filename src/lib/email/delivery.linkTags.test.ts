import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Links tagged as an email leaves the delivery worker (LINK_TAGS_ENABLED): both kinds of newsletter,
 * and a launch's welcome journey on the original engine, through the real worker with Mailchimp and
 * the sender stubbed. With the switch or the brand's tick off, what goes out is exactly what the
 * body makes on its own.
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

const outbox = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; html: string; text?: string }[], fail: 0 }));
vi.mock("@/lib/email", async (orig) => ({
  ...(await orig<typeof import("@/lib/email")>()),
  sendEmail: vi.fn(async (m: (typeof outbox.sent)[number]) => {
    outbox.sent.push(m);
    return outbox.fail-- > 0 ? { sent: false, provider: "mandrill", reason: "http_500" } : { sent: true, provider: "mandrill", id: "m_1" };
  }),
}));

import { compileBroadcast, compileJourneyEmail } from "@/lib/agents";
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
  outbox.sent.length = 0;
  outbox.fail = 0;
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
    expect(sentHtml()).toBe(asWritten(kind, body).replace(`at ${CLASSES}.`, `at <a href="${CLASSES}${tag}" mc:disable-tracking>${CLASSES}</a>.`));
  });

  it("fills a name in to a plain text newsletter as it always has, with or without a link in it", async () => {
    const name = "Mugs & <3";
    for (const body of ["Hi from {{waitlist_name}}.\n\nNo link.", `Hi from {{waitlist_name}}.\n\nBook at ${CLASSES}.`]) {
      seed(kind, { body });
      db.seed("campaigns", "cmp_a", { ...(db.raw("campaigns", "cmp_a") as object), productName: name });
      db.seed("workspaces", "ws_nl", { ...(db.raw("workspaces", "ws_nl") as object), name });
      await processEmailJobs(ctx, 25, db);
      expect(sentHtml()).toContain("Hi from Mugs &amp; &lt;3.</p>");
      expect(sentHtml()).not.toContain("<3");
      expect(sentHtml().includes(tag)).toBe(body.includes(CLASSES));
    }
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

describe("a launch's welcome journey on the original engine", () => {
  const PAGE = "https://launch.example/waitlist/cmp_a";
  const code = linkCode("journey", "journey_cmp_a", "email1");
  const journeyTag = `utm_source=email&utm_medium=email&utm_campaign=welcome-nurture-studio-opening&utm_content=${code}`;
  const asHtml = (s: string) => s.replaceAll("&", "&amp;");
  const HTML = `<p>Hi {{first_name}}, <a href="${CLASSES}">see the classes</a>.</p><p><a href="{{referral_link}}">Bring a friend</a> or <a href="https://glazesupply.example/blue">read this</a></p>`;
  const signup = { campaignId: "cmp_a", status: "verified_active", verified: true, email: "ana@example.com", firstName: "Ana & co", referralLink: `${PAGE}?ref=ANA12`, metadata: { goal: "A mug\nand a bowl" } };
  const campaign = { waitlistName: "Studio opening", productName: "Harbour Kiln" };

  function join(body: string, { on = true } = {}): void {
    seed("the brand's", { on });
    db.seed("email_jobs", "broadcast:bc_1", { ...(db.raw("email_jobs", "broadcast:bc_1") as object), status: "done" });
    db.seed("signups", "su_1", { tenantId: ctx.tenantId, ...signup });
    db.seed("journeys", "journey_cmp_a", {
      tenantId: ctx.tenantId,
      campaignId: "cmp_a",
      status: "active",
      graph: {
        nodes: [
          { id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: {} },
          { id: "email1", type: "email", position: { x: 0, y: 0 }, data: { subject: "Welcome, {{first_name}}", body } },
        ],
        edges: [{ id: "e0", source: "trigger", target: "email1", sourceHandle: null }],
      },
      createdAt: T,
      updatedAt: T,
    });
    const key = "journey:journey_cmp_a:email1:su_1";
    db.seed("email_jobs", key, { tenantId: ctx.tenantId, campaignId: "cmp_a", type: "journey_step", status: "pending", dedupeKey: key, scheduledAt: T, attempts: 0, claimedAt: null, emailSentAt: null, payload: { journeyId: "journey_cmp_a", nodeId: "email1", signupId: "su_1" }, lastError: null, createdAt: T, processedAt: null });
  }
  /** What this body makes for this person with none of this. */
  function untagged(body: string) {
    const { html } = outbox.sent.at(-1)!;
    const unsubscribeUrl = /href="([^"]*)" mc:disable-tracking[^>]*>Unsubscribe</.exec(html)![1]!.replaceAll("&amp;", "&");
    const merge = { signup: { id: "su_1", ...signup }, campaign: { id: "cmp_a", ...campaign }, rank: 1, footer: { brand: "Harbour Kiln", unsubscribeUrl, managePreferencesUrl: unsubscribeUrl, privacyUrl: PRIVACY } };
    const made = compileJourneyEmail({ subject: "Welcome, {{first_name}}", body, heroImageUrl: null }, merge as unknown as Parameters<typeof compileJourneyEmail>[1], null);
    return { subject: made.subject, html: made.html, text: made.text };
  }
  const sent = () => ({ subject: outbox.sent.at(-1)!.subject, html: outbox.sent.at(-1)!.html, text: outbox.sent.at(-1)!.text });

  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://launch.example"));

  it("goes out with the brand's own links tagged, and nothing else changed", async () => {
    join(HTML);
    expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ done: 1, failed: 0 });
    const plain = untagged(HTML);
    expect(plain.html).toContain(`href="${PAGE}?ref=ANA12"`);
    expect(plain.html).toContain(`href="${PRIVACY}"`);
    expect(sent()).toEqual({
      subject: "Welcome, Ana & co",
      html: plain.html.replace(`"${CLASSES}"`, `"${CLASSES}?${asHtml(journeyTag)}"`),
      text: plain.text!.replace(`(${CLASSES})`, `(${CLASSES}?${journeyTag})`),
    });
  });

  it("tags an address in a plain text email, which still reads the same", async () => {
    const body = `Hi {{first_name}} & all,\n\nBook at ${CLASSES}\nor join at ${PAGE}.\n\nYour link: {{referral_link}}`;
    join(body);
    await processEmailJobs(ctx, 25, db);
    const plain = untagged(body);
    const link = (address: string) => `<a href="${address}?${asHtml(journeyTag)}" mc:disable-tracking>${address}</a>`;
    expect(sent()).toEqual({
      subject: plain.subject,
      html: plain.html.replace(`Book at ${CLASSES}<`, `Book at ${link(CLASSES)}<`).replace(`join at ${PAGE}.`, `join at ${link(PAGE)}.`),
      text: plain.text!.replace(`Book at ${CLASSES}\n`, `Book at ${CLASSES}?${journeyTag}\n`).replace(`join at ${PAGE}.`, `join at ${PAGE}?${journeyTag}.`),
    });
  });

  it("keeps the lines of a person's own answer", async () => {
    const body = `You said: {{metadata.goal}}\n\nSee ${CLASSES}`;
    join(body);
    await processEmailJobs(ctx, 25, db);
    expect(sent()).toEqual(untagged(`You said: {{metadata.goal}}\n\nSee ${CLASSES}?${journeyTag}`));
    expect(sent().html).toContain("You said: A mug<br>and a bowl</p>");
  });

  it("reads the brand's apps and ideas once for everyone in a run", async () => {
    join(`${HTML}<p><a href="${PAGE}">Our page</a></p>`);
    const key = "journey:journey_cmp_a:email1:su_1";
    for (const id of ["su_2", "su_3"]) {
      db.seed("signups", id, { ...(db.raw("signups", "su_1") as object), email: `${id}@example.com` });
      db.seed("email_jobs", key.replace("su_1", id), { ...(db.raw("email_jobs", key) as object), dedupeKey: key.replace("su_1", id), payload: { journeyId: "journey_cmp_a", nodeId: "email1", signupId: id } });
    }
    expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ done: 3, failed: 0 });
    expect(outbox.sent.map((m) => m.html.split(asHtml(journeyTag)).length - 1)).toEqual([2, 2, 2]);
    expect(db.collectionCalls("product_connections")).toBe(1);
  });

  it("carries the same tag when it is tried again", async () => {
    join(HTML);
    outbox.fail = 1;
    expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ failed: 1 });
    expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ done: 1, failed: 0 });
    expect(outbox.sent).toHaveLength(2);
    expect(outbox.sent.map((m) => m.html.match(/utm_content=[\w-]+/g))).toEqual([[`utm_content=${code}`], [`utm_content=${code}`]]);
  });

  it.each([
    ["the switch is off", "", true],
    ["the box isn't ticked", "true", false],
  ])("is exactly what its body makes when %s", async (_, enabled, on) => {
    vi.stubEnv("LINK_TAGS_ENABLED", enabled);
    join(HTML, { on });
    expect(await processEmailJobs(ctx, 25, db)).toMatchObject({ done: 1, failed: 0 });
    expect(sent()).toEqual(untagged(HTML));
    expect(sent().html).not.toContain("utm_");
  });
});
