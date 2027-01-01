import { sampleHub, samplePlan } from "@/lib/content/blog/testing/samplePlan";
import { emailEventId } from "@/lib/email/events";
import { linkCode } from "@/lib/linkTags/tag";
import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { BlogArticleMetaSchema } from "@/lib/types/contentPlan";
import type { EmailEventType } from "@/lib/types/emailEvent";
import { weekOf } from "../week";
import { CLUB } from "./kiln";

/** The week the made-up pottery studio's tests look at: Monday 9 to Sunday 15 November 2026, in London. */
export const WEEK = weekOf("2026-W46", "Europe/London");

type Over = Record<string, unknown>;
/** A code YouGrow would make for a post, a newsletter or a journey's email. */
export const codeFor = { post: (id: string) => linkCode("post", id), newsletter: (id: string) => linkCode("newsletter", id), email: (journey: string, step: string) => linkCode("journey", journey, step) };

/** The page with the studio's sign-up form on it, made with the page parts. */
export const JOIN = "https://harbourkiln.example/join";

/** A LinkedIn post that went out on the Thursday, with a tagged link to the form. Its first line is its name. */
export function seedPost(db: FakeFirestore, id: string, over: Over = {}, at = "2026-11-12T09:01:00.000Z"): void {
  db.seed("campaign_scheduled_posts", id, {
    tenantId: "ten_kiln",
    workspaceId: "ws_kiln",
    contentPlanId: `plan_${id}`,
    nodeId: id,
    channel: "linkedin",
    jobKind: "publish",
    status: "done",
    dedupeKey: id,
    scheduledAt: at,
    attempts: 1,
    body: `${id}\n\nSix people, six bowls: ${JOIN}`,
    publishedRef: { platform: "linkedin", publishedAt: at },
    linkTag: codeFor.post(id),
    createdAt: "2026-11-01T09:00:00.000Z",
    ...over,
  });
}

/** The brand's newsletter, sent on the Tuesday to 212 people, with a tagged link to the studio's own site. */
export function seedNewsletter(db: FakeFirestore, id: string, over: Over = {}): void {
  db.seed("broadcasts", id, {
    tenantId: "ten_kiln",
    campaignId: null,
    name: "Issue 4",
    subject: id,
    body: `Six people, six bowls: ${JOIN}`,
    status: "sent",
    audienceMode: "newsletter",
    stats: { emailsSent: 212 },
    linkTag: codeFor.newsletter(id),
    sentAt: "2026-11-10T09:00:00.000Z",
    createdAt: "2026-11-01T09:00:00.000Z",
    ...over,
  });
}

/** An article on the studio's own site, live since the Wednesday unless told otherwise. */
export function seedArticle(db: FakeFirestore, id: string, url: string, published = "2026-11-11T08:00:00.000Z", over: Over = {}): void {
  const tenantId = (over.tenantId as string | undefined) ?? "ten_kiln";
  const ws = `ws_${tenantId}`;
  if (!db.raw("workspaces", ws)) db.seed("workspaces", ws, { tenantId, name: "Studio blog", archivedAt: null });
  const blog = { ...BlogArticleMetaSchema.parse({}), live: { url, at: published, by: "check" as const, titleMatched: true }, dates: { published: { at: published, source: "page" as const } } };
  const at = "2026-10-20T08:00:00.000Z";
  db.seed(`workspaces/${ws}/content_plans`, id, { ...samplePlan({ id, tenantId, workspaceId: ws, name: id, createdAt: at, updatedAt: at }, sampleHub({ body: `# ${id}\n\nWear something you can wash.`, blog })), ...over });
}

/** One email of a journey's: sent on the Friday, or what somebody did with it. A second of one kind to one person is another entry's. */
export function seedEmail(db: FakeFirestore, journeyId: string, who: string, over: Over = {}): void {
  const at = (over.createdAt as string | undefined) ?? "2026-11-13T09:00:00.000Z";
  const row = { tenantId: "ten_kiln", campaignId: "", journeyId, nodeId: "e1", signupId: who, variantId: "control", type: "send" as EmailEventType, ts: at, createdAt: at, ...over };
  const id = emailEventId(row);
  db.seed("email_events", db.raw("email_events", id) ? `${id}:${at}` : id, row);
}

/** A journey's email to one of Kiln Club's users, with its clicks tracked. */
export const seedTracked = (db: FakeFirestore, journeyId: string, user: string, over: Over = {}): void => seedEmail(db, journeyId, user, { recipientKind: "product_user", connectionId: CLUB, clicksTracked: true, ...over });

/** A click by one of Kiln Club's users in a journey's email. */
export const seedClick = (db: FakeFirestore, journeyId: string, user: string, at: string, over: Over = {}): void =>
  seedEmail(db, journeyId, user, { type: "click", recipientKind: "product_user", connectionId: CLUB, createdAt: at, ...over });

/** A sign-up on the Friday, on that page, saying nothing of how they got there. */
export function seedSignup(db: FakeFirestore, id: string, over: Over = {}): void {
  db.seed("signups", id, { tenantId: "ten_kiln", campaignId: "cmp_studio", email: `${id}@example.com`, status: "verified_active", pageUrl: JOIN, createdAt: "2026-11-13T12:00:00.000Z", ...over });
}

/** A workshop booked in Kiln Club, at noon on the Friday unless told otherwise. */
export function seedBooking(db: FakeFirestore, id: string, user: string, at = "2026-11-13T12:00:00.000Z", over: Over = {}): void {
  db.seed("product_events", id, { tenantId: "ten_kiln", connectionId: CLUB, productUserId: user, externalUserId: user, messageId: id, type: "track", event: "workshop.booked", payload: {}, timestamp: at, receivedAt: at, applied: true, ...over });
}

/** A journey in Kiln Club, or with a launch a waitlist's welcome journey on the newer engine. */
export function seedJourney(db: FakeFirestore, id: string, name: string, launch?: string, over: Over = {}): void {
  db.seed("lifecycle_journeys", id, { tenantId: "ten_kiln", name, status: "active", connectionId: launch ? "" : CLUB, ...(launch ? { audience: { kind: "waitlist", campaignId: launch } } : {}), draft: { graph: { nodes: [], edges: [] }, pools: [] }, ...over });
}
export const seedLaunch = (db: FakeFirestore, id: string, waitlistName: string, tenantId = "ten_kiln"): void => db.seed("campaigns", id, { tenantId, waitlistName, createdAt: "2026-09-10T09:00:00.000Z" });
