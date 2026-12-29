import { beforeEach, describe, expect, it } from "vitest";
import { LIVE_ARTICLES } from "@/lib/content/blog/freshnessPages";
import { updateJourneyId } from "@/lib/raise/updates/send";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { CLUB, KILN, seedApp, seedKiln } from "./testing/kiln";
import { codeFor, seedArticle, seedEmail, seedJourney, seedLaunch, seedNewsletter, seedPost, seedTracked, WEEK } from "./testing/week";
import { INVESTOR_UPDATES, READ_MAX, wentOut } from "./wentOut";

// One made-up pottery studio, and what it put out in the week of 9 to 15 November 2026.
let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  seedKiln(db);
  seedApp(db);
});
const items = async () => (await wentOut(KILN, WEEK, db)).items;
const titles = async () => (await items()).map((i) => i.title).sort();

describe("posts", () => {
  it("lists the posts LinkedIn and X took, by their first line, with the code in their links", async () => {
    seedPost(db, "A team day in clay");
    seedPost(db, "Glaze week", { channel: "x", publishedRef: { platform: "x", publishedAt: "2026-11-13T09:01:00.000Z", remoteId: "1" }, linkTag: undefined });
    expect(await items()).toEqual([
      { kind: "linkedin", id: "A team day in clay", title: "A team day in clay", at: "2026-11-12T09:01:00.000Z", code: codeFor.post("A team day in clay") },
      { kind: "x", id: "Glaze week", title: "Glaze week", at: "2026-11-13T09:01:00.000Z" },
    ]);
  });

  it("says so of one LinkedIn or X never confirmed, which is kept as failed", async () => {
    for (const platform of ["linkedin", "x"]) seedPost(db, platform, { status: "failed", publishedRef: { platform: `${platform}_unconfirmed`, publishedAt: "2026-11-12T09:01:00.000Z" } });
    expect((await items()).map((i) => [i.kind, i.unconfirmed])).toEqual([["linkedin", true], ["x", true]]);
  });

  it("leaves out what YouGrow didn't send: a post to do by hand, one that failed, one still to go, and jobs about a post", async () => {
    const at = "2026-11-12T09:01:00.000Z";
    seedPost(db, "By hand", { publishedRef: { platform: "manual", publishedAt: at } });
    seedPost(db, "A newsletter piece by hand", { channel: "newsletter", publishedRef: { platform: "manual", publishedAt: at } });
    seedPost(db, "Failed", { status: "failed", publishedRef: null, lastError: "linkedin_not_connected" });
    seedPost(db, "Still to go", { status: "pending", publishedRef: null });
    seedPost(db, "Its comment", { jobKind: "auto_plug_comment", publishedRef: { platform: "x", publishedAt: at } });
    seedPost(db, "Its numbers", { jobKind: "performance_fetch", publishedRef: null });
    expect(await items()).toEqual([]);
  });

  it("goes by when it went out, not when it was due", async () => {
    seedPost(db, "Due the week before, out late", { scheduledAt: "2026-11-04T09:00:00.000Z" });
    seedPost(db, "Due then, out after", { scheduledAt: "2026-11-15T23:59:00.000Z", publishedRef: { platform: "linkedin", publishedAt: WEEK.end } });
    seedPost(db, "In its first moment", {}, WEEK.start);
    seedPost(db, "In its last", {}, "2026-11-15T23:59:59.999Z");
    seedPost(db, "Just before", {}, "2026-11-08T23:59:59.999Z");
    expect(await titles()).toEqual(["Due the week before, out late", "In its first moment", "In its last"]);
  });

  it("is named by its content plan, the only title a post has", async () => {
    seedPost(db, "Six people, six bowls", { workspaceId: "ws_ten_kiln", contentPlanId: "Spring team days" });
    seedArticle(db, "Spring team days", "https://harbourkiln.example/team-days", "2026-01-05");
    expect(await titles()).toEqual(["Spring team days"]);
  });

  it("knows every address in each one's words and in the comment under it, by the code they carry", async () => {
    seedPost(db, "Two links", { body: "Six bowls: https://harbourkiln.example/join?seats=2#form. Prices (https://harbourkiln.example/prices)" });
    seedPost(db, "In the comment", { body: "Link below." });
    seedPost(db, "Its comment", { jobKind: "auto_plug_comment", body: "Book: http://harbourkiln.example/join", linkTag: codeFor.post("In the comment"), publishedRef: null });
    seedPost(db, "No link in it", { body: "Six bowls", linkTag: undefined });
    seedPost(db, "Their post", { tenantId: "ten_other" });
    expect(Object.fromEntries((await wentOut(KILN, WEEK, db)).links)).toEqual({
      [codeFor.post("Two links")]: ["https://harbourkiln.example/join?seats=2#form", "https://harbourkiln.example/prices"],
      [codeFor.post("In the comment")]: ["http://harbourkiln.example/join"],
    });
  });
});

describe("newsletters and broadcasts", () => {
  it("lists the ones sent in the week, with how many they went to", async () => {
    seedNewsletter(db, "Valentine's at the wheel");
    seedNewsletter(db, "To one waitlist", { audienceMode: "launch", campaignId: "cmp_studio", linkTag: undefined, stats: null });
    seedNewsletter(db, "A launch's weekly", { audienceMode: "weekly", campaignId: "cmp_studio", stats: { emailsSent: 0 } });
    seedNewsletter(db, "Before there were kinds", { audienceMode: undefined, campaignId: "cmp_studio" });
    expect((await items()).map(({ title, kind, sent, code }) => [title, kind, sent, code])).toEqual([
      ["Valentine's at the wheel", "newsletter", 212, codeFor.newsletter("Valentine's at the wheel")],
      ["To one waitlist", "broadcast", null, undefined],
      // Mailchimp hasn't said yet: never "to 0 people".
      ["A launch's weekly", "newsletter", null, codeFor.newsletter("A launch's weekly")],
      ["Before there were kinds", "broadcast", 212, codeFor.newsletter("Before there were kinds")],
    ]);
  });

  it("leaves out one that wasn't sent, or went in another week", async () => {
    // Whatever else is on them, only "sent" is sent.
    for (const status of ["draft", "scheduled", "queued", "sending", "failed"]) seedNewsletter(db, status, { status, scheduledAt: "2026-11-10T09:00:00.000Z" });
    seedNewsletter(db, "The week before", { sentAt: "2026-11-08T23:59:59.999Z" });
    seedNewsletter(db, "The week after", { sentAt: WEEK.end });
    expect(await items()).toEqual([]);
  });
});

describe("articles", () => {
  const url = (path: string) => `https://www.harbourkiln.example${path}`;

  it("lists the ones that went live in the week, by a moment or by a day alone", async () => {
    seedArticle(db, "What to wear", url("/what-to-wear/"));
    seedArticle(db, "Monday's", url("/monday"), "2026-11-09");
    seedArticle(db, "Sunday's", url("/sunday"), "2026-11-15");
    seedArticle(db, "The Sunday before", url("/before"), "2026-11-08");
    seedArticle(db, "The Monday after", url("/after"), "2026-11-16");
    const out = await wentOut(KILN, WEEK, db);
    expect(out.items.map((i) => [i.kind, i.id, i.at]).sort()).toEqual([
      ["article", "Monday's", "2026-11-09"],
      ["article", "Sunday's", "2026-11-15"],
      ["article", "What to wear", "2026-11-11T08:00:00.000Z"],
    ]);
    // Every live one is known by its page, whenever it went up, however its address was written.
    expect([...out.articles.keys()].sort()).toEqual(["after", "before", "monday", "sunday", "what-to-wear"].map((p) => `harbourkiln.example/${p}`));
  });

  it("counts a Monday in the brand's own time zone", async () => {
    // 04:30 on the Monday in London is still Sunday in New York.
    seedArticle(db, "Early", url("/early"), "2026-11-09T04:30:00.000Z");
    const { weekOf } = await import("./week");
    expect((await wentOut(KILN, weekOf("2026-W46", "America/New_York"), db)).items).toEqual([]);
    expect((await wentOut(KILN, weekOf("2026-W45", "America/New_York"), db)).items.map((i) => i.title)).toEqual(["Early"]);
  });

  it("knows no page for an article its address can't tell from others", async () => {
    seedArticle(db, "By number", url("/?p=12"));
    seedArticle(db, "Another by number", url("/?p=13"));
    seedArticle(db, "By query", url("/blog.php?id=7"));
    seedArticle(db, "By hash", url("/#/first-class"));
    seedArticle(db, "The front page", url(""));
    // A tag on the address somebody pasted says nothing about the page.
    seedArticle(db, "Tagged", url("/tagged?utm_source=x.com&ref=home"));
    const out = await wentOut(KILN, WEEK, db);
    expect(out.items).toHaveLength(6);
    expect([...out.articles]).toEqual([["harbourkiln.example/tagged", expect.objectContaining({ title: "Tagged" })]]);
  });

  it("lists two plans live at one address once, as the newer plan, and leaves out an archived one", async () => {
    seedArticle(db, "a1", url("/first-class"));
    seedArticle(db, "a2", "https://harbourkiln.example/first-class/", undefined, { createdAt: "2026-11-02T08:00:00.000Z" });
    seedArticle(db, "a3", url("/first-class"));
    seedArticle(db, "a4", url("/gone"), undefined, { status: "archived" });
    expect((await items()).map((i) => i.id)).toEqual(["a2"]);
  });

  it.each(["ws_a", "ws_z"])("lists a page written again in another programme as the newer plan, whichever programme is read first: %s", async (programme) => {
    seedArticle(db, "a1", url("/first-class"));
    db.seed("workspaces", programme, { tenantId: "ten_kiln", name: "New blog", archivedAt: null });
    db.seed(`workspaces/${programme}/content_plans`, "again", { ...db.raw("workspaces/ws_ten_kiln/content_plans", "a1")!, id: "again", workspaceId: programme, createdAt: "2026-11-02T08:00:00.000Z" });
    const out = await wentOut(KILN, WEEK, db);
    expect([out.items.map((i) => i.id), out.articles.get("harbourkiln.example/first-class")?.id]).toEqual([["again"], "again"]);
  });
});

describe("journeys' emails", () => {
  it("is one line a journey, with how many it sent and when the last one went", async () => {
    seedJourney(db, "lcj_first", "First class");
    seedLaunch(db, "cmp_studio", "Studio opening");
    for (const who of ["u1", "u2", "u3"]) seedEmail(db, "lcj_first", who, { connectionId: CLUB, createdAt: `2026-11-1${who.at(-1)}T09:00:00.000Z` });
    seedEmail(db, "invite_cmp_studio", "s1");
    // Opened, clicked or bounced isn't sent.
    for (const type of ["open", "click", "bounce"]) seedEmail(db, "lcj_first", "u1", { type });
    expect((await items()).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { kind: "journey", id: "invite_cmp_studio", title: "Product invite · Studio opening", at: "2026-11-13T09:00:00.000Z", sent: 1 },
      { kind: "journey", id: "lcj_first", title: "First class", at: "2026-11-13T09:00:00.000Z", sent: 3 },
    ]);
  });

  it("is one welcome journey in the week a launch changed engines", async () => {
    seedLaunch(db, "cmp_studio", "Studio opening");
    seedJourney(db, "lcjw_studio", "Welcome", "cmp_studio");
    seedEmail(db, "journey_cmp_studio", "s1", { createdAt: "2026-11-10T09:00:00.000Z" });
    seedEmail(db, "lcjw_studio", "s2", { createdAt: "2026-11-12T09:00:00.000Z" });
    expect(await items()).toEqual([{ kind: "journey", id: "journey_cmp_studio", title: "Welcome & nurture · Studio opening", at: "2026-11-12T09:00:00.000Z", sent: 2 }]);
  });

  it("leaves out a test copy's, the made-up app's and investor updates", async () => {
    seedApp(db, "pcn_staging", { name: "Kiln Club (staging)", environment: null });
    seedApp(db, "pcn_marked", { environment: "staging" });
    seedApp(db, "pcn_sandbox", { kind: "sandbox" });
    // One since cut off still sent what it sent.
    seedApp(db, "pcn_old", { status: "revoked" });
    seedJourney(db, "lcj_first", "First class");
    for (const connectionId of ["pcn_staging", "pcn_marked", "pcn_sandbox", "pcn_old"]) seedEmail(db, "lcj_first", connectionId, { connectionId });
    seedEmail(db, updateJourneyId("cmp_investors"), "s1");
    expect(updateJourneyId("cmp_investors").startsWith(INVESTOR_UPDATES)).toBe(true);
    const out = await wentOut(KILN, WEEK, db);
    expect(out.items.map((i) => [i.id, i.sent])).toEqual([["lcj_first", 1]]);
    expect([...out.tests].sort()).toEqual(["pcn_marked", "pcn_sandbox", "pcn_staging"]);
  });

  it("leaves out what a journey in test sent, and lists the same journey once it is live", async () => {
    seedJourney(db, "lcj_first", "First class");
    for (const who of ["nia", "tom"]) seedTracked(db, "lcj_first", who, { test: true });
    expect(await items()).toEqual([]);
    seedTracked(db, "lcj_first", "u1");
    expect((await items()).map((i) => [i.title, i.sent])).toEqual([["First class", 1]]);
  });

  it("knows the journeys whose every click would reach YouGrow, and whose users got them", async () => {
    for (const id of ["lcj_first", "lcj_mixed", "lcj_shops", "lcj_quiet"]) seedJourney(db, id, id);
    for (const who of ["u1", "u2"]) seedTracked(db, "lcj_first", who);
    seedTracked(db, "lcj_first", "nia", { test: true, clicksTracked: false }); // A test says nothing of the rest.
    seedTracked(db, "lcj_mixed", "u1");
    seedTracked(db, "lcj_mixed", "u2", { clicksTracked: false });
    seedTracked(db, "lcj_mixed", "u3");
    seedTracked(db, "lcj_shops", "u1", { connectionId: "pcn_shop" });
    seedEmail(db, "lcj_quiet", "u1", { connectionId: CLUB, recipientKind: "product_user" });
    expect([...(await wentOut(KILN, WEEK, db)).tracked]).toEqual([["lcj_first", CLUB], ["lcj_shops", "pcn_shop"]]);
  });

  it("still lists a journey that has been deleted", async () => {
    seedEmail(db, "lcj_gone", "u1", { connectionId: CLUB });
    expect(await items()).toEqual([expect.objectContaining({ id: "lcj_gone", title: "A deleted journey", sent: 1 })]);
  });

  it("counts the week's own, to the moment", async () => {
    seedJourney(db, "lcj_first", "First class");
    for (const at of [WEEK.start, "2026-11-15T23:59:59.999Z", "2026-11-08T23:59:59.999Z", WEEK.end]) seedEmail(db, "lcj_first", at, { createdAt: at });
    expect((await items()).map((i) => i.sent)).toEqual([2]);
  });
});

it("never lists another brand's", async () => {
  const theirs = { tenantId: "ten_other" };
  seedPost(db, "Their post", theirs);
  seedNewsletter(db, "Their newsletter", theirs);
  seedArticle(db, "Their article", "https://other.example/theirs", undefined, theirs);
  seedEmail(db, "lcj_theirs", "u1", theirs);
  const out = await wentOut(KILN, WEEK, db);
  expect([out.items, [...out.articles]]).toEqual([[], []]);
});

it.each(["campaign_scheduled_posts", "broadcasts", "workspaces", "workspaces/ws_ten_kiln/content_plans", "email_events", "product_connections", "lifecycle_journeys", "campaigns"])("throws when %s can't be read, so a quiet week is never kept for a busy one", async (collection) => {
  seedLaunch(db, "cmp_studio", "Studio opening");
  seedJourney(db, "lcj_first", "First class");
  seedArticle(db, "What to wear", "https://harbourkiln.example/what-to-wear");
  seedEmail(db, "lcj_first", "u1");
  seedEmail(db, "journey_cmp_studio", "s1");
  await expect(wentOut(KILN, WEEK, db)).resolves.toBeTruthy();
  await expect(wentOut(KILN, WEEK, failingFirestore(db, { collections: [collection] }))).rejects.toThrow(collection);
});

it.each<[string, number, (i: number) => void]>([
  ["posts", READ_MAX.posts, (i) => seedPost(db, `p${i}`, { jobKind: "performance_fetch" })],
  ["newsletters", READ_MAX.broadcasts, (i) => seedNewsletter(db, `n${i}`, { sentAt: "2026-10-06T09:00:00.000Z" })],
  ["emails", READ_MAX.emails, (i) => seedEmail(db, "lcj_first", `u${i}`)],
  ["plans in one programme", LIVE_ARTICLES.PLANS_PER_PROGRAMME, (i) => seedArticle(db, `a${i}`, `https://harbourkiln.example/a${i}`, undefined, { status: "archived" })],
  ["programmes", LIVE_ARTICLES.MAX_PROGRAMMES + 1, (i) => db.seed("workspaces", `ws_${i}`, { tenantId: "ten_kiln", name: `Programme ${i}`, archivedAt: null })],
])("says so when there are more %s than it reads", async (_what, most, seed) => {
  seedJourney(db, "lcj_first", "First class");
  db.seed("workspaces", "ws_put_away", { tenantId: "ten_kiln", name: "Last year", archivedAt: "2026-01-05T09:00:00.000Z" });
  for (let i = 1; i < most; i++) seed(i);
  expect((await wentOut(KILN, WEEK, db)).capped).toBe(false);
  seed(most);
  expect((await wentOut(KILN, WEEK, db)).capped).toBe(true);
});
