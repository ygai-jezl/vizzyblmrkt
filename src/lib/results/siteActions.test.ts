import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answer } from "@/lib/connectors/testing/providers";
import { seedSite, SITE_CONNECTION, siteCatalog, siteLive, type AskedOf, type Did, type MadeUpSite } from "@/lib/connectors/testing/siteActions";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { numberKey, ResultNumberSchema } from "@/lib/types/brandResult";
import type { CountDeps } from "./count";
import { siteActions } from "./siteActions";
import { KILN, OTHER, seedKiln } from "./testing/kiln";
import { RESULT_WORDS as W } from "./words";

/** What a brand's site marks, listed for the question that picks its one number. */
const GA = "Google Analytics 4";
const BLOG = "dcn_madeupsitebbbbbbbbbb";
const HREF = `/admin/account/connections/connected?c=${SITE_CONNECTION}`;
// Thursday 19 November: the week of 9 to 15 November is ready.
const NOW = new Date("2026-11-19T09:00:00.000Z");
const did = (action: string, times = 1, on = "2026-11-12"): Did => ({ action, on, times });
const SHOP = [did("booking_completed", 14), did("order_placed", 3), did("order_placed", 9, "2026-11-08"), did("order_placed", 9, "2026-11-16")];

let db: FakeFirestore;
const list = (dids: readonly Did[] = SHOP, site: Partial<MadeUpSite> = {}, over: CountDeps = {}, accounts = [{ connectionId: SITE_CONNECTION, source: GA }], ctx = KILN) => {
  const now = site.now ?? NOW;
  return siteActions(ctx, { timeZone: "Europe/London" }, accounts, { db, now, catalog: siteCatalog, live: siteLive(dids, { ...site, now }), ...over });
};
const said = async (...given: Parameters<typeof list>) => (await list(...given)).flatMap((a) => a.actions.map((x) => [x.name, x.said]));

beforeEach(async () => {
  db = new FakeFirestore();
  seedKiln(db);
  await seedSite(KILN, db);
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTORS_CHAT_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("what a site marks", () => {
  it("is each action by a name somebody can read, with last week's count, the most first", async () => {
    const asked: AskedOf[] = [];
    // Google Analytics marks purchases by itself, on a site that sells nothing too.
    const [account] = await list(SHOP, { marked: ["purchase", "order_placed", "booking_completed"], on: (what) => void asked.push(what) });
    expect(account).toEqual({
      connectionId: SITE_CONNECTION,
      source: GA,
      actions: [
        { number: { kind: "action", connectionId: SITE_CONNECTION, action: "booking_completed" }, name: "Booking completed", source: GA, said: "14 last week" },
        { number: { kind: "action", connectionId: SITE_CONNECTION, action: "order_placed" }, name: "Order placed", source: GA, said: "3 last week" },
        { number: { kind: "action", connectionId: SITE_CONNECTION, action: "purchase" }, name: "Purchase", source: GA, said: "0 last week" },
      ],
    });
    for (const { number } of account!.actions) expect(ResultNumberSchema.parse(number)).toEqual(number);
    // One question for all of them, however many there are.
    expect(asked).toEqual(["marked", "action"]);
  });

  it("is only what it marks, whatever else people do there", async () => {
    expect(await said([...SHOP, did("page_view", 900)], { marked: ["order_placed"] })).toEqual([["Order placed", "3 last week"]]);
    expect(await list(SHOP, { marked: [] })).toEqual([{ connectionId: SITE_CONNECTION, source: GA, actions: [] }]);
  });

  it("keeps a name the site wrote as words, and tells two that read the same apart", async () => {
    const names = ["Kiln tour booked", "tour_booked", "Tour booked", "BOOKED", "réservation", "step2_done"];
    const listed = (await list(names.map((n) => did(n))))[0]!.actions;
    expect(new Map(listed.map((x) => [x.number.kind === "action" && x.number.action, x.name]))).toEqual(
      new Map([["Kiln tour booked", "Kiln tour booked"], ["tour_booked", "Tour booked (tour_booked)"], ["Tour booked", "Tour booked"], ["BOOKED", "BOOKED"], ["réservation", "réservation"], ["step2_done", "Step2 done"]]),
    );
    expect(new Set(listed.map((x) => numberKey(x.number))).size).toBe(names.length);
  });

  it("is what there is so far until the week is ready, and isn't all in while its Sunday isn't over there", async () => {
    expect(await said([did("order_placed", 3)], { now: new Date("2026-11-17T09:00:00.000Z") })).toEqual([["Order placed", "3 last week so far"]]);
    // Monday morning in London, and still Sunday where the property is.
    expect(await said([did("order_placed", 3)], { now: new Date("2026-11-16T02:00:00.000Z"), timeZone: "America/New_York" })).toEqual([["Order placed", W.lastNotIn]]);
  });

  it("says a count is about right when Google says it isn't exact", async () => {
    const sampled = (what: AskedOf) =>
      what === "action" ? answer({ rows: [{ dimensionValues: [{ value: "order_placed" }], metricValues: [{ value: "1240" }] }], rowCount: 1, metadata: { timeZone: "Europe/London", subjectToThresholding: true } }) : undefined;
    expect(await said([did("order_placed")], { on: sampled })).toEqual([["Order placed", "About 1,240 last week"]]);
    // One it gives none of may have had some held back, so it isn't said to have had none.
    expect(await said([], { marked: ["purchase"], on: (what) => (what === "action" ? answer({ metadata: { timeZone: "Europe/London", subjectToThresholding: true } }) : undefined) })).toEqual([["Purchase", `${GA} gave none for that week and says that isn't exact, so we can't tell.`]]);
  });
});

describe("an account that can't be read", () => {
  const two = [{ connectionId: SITE_CONNECTION, source: `${GA} for Kiln shop` }, { connectionId: BLOG, source: `${GA} for Kiln blog` }];

  it("says why and where to put it right, and never hides the other", async () => {
    await seedSite(KILN, db, BLOG);
    db.seed("data_connections", SITE_CONNECTION, { ...db.raw("data_connections", SITE_CONNECTION)!, pausedAt: "2026-11-02T10:00:00.000Z", pausedBy: "usr_nia" });
    const [shop, blog] = await list(SHOP, {}, {}, two);
    expect(shop).toEqual({ ...two[0], actions: [], problem: { said: `${GA} for Kiln shop has been paused since 2 November.`, href: HREF } });
    expect(blog!.problem).toBeUndefined();
    expect(blog!.actions.map((x) => [x.name, x.source])).toEqual([["Booking completed", `${GA} for Kiln blog`], ["Order placed", `${GA} for Kiln blog`]]);
  });

  it.each<[string, Partial<MadeUpSite>]>([
    ["Google turns the list down", { on: (what) => (what === "marked" ? answer({}, 403) : undefined) }],
    ["Google doesn't answer the count", { on: (what) => (what === "action" ? answer({}, 503) : undefined) }],
    ["its answer can't be read, which is never a none", { on: (what) => (what === "action" ? answer({ rows: [{ dimensionValues: [{ value: "order_placed" }], metricValues: [] }] }) : undefined) }],
  ])("is never a site that marks nothing: %s", async (_how, site) => {
    expect(await list(SHOP, site)).toEqual([{ connectionId: SITE_CONNECTION, source: GA, actions: [], problem: { said: `We couldn't read ${GA}.`, href: HREF } }]);
  });

  it("says that this copy doesn't read it when whoever runs it has turned that off, with nothing for them to put right", async () => {
    // The stream isn't offered, so Google is never asked and the connection isn't to blame.
    const [off] = await list(SHOP, {}, { catalog: () => siteCatalog().map((m) => ({ ...m, produces: m.produces.filter((p) => p.stream !== "site_actions") })) });
    const problem = { said: `This copy of YouGrow doesn't read this from ${GA} just now. Whoever runs it can turn it on.` };
    expect(off).toEqual({ connectionId: SITE_CONNECTION, source: GA, actions: [], problem });
    vi.stubEnv("CONNECTORS_ENABLED", "");
    expect((await list())[0]!.problem).toEqual(problem);
  });

  it("asks to look again when it was YouGrow that couldn't ask, with nothing for them to put right", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const unasked = [{ connectionId: SITE_CONNECTION, source: GA, actions: [], problem: { said: W.notChecked } }];
    expect(await list(SHOP, {}, { live: async () => ({ ok: false, status: 429, error: "busy" }) })).toEqual(unasked);
    expect(await list(SHOP, {}, { db: failingFirestore(db, { collections: ["data_connections"] }) })).toEqual(unasked);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("is another brand's, however it was named", async () => {
    const [theirs] = await list(SHOP, {}, {}, undefined, OTHER);
    expect(theirs).toMatchObject({ actions: [], problem: { said: expect.stringContaining("isn't connected any more") } });
  });
});
