import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedSite, SITE_CONNECTION, siteCatalog } from "@/lib/connectors/testing/siteActions";
import { STRIPE_CONNECTION, seedStripe, stripeCatalog } from "@/lib/connectors/testing/stripeMonths";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { getTenantById } from "@/lib/tenant";
import { setTenantResultPick } from "@/lib/tenant/control";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { numberKey, ResultNumberSchema, sameNumber, type ResultNumber } from "@/lib/types/brandResult";
import { isBrandResultEnabled } from "./flags";
import { optionFor, pickable, resultOptions } from "./options";
import { BOOKINGS, KILN, NO_EVENTS, ORDERS, OTHER, seedApp, seedKiln } from "./testing/kiln";
import { oneNumberOn } from "./testing/on";
import { RESULT_WORDS as W } from "./words";

let db: FakeFirestore;
const deps = () => ({ db, catalog: stripeCatalog });
const app = (id: string, over?: Record<string, unknown>) => seedApp(db, id, over);

beforeEach(() => {
  db = new FakeFirestore();
  seedKiln(db);
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTORS_CHAT_ENABLED", "true");
  vi.stubEnv("LIFECYCLE_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the switch", () => {
  it("is off unless it is exactly true", () => {
    oneNumberOn();
    expect(isBrandResultEnabled()).toBe(true);
    for (const v of [undefined, "", "false", "TRUE", "1"]) {
      vi.stubEnv("BRAND_RESULT_ENABLED", v as string);
      expect(isBrandResultEnabled(), String(v)).toBe(false);
    }
  });

  it("is off without the Insights page it is picked on, so nothing leads to a question that isn't there", () => {
    oneNumberOn();
    vi.stubEnv("NEXT_PUBLIC_INSIGHTS_HUB_ENABLED", "false");
    expect(isBrandResultEnabled()).toBe(false);
  });
});

describe("what a brand can pick", () => {
  it("always has sign-ups, and says what the others need before they can be counted", async () => {
    const o = await resultOptions(KILN, deps());
    expect(o).toEqual({
      signups: { number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow" },
      payments: { state: "not_connected", could: [{ tool: "Stripe", href: "/admin/account/connections/stripe" }] },
      // No tool this copy offers sees what people do on a site.
      site: null,
      app: { state: "no_product", href: "/admin/products" },
    });
    expect(pickable(o)).toEqual([o.signups]);
  });

  it("offers payments once a tool that gives them is shared, from that connection by its own name", async () => {
    await seedStripe(KILN, db);
    const o = await resultOptions(KILN, deps());
    const option = { number: { kind: "payments", connectionId: STRIPE_CONNECTION }, name: "Payments taken", source: "Stripe" };
    expect(o.payments).toEqual({ state: "ready", tool: "Stripe", options: [option] });
    expect(pickable(o)).toEqual([o.signups, option]);
  });

  const SANDBOX = "dcn_sandboxaaaaaaaaaaaaa";
  /** Two Stripe accounts: the brand's own, and the one an admin connected first to see how it works. */
  const sandbox = async (over: Record<string, unknown> = {}) => {
    await seedStripe(KILN, db);
    await seedStripe(KILN, db, SANDBOX);
    const own = (id: string, more: Record<string, unknown>) => db.seed("data_connections", id, { ...db.raw("data_connections", id)!, ...more });
    own(STRIPE_CONNECTION, { label: "Harbour Kiln Pottery", account: "acct_real" });
    own(SANDBOX, { label: "Harbour Kiln Pottery sandbox", account: "acct_sandbox", createdAt: "2026-10-01T10:00:00.000Z", ...over });
    return (await resultOptions(KILN, deps())).payments;
  };

  it("offers each account of a tool by whose it is, and never adds two together", async () => {
    expect(await sandbox()).toEqual({
      state: "ready",
      tool: "Stripe",
      options: [
        { number: { kind: "payments", connectionId: SANDBOX }, name: "Payments taken", source: "Stripe for Harbour Kiln Pottery sandbox" },
        { number: { kind: "payments", connectionId: STRIPE_CONNECTION }, name: "Payments taken", source: "Stripe for Harbour Kiln Pottery" },
      ],
    });
  });

  it.each<[string, Record<string, unknown>, string[]]>([
    ["by the day it was connected too when two have one name", { label: "Harbour Kiln Pottery" }, ["Stripe for Harbour Kiln Pottery (connected on 1 October 2026)", "Stripe for Harbour Kiln Pottery (connected on 1 November 2026)"]],
    ["by the day it was connected when it has no name", { label: "Stripe" }, ["Stripe (connected on 1 October 2026)", "Stripe for Harbour Kiln Pottery"]],
    // Only one can be read, and it may not be the one they mean.
    ["also when the other isn't shared", { grants: [] }, ["Stripe for Harbour Kiln Pottery"]],
    ["by the tool alone once the other is gone", { status: "disconnected" }, ["Stripe"]],
  ])("names an account %s", async (_how, over, sources) => {
    const payments = await sandbox(over);
    expect(payments?.state === "ready" && payments.options.map((o) => o.source)).toEqual(sources);
    // Connections shows an account's own id to admins only, and these names go wherever the number does.
    expect(JSON.stringify(payments)).not.toContain("acct_");
  });

  it("never cuts off what tells two of one name apart, however long the name is", async () => {
    const long = "Harbour Kiln Pottery and the Workshops on the Quay ".repeat(3).trim();
    await sandbox({ label: long.slice(0, 120) });
    db.seed("data_connections", STRIPE_CONNECTION, { ...db.raw("data_connections", STRIPE_CONNECTION)!, label: long.slice(0, 120) });
    app("pcn_club", { catalog: { ...NO_EVENTS, events: ["class.booked", "event.booked"].map((name) => ({ name, label: long.slice(0, 120) })) } });
    const o = await resultOptions(KILN, deps());
    const names = pickable(o).flatMap((x) => (x.number.kind === "payments" ? [x.source] : x.number.kind === "event" ? [x.name] : []));
    expect(names.map((n) => n.slice(n.lastIndexOf(" (")))).toEqual([" (connected on 1 October 2026)", " (connected on 1 November 2026)", " (class.booked)", " (event.booked)"]);
    for (const n of names) expect(n.length, n).toBeLessThanOrEqual(120);
    // Kept as they are read, so the week's card still tells them apart.
    for (const x of pickable(o)) {
      await setTenantResultPick("ten_kiln", x, db);
      expect((await getTenantById("ten_kiln", db))?.resultPick).toMatchObject({ name: x.name, source: x.source });
    }
  });

  it("asks to share a tool the team and Vizzy can't both read, and to check one that turned YouGrow down", async () => {
    await seedStripe(KILN, db);
    const href = `/admin/account/connections/connected?c=${STRIPE_CONNECTION}`;
    const row = db.raw("data_connections", STRIPE_CONNECTION)!;
    db.seed("data_connections", STRIPE_CONNECTION, { ...row, grants: [{ to: "members", can: "read" }] });
    expect((await resultOptions(KILN, deps())).payments).toEqual({ state: "not_shared", tool: "Stripe", href });
    db.seed("data_connections", STRIPE_CONNECTION, { ...row, health: { ...(row.health as object), state: "broken" } });
    expect((await resultOptions(KILN, deps())).payments).toEqual({ state: "failed", tool: "Stripe", href });
  });

  it("offers each event the live app's catalog names, once, by its label or else its name", async () => {
    app("pcn_club");
    app("pcn_twice", { name: "Kiln Shop", catalog: { ...NO_EVENTS, events: [{ name: "order.placed", label: "Order" }, { name: "order.placed", label: "First orders" }] } });
    // Never these: a test copy, one that was cut off, a sandbox, another brand's.
    app("pcn_stage", { environment: "staging" });
    app("pcn_gone", { status: "revoked" });
    app("pcn_sandbox", { kind: "sandbox" });
    app("pcn_theirs", { tenantId: "ten_other" });
    const o = await resultOptions(KILN, deps());
    expect(o.app).toEqual({
      state: "ready",
      options: [
        { number: { kind: "event", connectionId: "pcn_club", event: "workshop.booked" }, name: "Workshop bookings", source: "Kiln Club" },
        { number: { kind: "event", connectionId: "pcn_club", event: "member.joined" }, name: "member.joined", source: "Kiln Club" },
        { number: { kind: "event", connectionId: "pcn_twice", event: "order.placed" }, name: "First orders", source: "Kiln Shop" },
      ],
    });
    for (const x of pickable(o)) expect(ResultNumberSchema.parse(x.number)).toEqual(x.number);
  });

  it("says which is which when two actions of one app have one label", async () => {
    app("pcn_club", { catalog: { ...NO_EVENTS, events: [{ name: "class.booked", label: "Bookings" }, { name: "event.booked", label: " Bookings " }, { name: "order.placed", label: "Orders" }, { name: "bookings", label: "" }, { name: "seat.held", label: "bookings" }] } });
    app("pcn_shop", { name: "Kiln Shop", catalog: { ...NO_EVENTS, events: [{ name: "order.placed", label: "Orders" }] } });
    const o = await resultOptions(KILN, deps());
    expect(o.app?.state === "ready" && o.app.options.map((x) => `${x.source}: ${x.name}`)).toEqual([
      "Kiln Club: Bookings (class.booked)", "Kiln Club: Bookings (event.booked)", "Kiln Club: Orders", "Kiln Club: bookings", "Kiln Club: bookings (seat.held)",
      // Another app's is told apart by the app.
      "Kiln Shop: Orders",
    ]);
  });

  it("never offers what an app tells YouGrow as a person's state, which can't arrive as an event", async () => {
    const [signedUp, step, booked] = [{ name: "user.signed_up", label: "Sign-ups" }, { name: "onboarding.step_completed", label: "Steps" }, { name: "workshop.booked", label: "Workshop bookings" }];
    app("pcn_club", { catalog: { ...NO_EVENTS, events: [signedUp, booked, step] } });
    expect((await resultOptions(KILN, deps())).app).toMatchObject({ state: "ready", options: [{ name: "Workshop bookings" }] });
    app("pcn_club", { catalog: { ...NO_EVENTS, events: [signedUp, step] } });
    expect((await resultOptions(KILN, deps())).app).toMatchObject({ state: "no_events", product: "Kiln Club" });
  });

  it("points at the app whose catalog names no events yet, also when it was saved before catalogs", async () => {
    app("pcn_club", { catalog: NO_EVENTS });
    expect((await resultOptions(KILN, deps())).app).toEqual({ state: "no_events", product: "Kiln Club", href: "/admin/products/pcn_club" });
    app("pcn_club", { catalog: undefined });
    expect((await resultOptions(KILN, deps())).app).toMatchObject({ state: "no_events" });
  });

  it("leaves out what this copy doesn't have", async () => {
    vi.stubEnv("LIFECYCLE_ENABLED", "");
    expect(await resultOptions(KILN, { db, catalog: () => [] })).toMatchObject({ payments: null, app: null });
    vi.stubEnv("CONNECTORS_ENABLED", "");
    expect((await resultOptions(KILN, deps())).payments).toBeNull();
  });

  it("offers no payments on a copy where Vizzy reads no connection: nobody there could share a tool with Vizzy", async () => {
    await seedStripe(KILN, db);
    vi.stubEnv("CONNECTORS_CHAT_ENABLED", "");
    const o = await resultOptions(KILN, deps());
    expect(o.payments).toBeNull();
    expect(pickable(o)).toEqual([o.signups]);
  });

  it("says a list couldn't be read, and still offers the rest", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    app("pcn_club");
    const o = await resultOptions(KILN, { db: failingFirestore(db, { collections: ["data_connections"] }), catalog: stripeCatalog });
    expect(o.payments).toEqual({ state: "unread" });
    expect(o.app?.state).toBe("ready");
    const p = await resultOptions(KILN, { db: failingFirestore(db, { collections: ["product_connections"] }), catalog: stripeCatalog });
    expect(p.app).toEqual({ state: "unread" });
    expect(pickable(p)).toEqual([p.signups]);
  });

  it("takes a number for a pick only while this brand can pick it", async () => {
    app("pcn_club");
    await seedStripe(OTHER, db, "dcn_theirsaaaaaaaaaaaaaa");
    app("pcn_theirs", { tenantId: "ten_other" });
    const o = await resultOptions(KILN, deps());
    expect(optionFor(o, numberKey({ kind: "event", connectionId: "pcn_club", event: "workshop.booked" }))?.name).toBe("Workshop bookings");
    const never: ResultNumber[] = [
      { kind: "event", connectionId: "pcn_club", event: "made.up" },
      { kind: "event", connectionId: "pcn_theirs", event: "workshop.booked" },
      { kind: "payments", connectionId: "dcn_theirsaaaaaaaaaaaaaa" },
    ];
    for (const n of never) expect(optionFor(o, numberKey(n)), JSON.stringify(n)).toBeNull();
    for (const key of ["", "payments", "event|pcn_club", "Waitlist sign-ups"]) expect(optionFor(o, key), key).toBeNull();
  });
});

describe("what people do on the site", () => {
  const GA = "Google Analytics 4";
  const both = () => ({ db, catalog: () => [...stripeCatalog(), ...siteCatalog()] });
  const site = async () => (await resultOptions(KILN, both())).site;
  const own = (id: string, more: Record<string, unknown>) => db.seed("data_connections", id, { ...db.raw("data_connections", id)!, ...more });

  it("asks for the tool that sees it, then names its account, and lists none of it until somebody asks", async () => {
    expect(await site()).toEqual({ state: "not_connected", could: [{ tool: GA, href: "/admin/account/connections/google-analytics" }] });
    await seedSite(KILN, db);
    await seedStripe(KILN, db);
    const o = await resultOptions(KILN, both());
    expect(o.site).toEqual({ state: "ready", tool: GA, accounts: [{ connectionId: SITE_CONNECTION, source: GA }] });
    expect(o.payments).toMatchObject({ state: "ready", tool: "Stripe" });
    expect(pickable(o).map((x) => x.number.kind)).toEqual(["signups", "payments"]);
    // So a save can't take one from here: what is marked now is asked of the tool.
    expect(optionFor(o, numberKey(ORDERS.number))).toBeNull();
  });

  it("says what is in the way while the tool can't be read, as for payments", async () => {
    await seedSite(KILN, db);
    const href = `/admin/account/connections/connected?c=${SITE_CONNECTION}`;
    const { grants, health } = db.raw("data_connections", SITE_CONNECTION)!;
    own(SITE_CONNECTION, { grants: [{ to: "members", can: "read" }] });
    expect(await site()).toEqual({ state: "not_shared", tool: GA, href });
    own(SITE_CONNECTION, { grants, health: { ...(health as object), state: "broken" } });
    expect(await site()).toMatchObject({ state: "failed", tool: GA, href });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const o = await resultOptions(KILN, { ...both(), db: failingFirestore(db, { collections: ["data_connections"] }) });
    expect([o.site, o.payments]).toEqual([{ state: "unread" }, { state: "unread" }]);
    // A list this copy doesn't have isn't one that couldn't be read.
    expect((await resultOptions(KILN, { db: failingFirestore(db, { collections: ["data_connections"] }), catalog: siteCatalog })).payments).toBeNull();
  });

  it("names each of two sites by whose it is", async () => {
    await seedSite(KILN, db, SITE_CONNECTION, { label: "Kiln shop" });
    await seedSite(KILN, db, "dcn_madeupsitebbbbbbbbbb", { label: "Kiln blog" });
    const found = await site();
    expect(found?.state === "ready" && [found.tool, ...found.accounts.map((a) => a.source).sort()]).toEqual([GA, `${GA} for Kiln blog`, `${GA} for Kiln shop`]);
  });

  it("names two connected in one sitting by what the tool calls each, and by the day where it calls them nothing", async () => {
    // A connection to Google Analytics has the tool's name for its label, whichever property it reads.
    await seedSite(KILN, db, SITE_CONNECTION, { accountName: "Kiln shop" });
    await seedSite(KILN, db, "dcn_madeupsitebbbbbbbbbb", { accountName: "Kiln blog" });
    const named = async () => {
      const found = await site();
      return found?.state === "ready" && found.accounts.map((a) => a.source).sort();
    };
    expect(await named()).toEqual([`${GA} for Kiln blog`, `${GA} for Kiln shop`]);
    own(SITE_CONNECTION, { accountName: null });
    expect(await named()).toEqual([`${GA} (connected on 1 October 2026)`, `${GA} for Kiln blog`]);
    // What somebody called it goes first.
    own(SITE_CONNECTION, { accountName: "Kiln shop", label: "Our shop" });
    expect(await named()).toEqual([`${GA} for Kiln blog`, `${GA} for Our shop`]);
    expect(JSON.stringify(await site())).not.toContain("properties/");
  });
});

describe("the pick, on the brand", () => {
  const T1 = new Date("2026-12-28T09:00:00.000Z");
  const T2 = new Date("2027-01-06T09:00:00.000Z");
  const pickOf = async () => (await getTenantById("ten_kiln", db))?.resultPick;

  it("keeps the number, its words, who picked it and when", async () => {
    expect(await pickOf()).toBeUndefined();
    expect(await setTenantResultPick("ten_kiln", { ...BOOKINGS, by: "usr_nia" }, db, T1)).toBe(true);
    expect(await pickOf()).toEqual({ ...BOOKINGS, by: "usr_nia", at: T1.toISOString() });
  });

  it("goes on as it was when the same number is picked again, and starts again with another", async () => {
    await setTenantResultPick("ten_kiln", { ...BOOKINGS, by: "usr_nia" }, db, T1);
    await setTenantResultPick("ten_kiln", { ...BOOKINGS, name: "Bookings", by: "usr_oz" }, db, T2);
    expect(await pickOf()).toEqual({ ...BOOKINGS, name: "Bookings", by: "usr_nia", at: T1.toISOString() });
    await setTenantResultPick("ten_kiln", { number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow" }, db, T2);
    expect(await pickOf()).toEqual({ number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow", at: T2.toISOString() });
  });

  it("says when the brand is gone, and reads a damaged pick as none without losing the brand", async () => {
    expect(await setTenantResultPick("ten_gone", BOOKINGS, db, T1)).toBe(false);
    for (const damaged of ["signups", { number: { kind: "typed", value: 9 }, name: "x", source: "y", at: "z" }, { ...BOOKINGS, at: 5 }]) {
      db.seed("tenants", "ten_kiln", { ...db.raw("tenants", "ten_kiln")!, resultPick: damaged });
      expect(await pickOf()).toBeUndefined();
      expect((await getTenantById("ten_kiln", db))?.tenantName).toBe("Harbour Kiln Pottery");
    }
    await setTenantResultPick("ten_kiln", { ...BOOKINGS, by: "usr_oz" }, db, T2);
    expect(await pickOf()).toMatchObject({ by: "usr_oz", at: T2.toISOString() });
  });

  it("is the same number only with the same connection and event", () => {
    const a: ResultNumber = BOOKINGS.number;
    expect(sameNumber(a, { ...a })).toBe(true);
    for (const b of [{ ...a, event: "member.joined" }, { ...a, connectionId: "pcn_shop" }, { kind: "payments", connectionId: "pcn_club" }, { kind: "signups" }] as ResultNumber[]) {
      expect(sameNumber(a, b), JSON.stringify(b)).toBe(false);
    }
  });
});

describe("the words", () => {
  it("keep the house rules", () => {
    for (const w of Object.values(W)) {
      const said = typeof w === "function" ? (w as (...given: string[]) => string)("Stripe", "Kiln Club") : w;
      expect(dashesIn(said), said).toEqual([]);
      expect(aiTellsIn(said), said).toEqual([]);
    }
  });
});
