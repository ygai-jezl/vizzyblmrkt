import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answer as google } from "@/lib/connectors/testing/providers";
import { seedSite, siteCatalog, siteLive, type AskedOf, type Did, type MadeUpSite } from "@/lib/connectors/testing/siteActions";
import { failingDocReads, failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { ResultNumber } from "@/lib/types/brandResult";
import { cameFrom, ITEMS_MAX, ROWS_MAX, type WeekTrace } from "./cameFrom";
import { countWeek, type CountDeps, type WeekCount } from "./count";
import { BOOKINGS, KILN, ORDERS, OTHER, seedApp, seedKiln } from "./testing/kiln";
import { codeFor, seedArticle, seedBooking, seedClick, seedEmail, seedJourney, seedLaunch, seedNewsletter, seedPost, seedSignup, seedTracked, WEEK } from "./testing/week";
import { weekOf } from "./week";
import { wentOut } from "./wentOut";

// The same made-up studio and week as wentOut.test.ts: here, what came from it all.
let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  seedKiln(db);
  seedApp(db);
});
const SIGNUPS: ResultNumber = { kind: "signups" };
const at = "2026-09-01T00:00:00.000Z";
const pickOf = (number: ResultNumber) => ({ number, name: "n", source: "s", at });
const counted = (ctx: TenantContext, number: ResultNumber) => countWeek(ctx, { createdAt: at }, pickOf(number), WEEK, { db });
/** The week as it would be kept: counted, listed and traced, with the count and the parts checked against each other. */
async function trace(number: ResultNumber, ctx = KILN): Promise<WeekTrace & { count: WeekCount }> {
  const count = await counted(ctx, number);
  const t = await cameFrom(ctx, pickOf(number), count, WEEK, await wentOut(ctx, WEEK, db), { db });
  if (t.traced !== null) expect(t.items.reduce((n, i) => n + (i.came ?? 0), 0) + (t.more?.came ?? 0)).toBe(t.traced);
  return { ...t, count };
}
const rows = (t: WeekTrace) => t.items.map((i) => [i.title, i.came, ...(i.earlier ? ["earlier"] : [])]);
type Fields = Record<string, unknown>;

describe("sign-ups", () => {
  const by = (code: string, over: Fields = {}) => ({ utm: { source: "linkedin", content: code }, ...over });

  it("counts them by the tag on the link they came by, and says none was traced only to a post that carried one", async () => {
    seedPost(db, "A team day in clay");
    seedPost(db, "Glaze week", { publishedRef: { platform: "linkedin", publishedAt: "2026-11-13T09:01:00.000Z" } });
    seedPost(db, "No link in it", { linkTag: undefined, publishedRef: { platform: "x", publishedAt: "2026-11-14T09:01:00.000Z" } });
    seedNewsletter(db, "Valentine's at the wheel");
    seedSignup(db, "s1", by(codeFor.post("A team day in clay")));
    seedSignup(db, "s2", by(` ${codeFor.post("A team day in clay")} `));
    seedSignup(db, "s3");
    seedSignup(db, "s4", { utm: { source: "linkedin", campaign: "somebody-elses-tag", content: "blue-button" } });
    const t = await trace(SIGNUPS);
    // In the order they went out. A newsletter's readers have already joined, so none says nothing.
    expect(rows(t)).toEqual([["Valentine's at the wheel", null], ["A team day in clay", 2], ["Glaze week", 0], ["No link in it", null]]);
    expect([t.count, t.traced, t.more, t.capped]).toEqual([{ state: "counted", value: 4 }, 2, null, false]);
  });

  const SITE = "https://harbourkiln.example";
  const ARTICLE = `${SITE}/what-to-wear`;

  it("says none was traced to a post whoever is left untold, and wherever its links go", async () => {
    seedPost(db, "A team day in clay", { body: `A team day in clay\n\nWhat to wear: ${ARTICLE}` });
    seedPost(db, "Glaze week", { body: "Glaze week\n\nThe link is in the comments." }, "2026-11-13T09:01:00.000Z");
    // Through the studio's own form, over from another page of its site, and from LinkedIn with no tag left: any of them may have been either post's.
    for (const [id, over] of Object.entries<Fields>({ s1: { joinedVia: "site" }, s2: { referrerUrl: `${SITE}/prices` }, s3: { referrerUrl: "https://www.linkedin.com/" } })) seedSignup(db, id, over);
    const t = await trace(SIGNUPS);
    expect([rows(t), t.traced, t.count]).toEqual([[["A team day in clay", 0], ["Glaze week", 0]], 0, { state: "counted", value: 3 }]);
  });

  it("counts somebody for the post that sent them to the page before the form", async () => {
    const code = codeFor.post("A team day in clay");
    const tagged = `${ARTICLE}?utm_source=linkedin&utm_medium=social&utm_campaign=wear&utm_content=${code}`;
    seedArticle(db, "What to wear", ARTICLE);
    seedPost(db, "A team day in clay", { body: `A team day in clay\n\n${ARTICLE}` });
    seedPost(db, "Glaze week", {}, "2026-11-13T09:01:00.000Z");
    seedSignup(db, "read it, then joined", { referrerUrl: tagged });
    seedSignup(db, "by the site's own button, with a tag of its own", { referrerUrl: tagged, utm: { source: "blog", content: "blue-button" } });
    seedSignup(db, "a tag that names nothing here, then ours", { referrerUrl: tagged, utm: { content: "yg-00000000" } });
    // The page they signed up on goes first.
    seedSignup(db, "by the other post", { referrerUrl: tagged, utm: { content: codeFor.post("Glaze week") } });
    // Three of them were seen on the article, so none isn't said of it, though each is counted for the post before it.
    seedPost(db, "Open day", {}, "2026-11-14T09:01:00.000Z");
    expect(rows(await trace(SIGNUPS))).toEqual([["What to wear", null], ["A team day in clay", 3], ["Glaze week", 1], ["Open day", 0]]);
  });

  it("says none of everything in a week nobody signed up", async () => {
    seedPost(db, "No link in it", { body: "No link in it", linkTag: undefined });
    seedNewsletter(db, "Valentine's at the wheel");
    seedArticle(db, "What to wear", ARTICLE);
    seedJourney(db, "lcj_first", "First class");
    seedTracked(db, "lcj_first", "u0", { clicksTracked: false });
    const t = await trace(SIGNUPS);
    expect([t.items.map((i) => i.came), t.traced]).toEqual([[0, 0, 0, 0], 0]);
  });

  it("says nothing beside a post with no tag, or beside what only went to people who have joined", async () => {
    seedPost(db, "A team day in clay", { linkTag: undefined });
    seedNewsletter(db, "Valentine's at the wheel");
    seedJourney(db, "lcj_first", "First class");
    seedTracked(db, "lcj_first", "u0");
    for (const id of ["s1", "s2", "s3"]) seedSignup(db, id, { referrerUrl: "https://www.linkedin.com/" });
    const t = await trace(SIGNUPS);
    expect([rows(t), t.traced, t.count]).toEqual([[["Valentine's at the wheel", null], ["A team day in clay", null], ["First class", null]], 0, { state: "counted", value: 3 }]);
  });

  it("counts one a newsletter, a broadcast or a journey's email did bring", async () => {
    seedNewsletter(db, "Valentine's at the wheel");
    seedNewsletter(db, "Doors at ten", { audienceMode: "launch", sentAt: "2026-11-11T09:00:00.000Z" });
    seedLaunch(db, "cmp_studio", "Studio opening");
    db.seed("journeys", "journey_cmp_studio", { tenantId: "ten_kiln", campaignId: "cmp_studio", status: "active", graph: { nodes: [{ id: "e1", type: "email", data: { subject: "You're in" } }], edges: [] } });
    seedEmail(db, "journey_cmp_studio", "s0");
    seedSignup(db, "s1", by(codeFor.newsletter("Valentine's at the wheel")));
    seedSignup(db, "s2", by(codeFor.newsletter("Doors at ten")));
    seedSignup(db, "s3", by(codeFor.email("journey_cmp_studio", "e1")));
    expect(rows(await trace(SIGNUPS))).toEqual([["Valentine's at the wheel", 1], ["Doors at ten", 1], ["Welcome & nurture · Studio opening", 1]]);
  });

  it("goes by the article somebody signed up on or came straight from, whenever it went up, unless a tag brought them", async () => {
    const page = "https://harbourkiln.example/what-to-wear";
    seedArticle(db, "What to wear", page, "2026-11-03");
    seedArticle(db, "New, and nothing yet", "https://harbourkiln.example/new");
    seedPost(db, "A team day in clay");
    seedSignup(db, "on it", { pageUrl: `${page}/` });
    seedSignup(db, "from it", { referrerUrl: "https://www.harbourkiln.example/what-to-wear?utm_source=x.com#prices" });
    seedSignup(db, "from it to the form", { pageUrl: "https://harbourkiln.example/join", referrerUrl: page });
    seedSignup(db, "a post sent them to it", { ...by(codeFor.post("A team day in clay")), pageUrl: page });
    seedSignup(db, "another page", { pageUrl: "https://harbourkiln.example/what-to-wear-in-winter" });
    seedSignup(db, "only the site", { referrerUrl: "https://harbourkiln.example/" });
    seedSignup(db, "not an address", { referrerUrl: "about:blank" });
    seedSignup(db, "somebody else's page", { referrerUrl: "https://other.example/what-to-wear" });
    const t = await trace(SIGNUPS);
    expect(rows(t)).toEqual([["New, and nothing yet", 0], ["A team day in clay", 1], ["What to wear", 3, "earlier"]]);
    expect([t.count, t.traced]).toEqual([{ state: "counted", value: 8 }, 4]);
  });

  it("goes by the article somebody signed up on before the one they came from, and says none of neither", async () => {
    seedArticle(db, "What to wear", ARTICLE);
    seedArticle(db, "First class", `${SITE}/first-class`);
    seedSignup(db, "s1", { pageUrl: ARTICLE, referrerUrl: `${SITE}/first-class` });
    expect(rows(await trace(SIGNUPS))).toEqual([["First class", null], ["What to wear", 1]]);
  });

  it("says nothing beside a post that sent somebody on their way, when another post's link brought them to the form", async () => {
    seedPost(db, "A team day in clay");
    seedPost(db, "Glaze week", {}, "2026-11-13T09:01:00.000Z");
    seedPost(db, "Open day", {}, "2026-11-14T09:01:00.000Z");
    seedSignup(db, "s1", { ...by(codeFor.post("Glaze week")), referrerUrl: `${SITE}/?utm_content=${codeFor.post("A team day in clay")}` });
    expect(rows(await trace(SIGNUPS))).toEqual([["A team day in clay", null], ["Glaze week", 1], ["Open day", 0]]);
  });

  it("says none was traced to an article only when its page can be told from others", async () => {
    seedArticle(db, "What to wear", ARTICLE);
    seedArticle(db, "By number", `${SITE}/?p=12`, "2026-11-12T08:00:00.000Z");
    seedSignup(db, "s1");
    expect(rows(await trace(SIGNUPS))).toEqual([["What to wear", 0], ["By number", null]]);
  });

  it("calls nothing earlier that went out in the week, however long it had been due", async () => {
    // Held up since September, so it isn't among the posts looked for: the tag on it finds it.
    seedPost(db, "Held up", { scheduledAt: "2026-09-20T09:00:00.000Z" });
    seedSignup(db, "s1", by(codeFor.post("Held up")));
    expect(rows(await trace(SIGNUPS))).toEqual([["Held up", 1]]);
  });

  it("lists what went out before and still brought somebody, the most first, and never what brought nobody", async () => {
    const before = "2026-10-20T09:00:00.000Z";
    seedPost(db, "Old and quiet", {}, before);
    seedPost(db, "Old post", {}, before);
    seedNewsletter(db, "Old newsletter", { sentAt: before });
    seedJourney(db, "lcj_first", "First class", undefined, { draft: { graph: { nodes: [{ id: "e1", type: "email", data: {} }], edges: [] }, pools: [] } });
    seedPost(db, "This week's");
    seedSignup(db, "s1", by(codeFor.post("Old post")));
    for (const id of ["s2", "s3"]) seedSignup(db, id, by(codeFor.newsletter("Old newsletter")));
    seedSignup(db, "s4", by(codeFor.email("lcj_first", "e1")));
    expect(rows(await trace(SIGNUPS))).toEqual([["This week's", 0], ["Old newsletter", 2, "earlier"], ["First class", 1, "earlier"], ["Old post", 1, "earlier"]]);
  });

  it("never calls the week's own earlier, by whichever clock its day is told", async () => {
    // New York's Monday begins at five in the morning in London, and this article only says its day.
    const week = weekOf("2026-W46", "America/New_York");
    seedArticle(db, "Monday's", "https://harbourkiln.example/monday", "2026-11-09");
    const t = await cameFrom(KILN, pickOf(SIGNUPS), { state: "counted", value: 1 }, week, await wentOut(KILN, week, db), { db });
    expect(rows(t)).toEqual([["Monday's", 0]]);
  });

  it("can't trace a tag that names nothing here: deleted, typed, or another brand's", async () => {
    seedPost(db, "Theirs", { tenantId: "ten_other" });
    seedSignup(db, "s1", by(codeFor.post("Theirs")));
    seedSignup(db, "s2", by("yg-00000000"));
    const t = await trace(SIGNUPS);
    expect([t.items, t.traced, t.count]).toEqual([[], 0, { state: "counted", value: 2 }]);
  });

  it("never looks at an investor's sign-up, one from another week, or another brand's", async () => {
    seedPost(db, "A team day in clay");
    const code = codeFor.post("A team day in clay");
    db.seed("campaigns", "ul-investors", { tenantId: "ten_kiln", raiseUpdates: true, createdAt: at });
    seedSignup(db, "an investor", by(code, { campaignId: "ul-investors" }));
    seedSignup(db, "the week before", by(code, { createdAt: "2026-11-08T23:59:59.999Z" }));
    seedSignup(db, "the week after", by(code, { createdAt: WEEK.end }));
    seedSignup(db, "theirs", by(code, { tenantId: "ten_other" }));
    seedSignup(db, "ours, not confirmed yet", by(code, { status: "unverified", createdAt: WEEK.start }));
    const t = await trace(SIGNUPS);
    expect([rows(t), t.count]).toEqual([[["A team day in clay", 1]], { state: "counted", value: 1 }]);
    // Their sign-up came by our tag on a site we share: it isn't ours to count, and names nothing of theirs.
    const other = await trace(SIGNUPS, OTHER);
    expect([other.items, other.traced, other.count]).toEqual([[], 0, { state: "counted", value: 1 }]);
  });

  it("starts over when somebody is removed while it is being counted", async () => {
    seedPost(db, "A team day in clay");
    seedSignup(db, "s1", by(codeFor.post("A team day in clay")));
    const out = await wentOut(KILN, WEEK, db);
    await expect(cameFrom(KILN, pickOf(SIGNUPS), { state: "counted", value: 0 }, WEEK, out, { db })).rejects.toThrow("changed");
  });
});

describe("an app's own event", () => {
  const NUMBER = BOOKINGS.number;
  beforeEach(() => {
    seedJourney(db, "lcj_first", "First class");
    seedJourney(db, "lcj_back", "Come back soon");
    seedTracked(db, "lcj_first", "u0");
    seedBooking(db, "b0", "u0", "2026-10-20T12:00:00.000Z"); // It had sent some before.
  });

  it("counts somebody who clicked in an email and then did it within a day, for the last email they clicked in", async () => {
    seedClick(db, "lcj_first", "u1", "2026-11-13T09:00:00.000Z");
    seedBooking(db, "b1", "u1");
    seedClick(db, "lcj_first", "u2", "2026-11-13T09:00:00.000Z");
    seedClick(db, "lcj_back", "u2", "2026-11-13T11:00:00.000Z");
    seedBooking(db, "b2", "u2");
    seedBooking(db, "b3", "u3");
    const t = await trace(NUMBER);
    expect(rows(t)).toEqual([["First class", 1], ["Come back soon", 1, "earlier"]]);
    expect([t.count, t.traced]).toEqual([{ state: "counted", value: 3 }, 2]);
  });

  it("needs the click first, and no more than a day before", async () => {
    const noon = Date.parse("2026-11-13T12:00:00.000Z");
    const cases: Array<[string, number, number]> = [["a day", -86_400_000, 1], ["longer", -86_400_001, 0], ["the same moment", 0, 1], ["after", 1, 0]];
    for (const [name, gap] of cases) {
      seedClick(db, "lcj_first", name, new Date(noon + gap).toISOString());
      seedBooking(db, name, name);
    }
    expect((await trace(NUMBER)).traced).toBe(cases.reduce((n, [, , came]) => n + came, 0));
  });

  it("counts one person once, however often they did it, and by whichever record of them there is", async () => {
    const personId = "ct_nia";
    seedClick(db, "lcj_first", "u1", "2026-11-13T09:00:00.000Z");
    for (const id of ["b1", "b2", "b3"]) seedBooking(db, id, "u1");
    // The same person in People: clicked as a sign-up, did it as a user of the app, on two accounts.
    seedEmail(db, "lcj_back", "sgn_nia", { type: "click", personId, createdAt: "2026-11-13T10:00:00.000Z" });
    seedBooking(db, "b4", "u4", undefined, { personId });
    seedBooking(db, "b5", "u5", undefined, { personId });
    const t = await trace(NUMBER);
    expect(rows(t)).toEqual([["First class", 1], ["Come back soon", 1, "earlier"]]);
    expect([t.count, t.traced]).toEqual([{ state: "counted", value: 5 }, 2]);
  });

  it("never counts a click by itself, or somebody else's", async () => {
    seedClick(db, "lcj_first", "u1", "2026-11-13T09:00:00.000Z");
    seedClick(db, "lcj_first", "u2", "2026-11-13T09:00:00.000Z", { connectionId: "pcn_other" });
    seedClick(db, "lcj_first", "u2", "2026-11-13T09:30:00.000Z", { recipientKind: "signup", connectionId: undefined });
    seedClick(db, "lcj_first", "u2", "2026-11-13T09:45:00.000Z", { tenantId: "ten_other" });
    seedClick(db, "lcj_first", "u2", "2026-11-13T10:00:00.000Z", { type: "open" });
    seedBooking(db, "b2", "u2");
    const t = await trace(NUMBER);
    expect([rows(t), t.traced, t.count]).toEqual([[["First class", 0]], 0, { state: "counted", value: 1 }]);
  });

  it("leaves out a click in an investor update or a test copy's email", async () => {
    seedApp(db, "pcn_staging", { environment: "staging" });
    const personId = "ct_nia";
    seedEmail(db, "raise_update_cmp_investors", "sgn_nia", { type: "click", personId, createdAt: "2026-11-13T10:00:00.000Z" });
    seedClick(db, "lcj_first", "their staging account", "2026-11-13T10:00:00.000Z", { connectionId: "pcn_staging", personId });
    seedBooking(db, "b1", "u1", undefined, { personId });
    expect((await trace(NUMBER)).traced).toBe(0);
  });

  it("goes by when it happened, as the app says, when the app told us later", async () => {
    // Clicked at nine, booked at ten, and sent over in a batch two days on.
    seedClick(db, "lcj_first", "u1", "2026-11-11T09:00:00.000Z");
    seedBooking(db, "b1", "u1", "2026-11-13T12:00:00.000Z", { timestamp: "2026-11-11T10:00:00.000Z" });
    // An app whose clock runs ahead, or says nothing readable: when it told us.
    seedClick(db, "lcj_first", "u2", "2026-11-13T11:00:00.000Z");
    seedBooking(db, "b2", "u2", "2026-11-13T12:00:00.000Z", { timestamp: "2027-11-13T12:00:00.000Z" });
    seedClick(db, "lcj_first", "u3", "2026-11-13T11:00:00.000Z");
    seedBooking(db, "b3", "u3", "2026-11-13T12:00:00.000Z", { timestamp: "yesterday" });
    expect(rows(await trace(NUMBER))).toEqual([["First class", 3]]);
  });

  it("finds a click from the day before the week, and one YouGrow heard of after it", async () => {
    seedClick(db, "lcj_first", "u1", "2026-11-08T20:00:00.000Z");
    seedBooking(db, "b1", "u1", WEEK.start);
    seedClick(db, "lcj_first", "u2", "2026-11-15T23:00:00.000Z", { createdAt: "2026-11-16T04:00:00.000Z", ts: "2026-11-15T23:00:00.000Z" });
    seedBooking(db, "b2", "u2", "2026-11-15T23:30:00.000Z");
    expect((await trace(NUMBER)).traced).toBe(2);
  });

  it("gives posts, newsletters and articles no count: the app can't see where somebody came from", async () => {
    // Out on the Saturday, after the journey's last email: journeys still come last, as they run all week.
    seedPost(db, "A team day in clay", {}, "2026-11-14T09:01:00.000Z");
    seedNewsletter(db, "Valentine's at the wheel");
    seedArticle(db, "What to wear", "https://harbourkiln.example/what-to-wear");
    seedClick(db, "lcj_first", "u1", "2026-11-13T09:00:00.000Z");
    seedBooking(db, "b1", "u2");
    expect(rows(await trace(NUMBER))).toEqual([["Valentine's at the wheel", null], ["What to wear", null], ["A team day in clay", null], ["First class", 0]]);
    // With nobody to have come from anywhere, none is true of them too.
    db.cols.get("product_events")!.delete("b1");
    expect((await trace(NUMBER)).items.map((i) => i.came)).toEqual([0, 0, 0, 0]);
  });

  it("says none was traced to a journey only while opens or clicks reach YouGrow at all", async () => {
    seedBooking(db, "b1", "u1");
    expect(rows(await trace(NUMBER))).toEqual([["First class", null]]);
    seedEmail(db, "lcj_first", "long ago", { type: "open", createdAt: "2026-10-02T09:00:00.000Z" });
    expect(rows(await trace(NUMBER))).toEqual([["First class", 0]]);
  });

  it("counts somebody brought by two journeys once, for the first, and says none of neither", async () => {
    // Ana booked on the Monday from one email, and again on the Thursday from another journey's.
    seedJourney(db, "lcj_quiet", "Quiet month");
    for (const journey of ["lcj_back", "lcj_quiet"]) seedTracked(db, journey, "u9");
    seedClick(db, "lcj_first", "ana", "2026-11-09T10:00:00.000Z");
    seedBooking(db, "b1", "ana", "2026-11-09T10:05:00.000Z");
    seedTracked(db, "lcj_back", "ana");
    seedClick(db, "lcj_back", "ana", "2026-11-12T10:00:00.000Z");
    seedBooking(db, "b2", "ana", "2026-11-12T10:05:00.000Z");
    let t = await trace(NUMBER);
    expect([rows(t), t.traced, t.count]).toEqual([[["First class", 1], ["Come back soon", null], ["Quiet month", 0]], 1, { state: "counted", value: 2 }]);
    // Unless that second click was only in a test.
    db.cols.get("email_events")!.clear();
    for (const journey of ["lcj_first", "lcj_quiet", "lcj_back"]) seedTracked(db, journey, "u9");
    seedClick(db, "lcj_first", "ana", "2026-11-09T10:00:00.000Z");
    seedTracked(db, "lcj_back", "ana", { test: true });
    seedClick(db, "lcj_back", "ana", "2026-11-12T10:00:00.000Z");
    t = await trace(NUMBER);
    expect(Object.fromEntries(rows(t) as Array<[string, number]>)).toEqual({ "First class": 1, "Come back soon": 0, "Quiet month": 0 });
  });

  it("says nothing beside another app's journey, whose users the number says nothing of", async () => {
    seedApp(db, "pcn_shop", { name: "Kiln Shop" });
    seedJourney(db, "lcj_shop", "Come and buy");
    seedTracked(db, "lcj_shop", "u1", { connectionId: "pcn_shop" });
    seedEmail(db, "lcj_first", "long ago", { type: "open", createdAt: "2026-10-02T09:00:00.000Z" });
    seedBooking(db, "b1", "u1");
    // Its users may use Kiln Club by another name, so nobody would know.
    expect(rows(await trace(NUMBER))).toEqual([["Come and buy", null], ["First class", 0]]);
  });

  it("finds the click behind something the app told of up to a day before the week, and no older one", async () => {
    seedClick(db, "lcj_first", "u1", "2026-11-07T10:00:00.000Z");
    seedBooking(db, "b1", "u1", "2026-11-09T08:00:00.000Z", { timestamp: "2026-11-08T09:00:00.000Z" });
    expect(rows(await trace(NUMBER))).toEqual([["First class", 1]]);
    // Clicked at eleven on the Friday, booked at noon, and told on the Monday.
    seedClick(db, "lcj_first", "u2", "2026-11-06T11:00:00.000Z");
    seedBooking(db, "b1", "u2", "2026-11-09T08:00:00.000Z", { timestamp: "2026-11-06T12:00:00.000Z" });
    expect(rows(await trace(NUMBER))).toEqual([["First class", 0]]);
  });

  it("says nothing beside a journey whose clicks weren't tracked, or that only went to people on a waitlist", async () => {
    seedEmail(db, "lcj_first", "long ago", { type: "open", createdAt: "2026-10-02T09:00:00.000Z" });
    seedJourney(db, "lcj_untracked", "Untracked");
    for (const over of [{ clicksTracked: false }, { clicksTracked: undefined }]) seedTracked(db, "lcj_untracked", `u${String(over.clicksTracked)}`, over);
    seedJourney(db, "lcj_waitlist", "Waitlist");
    seedTracked(db, "lcj_waitlist", "s1", { recipientKind: "signup", connectionId: undefined });
    seedBooking(db, "b1", "u8");
    const said = async () => Object.fromEntries(rows(await trace(NUMBER)) as Array<[string, number | null]>);
    expect(await said()).toEqual({ "First class": 0, Untracked: null, Waitlist: null });
    // One of its emails is enough to say that nobody was traced to it, and what did come from it is counted.
    seedTracked(db, "lcj_untracked", "u9");
    expect(await said()).toEqual({ "First class": 0, Untracked: 0, Waitlist: null });
    seedClick(db, "lcj_untracked", "u8", "2026-11-13T10:00:00.000Z");
    expect(await said()).toEqual({ "First class": 0, Untracked: 1, Waitlist: null });
  });

  it("never credits a click in a journey's test, and finds the real one before it", async () => {
    // Nia tries out a new journey on herself and books a place to see that it works.
    seedTracked(db, "lcj_back", "nia", { test: true });
    seedClick(db, "lcj_back", "nia", "2026-11-13T11:30:00.000Z");
    seedBooking(db, "b1", "nia");
    let t = await trace(NUMBER);
    expect([rows(t), t.traced]).toEqual([[["First class", 0]], 0]);
    // Two tests, and before both of them the email everybody gets.
    seedJourney(db, "lcj_third", "Third class");
    seedTracked(db, "lcj_third", "nia", { test: true });
    seedClick(db, "lcj_third", "nia", "2026-11-13T11:00:00.000Z");
    seedTracked(db, "lcj_first", "nia");
    seedClick(db, "lcj_first", "nia", "2026-11-13T10:00:00.000Z");
    t = await trace(NUMBER);
    expect([rows(t), t.traced]).toEqual([[["First class", 1]], 1]);
  });

  it("counts somebody with two accounts once, though each account names another record of them", async () => {
    for (const [who, personId] of [["u1", "ct_marta"], ["u2", "ct_marta_2"]] as const) seedClick(db, "lcj_first", who, "2026-11-13T08:00:00.000Z", { personId });
    seedBooking(db, "b1", "u1", "2026-11-13T09:00:00.000Z", { personId: "ct_marta" });
    seedBooking(db, "b2", "u1", "2026-11-13T10:00:00.000Z", { personId: "ct_marta_2" });
    seedBooking(db, "b3", "u2", "2026-11-13T11:00:00.000Z", { personId: "ct_marta_2" });
    const t = await trace(NUMBER);
    expect([t.count, t.traced]).toEqual([{ state: "counted", value: 3 }, 1]);
  });
});

describe("something done on the brand's site", () => {
  const SITE = "https://harbourkiln.example";
  const ARTICLE = `${SITE}/journal/what-to-wear`;
  const PICK = { ...ORDERS, at };
  const order = (over: Partial<Did> = {}): Did => ({ action: "order_placed", on: "2026-11-13", ...over });
  const NOW = new Date("2026-11-18T09:00:00.000Z");
  beforeEach(async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    await seedSite(KILN, db);
  });
  afterEach(() => vi.unstubAllEnvs());
  const depsOf = (did: readonly Did[], site: Partial<MadeUpSite> = {}): CountDeps => ({ db, now: NOW, catalog: siteCatalog, live: siteLive(did, { now: NOW, ...site }) });
  /** The week counted and then traced, with the parts checked against the whole. */
  async function traceOrders(did: readonly Did[], site: Partial<MadeUpSite> = {}, over: CountDeps = {}) {
    const deps = { ...depsOf(did, site), ...over };
    const count = await countWeek(KILN, { createdAt: at }, PICK, WEEK, deps);
    const t = await cameFrom(KILN, PICK, count, WEEK, await wentOut(KILN, WEEK, db), deps);
    if (t.traced !== null) expect(t.items.reduce((n, i) => n + (i.came ?? 0), 0) + (t.more?.came ?? 0)).toBe(t.traced);
    return { ...t, value: count.state === "counted" ? count.value : count };
  }

  it("counts each time for the link its visit is put down to, in a post or an email alike", async () => {
    seedPost(db, "A team day in clay");
    seedPost(db, "Glaze week", {}, "2026-11-13T09:01:00.000Z");
    seedPost(db, "No link in it", { linkTag: undefined }, "2026-11-14T09:01:00.000Z");
    seedNewsletter(db, "Valentine's at the wheel");
    seedNewsletter(db, "Studio news", { audienceMode: "segment", sentAt: "2026-11-11T09:00:00.000Z" });
    seedJourney(db, "lcj_first", "First class");
    seedTracked(db, "lcj_first", "u0");
    const t = await traceOrders([
      order({ tag: codeFor.post("A team day in clay"), page: "/shop", times: 2 }),
      // The same post on another day, to another page.
      order({ tag: codeFor.post("A team day in clay"), on: "2026-11-14" }),
      // A newsletter's readers have joined, and still place orders.
      order({ tag: codeFor.newsletter("Valentine's at the wheel"), page: "/shop", times: 3 }),
      order({ tag: "blue-button", page: "/shop" }),
      order({ page: "/shop", times: 4 }),
      order(),
    ]);
    // Of a journey only what it brought is said: whether its emails carried a tag isn't known here.
    expect(rows(t)).toEqual([["Valentine's at the wheel", 3], ["Studio news", 0], ["A team day in clay", 3], ["Glaze week", 0], ["No link in it", null], ["First class", null]]);
    expect([t.value, t.traced, t.capped, t.unread]).toEqual([12, 6, false, undefined]);
  });

  it("counts it for a journey whose email brought the visit, and for what went out before the week", async () => {
    seedJourney(db, "lcj_first", "First class", undefined, { draft: { graph: { nodes: [{ id: "e1", type: "email", data: { subject: "Your first class" } }], edges: [] }, pools: [] } });
    seedTracked(db, "lcj_first", "u0");
    seedPost(db, "An older post", {}, "2026-10-20T09:00:00.000Z");
    const t = await traceOrders([order({ tag: codeFor.email("lcj_first", "e1") }), order({ tag: codeFor.post("An older post"), times: 2 }), order({ tag: "yg-00000000", times: 5 })]);
    // A code that names nothing here says nothing.
    expect([rows(t), t.value, t.traced]).toEqual([[["First class", 1], ["An older post", 2, "earlier"]], 8, 3]);
  });

  it("counts it for the article the visit began on, and for the link that brought them there first", async () => {
    seedArticle(db, "What to wear", `${ARTICLE}/`);
    seedArticle(db, "How a kiln works", `https://www.harbourkiln.example/journal/how-a-kiln-works`, "2026-10-01T08:00:00.000Z");
    seedPost(db, "A team day in clay", { body: `A team day in clay\n\n${ARTICLE}` });
    const wear = await traceOrders([order({ page: "/journal/what-to-wear" }), order({ page: "/journal/what-to-wear/", times: 2 }), order({ page: "/journal/how-a-kiln-works", times: 4 }), order({ page: "/journal" }), order({ page: "/" })]);
    expect([rows(wear), wear.value, wear.traced]).toEqual([[["What to wear", 3], ["A team day in clay", 0], ["How a kiln works", 4, "earlier"]], 9, 7]);
    // Somebody was on the article, though the post brought them: none isn't said of it.
    const tagged = await traceOrders([order({ tag: codeFor.post("A team day in clay"), page: "/journal/what-to-wear" })]);
    expect(rows(tagged)).toEqual([["What to wear", null], ["A team day in clay", 1]]);
    // Nobody was.
    expect(rows(await traceOrders([order()]))).toEqual([["What to wear", 0], ["A team day in clay", 0]]);
  });

  it("finds an article by its path however the site writes it", async () => {
    seedArticle(db, "What to wear", ARTICLE);
    seedArticle(db, "Émail", `${SITE}/journal/%C3%A9mail`);
    // Capitals, codes for its letters in small ones or in none, an accent in two parts, a slash twice.
    const wear = ["/Journal/What-To-Wear", "//journal//what-to-wear", "/journal/what%2Dto%2dwear"];
    const glaze = ["/journal/%c3%a9mail", "/journal/émail", `/journal/${"émail".normalize("NFD")}`];
    const t = await traceOrders([...wear, ...glaze].map((page) => order({ page })));
    expect([rows(t).sort(), t.value]).toEqual([[["What to wear", 3], ["Émail", 3]], 6]);
    // Codes that make no letter are compared as they are, and never stop the week.
    expect(rows(await traceOrders([order({ page: "/journal/%E0%A4%A" })])).map(([, came]) => came)).toEqual([0, 0]);
  });

  it("says nothing beside a post whose links open only pages YouGrow serves, where the brand's Google Analytics isn't", async () => {
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://launch.example");
    const IDEA = "https://launch.example/waitlist/cmp_studio";
    seedPost(db, "Our launch page", { body: `Our launch page\n\n${IDEA}` });
    seedPost(db, "Also the shop", { body: `Also the shop\n\n${IDEA}`, autoPlug: { commentBody: `Or buy a mug: ${SITE}/shop` } });
    seedPost(db, "A thread", { channel: "x", body: "A thread", threadParts: ["One", `Two: ${SITE}/shop`] });
    // Written several ways, it goes out as one of them.
    seedPost(db, "Glaze week", { body: `Glaze week\n\n${IDEA}`, renderedVariant: `Mugs in blue\n\n${SITE}/shop` });
    seedNewsletter(db, "The launch", { body: `<a href="${IDEA}">Join us</a>` });
    seedNewsletter(db, "The shop", { body: `<a href="${SITE}/shop">Mugs</a>`, sentAt: "2026-11-11T09:00:00.000Z" });
    const t = await traceOrders([order({ page: "/shop", times: 7 })]);
    expect(new Map(t.items.map((i) => [i.title, i.came]))).toEqual(new Map<string, number | null>([["Our launch page", null], ["Also the shop", 0], ["A thread", 0], ["Glaze week", 0], ["The launch", null], ["The shop", 0]]));
    // Somebody who came by one all the same is still counted for it.
    expect(rows(await traceOrders([order({ tag: codeFor.post("Our launch page") })])).find(([title]) => title === "Our launch page")).toEqual(["Our launch page", 1]);
    // Of a week with none at all, none is true of everything.
    expect((await traceOrders([])).items.map((i) => i.came)).toEqual([0, 0, 0, 0, 0, 0]);
    // What can't be read isn't guessed at.
    const [count, out] = [{ state: "counted", value: 7 } as const, await wentOut(KILN, WEEK, db)];
    await expect(cameFrom(KILN, PICK, count, WEEK, out, { ...depsOf([order({ times: 7 })]), db: failingDocReads(db, "campaign_scheduled_posts", ["Our launch page"]) })).rejects.toThrow("Our launch page");
  });

  it("never says none was traced to anything when Google says that what brought them isn't exact", async () => {
    seedPost(db, "A team day in clay");
    seedPost(db, "Glaze week", {}, "2026-11-13T09:01:00.000Z");
    seedArticle(db, "What to wear", ARTICLE);
    const did = [order({ times: 40, tag: codeFor.post("A team day in clay") })];
    const answered = (n: number, how: Record<string, unknown>) => (what: AskedOf) =>
      what === "tag" ? google({ rows: [{ dimensionValues: [{ value: codeFor.post("A team day in clay") }, { value: "/shop" }], metricValues: [{ value: String(n) }] }], rowCount: 1, metadata: { timeZone: "Europe/London", ...how } }) : undefined;
    for (const how of [{ subjectToThresholding: true }, { dataLossFromOtherRow: true }, { samplingMetadatas: [{ samplesReadCount: "1", samplingSpaceSize: "9" }] }]) {
      const t = await traceOrders(did, { on: answered(30, how) });
      expect([rows(t), t.value, t.traced, t.inexactTrace]).toEqual([[["What to wear", null], ["A team day in clay", 30], ["Glaze week", null]], 40, 30, true]);
    }
    const exact = await traceOrders(did, { on: answered(30, {}) });
    expect(rows(exact)).toEqual([["What to wear", 0], ["A team day in clay", 30], ["Glaze week", 0]]);
    expect(exact).not.toHaveProperty("inexactTrace");
  });

  it("counts nothing for two articles whose path is the same on two of the brand's sites", async () => {
    seedArticle(db, "On the blog", "https://blog.harbourkiln.example/what-to-wear");
    seedArticle(db, "On the shop", "https://shop.harbourkiln.example/what-to-wear");
    const t = await traceOrders([order({ page: "/what-to-wear", times: 2 })]);
    expect([rows(t).sort(), t.value, t.traced]).toEqual([[["On the blog", null], ["On the shop", null]], 2, 0]);
  });

  it("asks nothing more in a week with none, when none is true of everything", async () => {
    seedPost(db, "No link in it", { linkTag: undefined });
    seedNewsletter(db, "Valentine's at the wheel");
    seedArticle(db, "What to wear", ARTICLE);
    const asked: AskedOf[] = [];
    const t = await traceOrders([], { on: (what) => void asked.push(what) });
    expect([t.items.map((i) => i.came), t.value, t.traced, t.unread]).toEqual([[0, 0, 0], 0, 0, undefined]);
    expect(asked).not.toContain("tag");
  });

  it("says that it couldn't be read when Google Analytics can't say what brought them, and traces nothing", async () => {
    seedPost(db, "A team day in clay");
    const did = [order({ tag: codeFor.post("A team day in clay") })];
    const failing = (res: () => Response | void) => traceOrders(did, { on: (what) => (what === "tag" ? res() : undefined) });
    const missing = { tool: "Google Analytics 4", why: "failed", since: null, href: "/admin/account/connections/connected?c=dcn_madeupsiteaaaaaaaaaa" };
    const LONDON = { metadata: { timeZone: "Europe/London" } };
    const seen = (n: number) => ({ ...LONDON, rows: [{ dimensionValues: [{ value: codeFor.post("A team day in clay") }, { value: "/shop" }], metricValues: [{ value: String(n) }] }] });
    expect(await failing(() => google({}, 503))).toMatchObject({ value: 1, traced: null, items: [{ title: "A team day in clay", came: null }], unread: { missing } });
    // Two answers that can't both be so: more were brought than there were.
    expect((await failing(() => google(seen(2)))).unread).toEqual({ missing });
    expect(await failing(() => google(seen(1)))).toMatchObject({ traced: 1 });
    // A question it won't answer is never asked again in the hope that it will.
    expect((await failing(() => google({ error: { code: 400, status: "INVALID_ARGUMENT" } }, 400))).unread).toEqual({ missing, never: true });
    // One in a shape we don't read, or that isn't of the whole week.
    expect((await failing(() => google({ ...LONDON, rows: [{ dimensionValues: [] }] }))).unread).toEqual({ missing });
    const real = depsOf(did).live!;
    const short: CountDeps["live"] = async (...args) => {
      const r = await real(...args);
      return r.ok && r.value.by === "tag" ? { ...r, value: { ...r.value, period: { ...r.value.period, to: "2026-11-14" } } } : r;
    };
    expect((await traceOrders(did, {}, { live: short })).unread).toEqual({ missing: { ...missing, why: "partial" } });
  });

  it("starts over when it is YouGrow's own limit, or our own records, that stopped it", async () => {
    seedPost(db, "An older post", {}, "2026-10-20T09:00:00.000Z");
    const did = [order({ tag: codeFor.post("An older post") })];
    const real = depsOf(did).live!;
    const busy: CountDeps["live"] = async (...args) => ((args[3] as { by: string }).by === "tag" ? { ok: false, status: 429, error: "busy" } : real(...args));
    await expect(traceOrders(did, {}, { live: busy })).rejects.toThrow("busy");
    // Unless it is the tool that took all the time there was.
    expect((await traceOrders(did, {}, { live: busy, tooSlow: () => true })).unread).toMatchObject({ missing: { why: "failed" } });
    const [count, out] = [{ state: "counted", value: 1 } as const, await wentOut(KILN, WEEK, db)];
    for (const c of ["broadcasts", "campaign_scheduled_posts"]) {
      await expect(cameFrom(KILN, PICK, count, WEEK, out, { ...depsOf(did), db: failingFirestore(db, { collections: [c] }) }), c).rejects.toThrow(c);
    }
  });

  it("always adds up, whatever brought them", async () => {
    // The same made-up weeks every time. Every one is checked where it is traced.
    let seed = 11;
    const roll = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const pages = ["/a", "/a/", "/b", "/shop", "/", undefined];
    ["/a", "/b"].forEach((path, i) => seedArticle(db, `article ${i}`, `${SITE}${path}`, i ? "2026-11-11" : "2026-10-01"));
    for (let i = 0; i < 4; i++) seedPost(db, `post ${i}`, {}, i % 2 ? undefined : "2026-10-20T09:00:00.000Z");
    const tags = [...Array.from({ length: 4 }, (_, i) => codeFor.post(`post ${i}`)), "yg-00000000", "other", undefined];
    let some = 0;
    for (let round = 0; round < 25; round++) {
      const did = Array.from({ length: 1 + roll(20) }, () => order({ tag: tags[roll(tags.length)], page: pages[roll(pages.length)], times: 1 + roll(3) }));
      const t = await traceOrders(did);
      expect(t.value).toBe(did.reduce((n, d) => n + d.times!, 0));
      expect(t.traced).toBeLessThanOrEqual(t.value as number);
      some += t.traced!;
    }
    expect(some).toBeGreaterThan(100);
  });

  it("never says none was traced to anything while more brought it than one answer holds", async () => {
    seedPost(db, "A team day in clay");
    seedPost(db, "Glaze week", {}, "2026-11-13T09:01:00.000Z");
    seedArticle(db, "What to wear", ARTICLE);
    const pages = Array.from({ length: 120 }, (_, i) => order({ page: `/p/${i}`, times: 2 }));
    // The links YouGrow tagged come first, so a long list of pages never leaves one out.
    const t = await traceOrders([...pages, order({ tag: codeFor.post("A team day in clay") })]);
    expect([rows(t), t.value, t.traced, t.capped]).toEqual([[["What to wear", null], ["A team day in clay", 1], ["Glaze week", null]], 241, 1, true]);
  });
});

describe("a week with no count to trace", () => {
  it.each<[string, ResultNumber, WeekCount]>([
    ["payments", { kind: "payments", connectionId: "dcn_1" }, { state: "counted", value: 1240.5, currency: "GBP" }],
    ["a tool that couldn't be read", BOOKINGS.number, { state: "missing", missing: { tool: "Kiln Club", why: "gone", since: null, href: "/admin/products" } }],
    ["a brand that began later", SIGNUPS, { state: "before" }],
  ])("still lists what went out, with no counts and nothing said to be traced: %s", async (_, number, count) => {
    seedPost(db, "A team day in clay");
    seedSignup(db, "s1", { utm: { content: codeFor.post("A team day in clay") } });
    const out = { ...(await wentOut(KILN, WEEK, db)), capped: true };
    const t = await cameFrom(KILN, pickOf(number), count, WEEK, out, { db });
    expect([rows(t), t.traced, t.more, t.capped]).toEqual([[["A team day in clay", null]], null, null, true]);
  });
});

it("keeps what brought somebody and then the newest when there's too much to list, and says how much more", async () => {
  // 40 posts, one every hour from the Tuesday; the first two and the third last brought people.
  const names = Array.from({ length: 40 }, (_, i) => `p${String(i).padStart(2, "0")}`);
  names.forEach((id, i) => seedPost(db, id, {}, new Date(Date.parse("2026-11-10T09:00:00.000Z") + i * 3_600_000).toISOString()));
  for (const [i, id] of ["p00", "p00", "p01", "p37"].entries()) seedSignup(db, `s${i}`, { utm: { content: codeFor.post(id) } });
  const t = await trace(SIGNUPS);
  expect(t.items.map((i) => i.id)).toEqual(["p00", "p01", ...names.slice(-(ITEMS_MAX - 2))]);
  expect([t.more, t.traced]).toEqual([{ things: 10, came: 0 }, 4]);
  // With more that brought somebody than there is room for, what they brought is still counted.
  names.forEach((id) => seedSignup(db, `more_${id}`, { utm: { content: codeFor.post(id) } }));
  const full = await trace(SIGNUPS);
  expect([full.items.length, full.more, full.traced]).toEqual([ITEMS_MAX, { things: 10, came: 10 }, 44]);
});

it("never says none was traced to anything while there was more than it could look through", async () => {
  seedPost(db, "A team day in clay");
  seedJourney(db, "lcj_first", "First class");
  seedTracked(db, "lcj_first", "u0");
  seedSignup(db, "s1");
  seedClick(db, "lcj_first", "u0", "2026-11-13T09:00:00.000Z");
  seedBooking(db, "b1", "u1");
  const out = await wentOut(KILN, WEEK, db);
  const look = async (number: ResultNumber, given = out) => {
    const t = await cameFrom(KILN, pickOf(number), await counted(KILN, number), WEEK, given, { db });
    return [t.items.map((i) => i.came), t.capped];
  };
  expect([await look(SIGNUPS), await look(BOOKINGS.number)]).toEqual([[[0, null], false], [[null, 0], false]]);
  // More of what went out than was read says nothing against the ones that were.
  expect(await look(SIGNUPS, { ...out, capped: true })).toEqual([[0, null], true]);
  const max = { ...ROWS_MAX };
  try {
    for (const [few, number] of [[{ signups: 1 }, SIGNUPS], [{ events: 1 }, BOOKINGS.number], [{ clicks: 1 }, BOOKINGS.number]] as const) {
      Object.assign(ROWS_MAX, max, few);
      expect(await look(number), JSON.stringify(few)).toEqual([[null, null], true]);
    }
  } finally {
    Object.assign(ROWS_MAX, max);
  }
});

it("always adds up, whatever a week held", async () => {
  // The same made-up weeks every time.
  let seed = 7;
  const roll = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 25; round++) {
    db = new FakeFirestore();
    seedKiln(db);
    seedApp(db);
    seedJourney(db, "lcj_first", "First class");
    const pages = ["https://harbourkiln.example/a", "https://harbourkiln.example/b"];
    pages.forEach((url, i) => seedArticle(db, `article ${i}`, url, roll(2) ? "2026-11-11" : "2026-10-01"));
    for (let i = 0; i < 4; i++) seedPost(db, `post ${i}`, {}, roll(2) ? undefined : "2026-10-20T09:00:00.000Z");
    const codes = [...Array.from({ length: 4 }, (_, i) => codeFor.post(`post ${i}`)), "yg-00000000", "other", ""];
    for (let i = 0; i < 30; i++) seedSignup(db, `s${i}`, { status: roll(5) ? "verified_active" : "deleted", utm: { content: codes[roll(codes.length)] }, pageUrl: roll(3) ? null : pages[roll(2)], referrerUrl: roll(3) ? null : pages[roll(2)] });
    for (let i = 0; i < 12; i++) seedClick(db, "lcj_first", `u${roll(6)}`, new Date(Date.parse("2026-11-12T12:00:00.000Z") + roll(48) * 3_600_000).toISOString());
    for (let i = 0; i < 12; i++) seedBooking(db, `b${i}`, `u${roll(6)}`);
    for (const number of [SIGNUPS, BOOKINGS.number]) {
      const t = await trace(number);
      const value = t.count.state === "counted" ? t.count.value : NaN;
      expect(t.traced).toBeGreaterThanOrEqual(0);
      expect(t.traced).toBeLessThanOrEqual(value);
    }
  }
});

it.each<[string, ResultNumber]>([["signups", SIGNUPS], ["campaigns", SIGNUPS], ["broadcasts", SIGNUPS], ["lifecycle_versions", SIGNUPS], ["product_events", BOOKINGS.number], ["email_events", BOOKINGS.number], ["lifecycle_journeys", BOOKINGS.number]])("throws when %s can't be read, so nothing is kept as untraced that wasn't looked at", async (collection, number) => {
  seedJourney(db, "lcj_first", "First class");
  seedSignup(db, "s1", { utm: { content: "yg-00000000" } });
  seedClick(db, "lcj_first", "u1", "2026-11-13T09:00:00.000Z");
  seedBooking(db, "b1", "u1");
  const [count, out] = [await counted(KILN, number), await wentOut(KILN, WEEK, db)];
  await expect(cameFrom(KILN, pickOf(number), count, WEEK, out, { db })).resolves.toBeTruthy();
  await expect(cameFrom(KILN, pickOf(number), count, WEEK, out, { db: failingFirestore(db, { collections: [collection] }) })).rejects.toThrow(collection);
});
