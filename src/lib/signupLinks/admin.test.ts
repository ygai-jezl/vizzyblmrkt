import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Settings › Sign-up links and its route (Work task 81): what the people who run a copy see and can
 * change, on a made-up database. Stopping and starting a brand are src/lib/brands/stop.ts's own.
 */
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ of: (): unknown => null }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.of() }));
const brands = vi.hoisted(() => ({ stopBrand: vi.fn(), startBrand: vi.fn() }));
vi.mock("@/lib/brands/stop", () => brands);

import { GET, POST } from "@/app/api/admin/signup-links/route";
import { makeSignupBrand, makeSignupLink } from "@/lib/tenant";
import { seedBrand } from "@/lib/tenant/testing/brand";
import { failingDocReads } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { signupLinkToken, type SignupLink, type SignupLinkLists } from "./types";

const DAY = 86_400_000;
const NOW = Date.parse("2027-01-12T09:00:00Z");
const FERN = "ten_fern-lane-suppers";
const operator = { tenantId: "ten_main", region: "us", source: "idtoken", userId: "uid_ops", role: "admin", email: "ops@example.com", emailVerified: true };
let db: FakeFirestore;
let link: SignupLink;

const request = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("https://app.example.com/api/admin/signup-links", { method, headers: { host: "app.example.com", origin: "https://app.example.com", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
async function read(): Promise<SignupLinkLists> {
  const res = await GET(request("GET"));
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  return res.json();
}
async function change(body: unknown) {
  const res = await POST(request("POST", body));
  return { status: res.status, body: await res.json() };
}
/** A founder's brand, made with the link on a day. */
async function madeBrand(accountId: string, name: string, at: string, over: Record<string, unknown> = {}) {
  const made = await makeSignupBrand({ token: signupLinkToken(link), accountId, name, rootDomain: "", region: "eu", terms: null, privacy: null, making: "" }, db, Date.parse(at));
  if (!made.ok) throw new Error("no brand");
  db.seed("tenants", made.tenantId, { ...db.raw("tenants", made.tenantId), ...over });
  return made.tenantId;
}

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  db = new FakeFirestore();
  store.of = () => db;
  vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
  vi.stubEnv("LOOPS_OPERATOR_EMAILS", "ops@example.com");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.example.com");
  session.getAdminContext.mockResolvedValue(operator);
  seedBrand(db, "ten_main");
  link = await makeSignupLink({ name: "First five founders", places: 5, days: 26 }, "uid_ops", db, Date.parse("2027-01-04T09:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("who sees it", () => {
  const asks: Array<[string, () => Promise<Response>]> = [
    ["reading", () => GET(request("GET"))],
    ["changing", () => POST(request("POST", { action: "make", name: "Mine", places: 1, days: 1 }))],
  ];

  it.each(asks)("is only the people who run the copy, for %s", async (_, ask) => {
    for (const [who, status] of [
      [null, 401],
      [{ ...operator, email: "owner@example.com" }, 404],
      [{ ...operator, emailVerified: false }, 404],
      [{ ...operator, email: undefined }, 404],
    ] as const) {
      session.getAdminContext.mockResolvedValue(who);
      expect((await ask()).status).toBe(status);
    }
    expect(db.dump("signup_links")).toHaveLength(1);
  });

  it.each(asks)("is nobody while the switch is off, or from another site, for %s", async (_, ask) => {
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "");
    expect((await ask()).status).toBe(404);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    vi.stubEnv("SIGNUP_LINKS_ENABLED", "true");
    expect((await POST(request("POST", { action: "make", name: "Mine", places: 1, days: 1 }, { origin: "https://evil.example" }))).status).toBe(403);
    expect(db.dump("signup_links")).toHaveLength(1);
  });
});

describe("the links", () => {
  it("are newest first, with an address only while they can be used", async () => {
    const full = await makeSignupLink({ name: "One friend", places: 1, days: 60 }, "uid_ops", db, NOW - 3 * DAY);
    db.seed("signup_links", full.id, { ...db.raw("signup_links", full.id), used: 1 });
    const past = await makeSignupLink({ name: "New year", places: 3, days: 2 }, "uid_ops", db, NOW - 5 * DAY);
    const { links, now } = await read();
    expect(links).toEqual([
      { id: full.id, name: "One friend", state: "full", used: 1, places: 1, ends: "2027-03-10T23:59:59.999Z", address: null },
      { id: past.id, name: "New year", state: "ended", used: 0, places: 3, ends: "2027-01-09T23:59:59.999Z", address: null },
      { id: link.id, name: "First five founders", state: "open", used: 0, places: 5, ends: "2027-01-30T23:59:59.999Z", address: `https://app.example.com/start/${signupLinkToken(link)}` },
    ]);
    expect(now).toBe("2027-01-12T09:00:00.000Z");
  });

  it("are made by whoever runs the copy, and theirs to send", async () => {
    const made = await change({ action: "make", name: " Friends of friends ", places: 3, days: 7 });
    expect(made).toEqual({ status: 201, body: { id: expect.stringMatching(/^sul_/) } });
    expect(db.raw("signup_links", made.body.id)).toMatchObject({ name: "Friends of friends", places: 3, used: 0, endsAt: "2027-01-19T23:59:59.999Z", createdBy: "uid_ops" });
    expect((await read()).links[0]).toMatchObject({ id: made.body.id, state: "open", address: expect.stringMatching(/\/start\/[a-z2-7]{40}$/) });
  });

  it("aren't made without a name, or with places or days they can't have", async () => {
    for (const wrong of [{ name: " " }, { name: "x".repeat(81) }, { places: 0 }, { places: 51 }, { places: 1.5 }, { days: 0 }, { days: 91 }, { days: "30" }, { createdBy: "uid_else" }]) {
      expect(await change({ action: "make", name: "Mine", places: 1, days: 1, ...wrong }), JSON.stringify(wrong)).toEqual({ status: 400, body: { error: "invalid_input" } });
    }
    expect(db.dump("signup_links")).toHaveLength(1);
  });

  it("end for good, whoever asks twice", async () => {
    expect(await change({ action: "end", linkId: link.id })).toEqual({ status: 200, body: {} });
    expect(await change({ action: "end", linkId: link.id })).toEqual({ status: 200, body: {} });
    expect((await read()).links[0]).toMatchObject({ state: "ended", ends: "2027-01-12T09:00:00.000Z", address: null });
    expect(db.raw("signup_links", link.id)).toMatchObject({ endedBy: "uid_ops" });
    expect(await change({ action: "end", linkId: `sul_${"a".repeat(20)}` })).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await change({ action: "end", linkId: "../ten_main" })).toEqual({ status: 400, body: { error: "invalid_input" } });
  });
});

describe("the brands made with a link", () => {
  it("show their name, their days and whether they are stopped, and nothing inside them", async () => {
    await madeBrand("uid_fern", "Fern Lane Suppers", "2027-01-04T10:00:00Z", { lastAdminVisitAt: "2027-01-12T08:00:00.000Z", tagline: "Suppers from local cooks", contactEmail: "ada@example.com" });
    await madeBrand("uid_kiln", "Harbour Kiln Pottery", "2027-01-05T10:00:00Z");
    await madeBrand("uid_bikes", "Tidewell Bike Repairs", "2027-01-06T10:00:00Z", { status: "suspended", stoppedAt: "2027-01-09T10:00:00.000Z" });
    await madeBrand("uid_quay", "Quayside Candles", "2027-01-07T10:00:00Z", { status: "suspended", stoppedAt: "2027-01-08T10:00:00.000Z", deletingAt: "2027-01-10T10:00:00.000Z" });
    const { brands: rows, links } = await read();
    expect(rows).toEqual([
      { id: "ten_quayside-candles", name: "Quayside Candles", link: "First five founders", state: "deleting", madeAt: "2027-01-07T10:00:00.000Z", openedAt: null, stoppedAt: "2027-01-08T10:00:00.000Z" },
      { id: "ten_tidewell-bike-repairs", name: "Tidewell Bike Repairs", link: "First five founders", state: "stopped", madeAt: "2027-01-06T10:00:00.000Z", openedAt: null, stoppedAt: "2027-01-09T10:00:00.000Z" },
      { id: "ten_harbour-kiln-pottery", name: "Harbour Kiln Pottery", link: "First five founders", state: "open", madeAt: "2027-01-05T10:00:00.000Z", openedAt: null, stoppedAt: null },
      { id: FERN, name: "Fern Lane Suppers", link: "First five founders", state: "open", madeAt: "2027-01-04T10:00:00.000Z", openedAt: "2027-01-12T08:00:00.000Z", stoppedAt: null },
    ]);
    expect(links[0]).toMatchObject({ used: 4 });
    // Nobody's brand that came any other way.
    expect(JSON.stringify(rows)).not.toContain("ten_main");
  });

  it("say which link each came with, so two of the same name can be told apart", async () => {
    await madeBrand("uid_fern", "My brand", "2027-01-04T10:00:00Z");
    link = await makeSignupLink({ name: "Harbour expo", places: 5, days: 30 }, "uid_ops", db, NOW);
    await madeBrand("uid_kiln", "My brand", "2027-01-05T10:00:00Z");
    expect((await read()).brands).toMatchObject([{ id: "ten_my-brand-2", name: "My brand", link: "Harbour expo" }, { id: "ten_my-brand", name: "My brand", link: "First five founders" }]);
    // One whose link isn't on the list says nothing of it.
    db.cols.get("signup_links")!.delete(link.id);
    expect((await read()).brands[0]).toMatchObject({ id: "ten_my-brand-2", link: null });
  });

  it("are the newest 200, as the links are, and say when there are more", async () => {
    expect((await read()).more).toEqual({ links: false, brands: false });
    const at = (n: number) => new Date(NOW - n * 1000).toISOString();
    for (let n = 1; n <= 200; n++) {
      seedBrand(db, `ten_${n}`, { signupLink: { id: link.id } });
      db.seed("signup_places", `uid_${n}`, { tenantId: `ten_${n}`, at: at(n) });
    }
    expect(await read()).toMatchObject({ brands: { length: 200 }, more: { links: false, brands: false } });
    seedBrand(db, "ten_201", { signupLink: { id: link.id } });
    db.seed("signup_places", "uid_201", { tenantId: "ten_201", at: at(201) });
    const friends = (n: number) => makeSignupLink({ name: "Friends", places: 1, days: 1 }, "uid_ops", db, NOW - n * 1000);
    for (let n = 1; n <= 199; n++) await friends(n);
    expect(await read()).toMatchObject({ links: { length: 200 }, more: { links: false, brands: true } });
    await friends(200);
    const { brands: rows, more } = await read();
    expect([rows.length, rows[0]!.id, rows.some((b) => b.id === "ten_201"), more]).toEqual([200, "ten_1", false, { links: true, brands: true }]);
  });

  it("say so when one can't be read, and leave out one taken away by hand", async () => {
    await madeBrand("uid_fern", "Fern Lane Suppers", "2027-01-04T10:00:00Z");
    const kiln = await madeBrand("uid_kiln", "Harbour Kiln Pottery", "2027-01-05T10:00:00Z");
    store.of = () => failingDocReads(db, "tenants", [FERN]);
    expect((await read()).brands).toMatchObject([{ id: kiln, state: "open" }, { id: FERN, name: FERN, link: null, state: "unread" }]);
    store.of = () => db;
    db.cols.get("tenants")!.delete(kiln);
    expect((await read()).brands).toMatchObject([{ id: FERN }]);
  });

  it("are stopped, saying what is left to do", async () => {
    await madeBrand("uid_fern", "Fern Lane Suppers", "2027-01-04T10:00:00Z");
    for (const [answer, left] of [
      [{ left: 0, pages: "none" }, null],
      [{ left: 0, pages: "done" }, null],
      [{ left: 2, pages: "later" }, "people_left"],
      [{ left: null, pages: "done" }, "people_left"],
      [{ left: 0, pages: "later" }, "pages_left"],
    ] as const) {
      brands.stopBrand.mockResolvedValueOnce({ ok: true, changed: true, signedOut: 1, ...answer });
      expect(await change({ action: "stop", brandId: FERN })).toEqual({ status: 200, body: { left } });
    }
    expect(brands.stopBrand).toHaveBeenCalledWith(FERN, { actor: "uid_ops" });
  });

  it("aren't stopped when that is the main brand, or it isn't clear which one that is", async () => {
    await madeBrand("uid_fern", "Fern Lane Suppers", "2027-01-04T10:00:00Z");
    for (const [why, status, error] of [["main_brand", 409, "main_brand"], ["main_brand_unknown", 409, "main_brand_unknown"], ["main_brand_missing", 409, "main_brand_unknown"], ["no_brand", 404, "not_found"], ["clock_off", 503, "failed"]] as const) {
      brands.stopBrand.mockResolvedValueOnce({ ok: false, why });
      expect(await change({ action: "stop", brandId: FERN })).toEqual({ status, body: { error } });
    }
  });

  it("are started again, saying what follows later, and never as if they were when they weren't", async () => {
    await madeBrand("uid_fern", "Fern Lane Suppers", "2027-01-04T10:00:00Z");
    for (const [answer, status, body] of [
      [{ ok: true, pages: "none", held: {} }, 200, { left: null }],
      [{ ok: true, pages: "later", held: {} }, 200, { left: "pages_not_back" }],
      [{ ok: false, why: "open" }, 200, { left: null }],
      [{ ok: false, why: "deleting" }, 409, { error: "deleting" }],
      [{ ok: false, why: "no_brand" }, 404, { error: "not_found" }],
    ] as const) {
      brands.startBrand.mockResolvedValueOnce(answer);
      expect(await change({ action: "start", brandId: FERN })).toEqual({ status, body });
    }
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // Stop's own error, with what the database said inside it: only the code is logged.
    brands.startBrand.mockRejectedValueOnce(new Error("14 UNAVAILABLE: for ada@example.com", { cause: Object.assign(new Error("for ada@example.com"), { code: 14 }) }));
    brands.startBrand.mockRejectedValueOnce(new Error("for ada@example.com"));
    for (let i = 0; i < 2; i += 1) expect(await change({ action: "start", brandId: FERN })).toEqual({ status: 503, body: { error: "not_started" } });
    expect(error.mock.calls).toEqual(["14", "unknown"].map((code) => ["[signup_links] a brand couldn't be started", { tenantId: FERN, code }]));
    expect(brands.startBrand).toHaveBeenCalledWith(FERN, { actor: "uid_ops" });
  });

  it("are the only ones this changes: any other brand isn't there", async () => {
    seedBrand(db, "ten_other");
    for (const action of ["stop", "start"]) {
      for (const brandId of ["ten_main", "ten_other", "ten_nobody"]) expect(await change({ action, brandId })).toEqual({ status: 404, body: { error: "not_found" } });
    }
    for (const wrong of [{ action: "stop" }, { action: "stop", brandId: "" }, { action: "delete", brandId: FERN }, {}, null]) expect((await change(wrong)).status).toBe(400);
    expect(brands.stopBrand).not.toHaveBeenCalled();
    expect(brands.startBrand).not.toHaveBeenCalled();
  });
});
