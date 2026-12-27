import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);

import { handleClosePreview, handleFinishBuiltPage, handleGetBuiltPage, handleOpenPreview, handlePublishBuiltPage, handleRestoreBuiltPage, handleTakeBuiltPageOffline, handleTakeSiteAddress } from "./admin";
import type { BuiltCard } from "./card";
import { FERN, LUMEN, ORIGIN, World } from "./testing/world";

// The card's APIs: origin, switch, sign-in, admins for changes, and only this brand's idea.

let w: World;
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  w = new World();
  session.getAdminContext.mockResolvedValue(FERN);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const req = (body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/admin/campaigns/spring/built-page`, { method: body === undefined ? "GET" : "POST", headers: { host: "app.example", "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
type Body = { error?: string; card?: BuiltCard | null; number?: number | null; behind?: boolean; movedToTesting?: boolean; checks?: unknown[]; address?: { name: string; origin: string } };
const read = async (r: Response): Promise<[number, Body]> => [r.status, (await r.json()) as Body];

const CHANGES = [
  ["publish", (r: Request) => handlePublishBuiltPage(r, "spring", w.deps), { draft: "bp_x", expectVersion: 0 }],
  ["restore", (r: Request) => handleRestoreBuiltPage(r, "spring", w.deps), { version: 1, expectVersion: 0 }],
  ["offline", (r: Request) => handleTakeBuiltPageOffline(r, "spring", w.deps), {}],
  ["finish", (r: Request) => handleFinishBuiltPage(r, "spring", w.deps), {}],
  ["preview", (r: Request) => handleOpenPreview(r, "spring", w.deps), { draft: "bp_x" }],
  ["close preview", (r: Request) => handleClosePreview(r, "spring", w.deps), {}],
  ["address", (r: Request) => handleTakeSiteAddress(r, w.deps), { name: "ferns", expect: "fernhill" }],
] as const;

describe("every change", () => {
  it.each(CHANGES)("%s: is for admins of the brand, from the app itself, with the switch on, and says what it takes", async (name, call, good) => {
    const status = async (r: Request) => (await call(r)).status;
    expect(await status(req(good, { origin: "https://fernhill.pages.example.com" }))).toBe(403);
    expect(await status(req({ ...good, more: 1 }))).toBe(400);
    session.getAdminContext.mockResolvedValue({ ...FERN, role: "member" });
    expect(await status(req(good))).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect(await status(req(good))).toBe(401);
    if (name !== "address") {
      session.getAdminContext.mockResolvedValue(LUMEN);
      expect(await status(req(good))).toBe(404);
    }
    session.getAdminContext.mockResolvedValue(FERN);
    vi.stubEnv("SITES_HOSTING_ENABLED", "");
    expect(await status(req(good))).toBe(404);
    expect(w.livePages.hosts.size).toBe(0);
  });
});

describe("the card's own way through", () => {
  it("publishes, restores and takes offline, each with the card after it", async () => {
    const draft = await w.save(FERN, "spring", "One");
    const [, before] = await read(await handleGetBuiltPage(req(), "spring", w.deps));
    expect(before.card).toMatchObject({ draft: { id: draft }, hosting: { open: true, address: { name: "fernhill", origin: "https://fernhill.pages.example.com" }, url: "https://fernhill.pages.example.com/spring/", live: null, versions: [], exploring: true, draftIsLive: false } });
    const [status, one] = await read(await handlePublishBuiltPage(req({ draft, expectVersion: 0 }), "spring", w.deps));
    expect([status, one.number, one.behind, one.movedToTesting]).toEqual([200, 1, false, true]);
    expect(one.card!.hosting).toMatchObject({ live: { number: 1 }, draftIsLive: true, exploring: false, versions: [{ number: 1, files: 1, editor: "Claude Code" }] });
    const two = await w.save(FERN, "spring", "Two");
    await handlePublishBuiltPage(req({ draft: two, expectVersion: 1 }), "spring", w.deps);
    expect((await read(await handleRestoreBuiltPage(req({ version: 1, expectVersion: 2 }), "spring", w.deps)))[1]).toMatchObject({ number: 3, card: { hosting: { live: { number: 3 }, versions: [{ number: 3, restoredFrom: 1 }, { number: 2 }, { number: 1 }] } } });
    const [, off] = await read(await handleTakeBuiltPageOffline(req({}), "spring", w.deps));
    expect(off).toMatchObject({ number: null, card: { hosting: { live: null } } });
    expect(await read(await handleTakeBuiltPageOffline(req({}), "spring", w.deps))).toEqual([409, { error: "not_live" }]);
  });

  it("opens a preview and closes it, with where it is on the card", async () => {
    const draft = await w.save(FERN, "spring", "One");
    const [status, body] = await read(await handleOpenPreview(req({ draft }), "spring", w.deps));
    expect(status).toBe(200);
    expect(body.card!.hosting!.preview).toEqual({ ...(body as { preview?: object }).preview, ofDraft: true });
    await w.save(FERN, "spring", "Two");
    expect((await read(await handleGetBuiltPage(req(), "spring", w.deps)))[1].card!.hosting!.preview).toMatchObject({ ofDraft: false });
    expect((await read(await handleClosePreview(req({}), "spring", w.deps)))[1].card!.hosting!.preview).toBeNull();
    expect(await read(await handleClosePreview(req({}), "spring", w.deps))).toEqual([409, { error: "no_preview" }]);
  });

  it("answers with the checks when one stops it, and never with a storage id of a live copy, a pass, a key or a person", async () => {
    const draft = await w.save(FERN, "spring", "One");
    w.db.raw("tenants", "ten_fernhill")!.emailSenderConfig = {};
    const [status, body] = await read(await handlePublishBuiltPage(req({ draft, expectVersion: 0 }), "spring", w.deps));
    expect([status, body.error]).toEqual([422, "checks_failed"]);
    expect(body.checks).toContainEqual(expect.objectContaining({ code: "privacy", result: "stops" }));
    w.db.raw("tenants", "ten_fernhill")!.emailSenderConfig = { privacyPolicyUrl: "https://fernhill.example/privacy" };
    await w.publish(FERN, "spring");
    const said = JSON.stringify((await read(await handleGetBuiltPage(req(), "spring", w.deps)))[1]);
    for (const hidden of [/lp_[a-z2-7]/, /uid_nina/, /"hash"/, /"k1"/]) expect(said).not.toMatch(hidden);
  });

  it("shows a brand that may no longer host only what it still has live, to take it offline", async () => {
    await w.live(FERN, "spring", "One");
    w.db.raw("tenants", "ten_fernhill")!.grantedFeatures = [];
    expect((await read(await handleGetBuiltPage(req(), "spring", w.deps)))[1].card).toMatchObject({ hosting: { open: false, live: { number: 1 } } });
    expect((await read(await handleTakeBuiltPageOffline(req({}), "spring", w.deps)))[1]).toMatchObject({ number: null, card: null });
    expect((await read(await handleGetBuiltPage(req(), "spring", w.deps)))[1].card).toBeNull();
  });
});

describe("picking an address", () => {
  const take = async (name: string, expected: string | null) => read(await handleTakeSiteAddress(req({ name, expect: expected }), w.deps));

  it("offers the brand's own name, takes what an admin types, and writes the grant down", async () => {
    delete w.db.raw("tenants", "ten_fernhill")!.siteAddress;
    await w.save(FERN, "spring", "One");
    expect((await read(await handleGetBuiltPage(req(), "spring", w.deps)))[1].card!.hosting).toMatchObject({ address: null, url: null, suggested: "fernhill-plants" });
    expect(await take("  Fern-Club ", null)).toEqual([200, { address: { name: "fern-club", origin: "https://fern-club.pages.example.com" }, behind: false }]);
    expect(w.db.dump("domain_grants")).toEqual([expect.objectContaining({ tenantId: "ten_fernhill", host: "fern-club.pages.example.com", action: "grant", method: "site_address", actorUid: "uid_nina" })]);
  });

  it("moves the pages with it, and says when the address didn't follow, which sending the name again finishes", async () => {
    await w.live(FERN, "spring", "One");
    w.livePages.failing.add("writeHost");
    expect((await take("ferns", "fernhill"))[1]).toMatchObject({ behind: true });
    w.livePages.failing.clear();
    expect((await take("ferns", "ferns"))[1]).toMatchObject({ behind: false });
    expect(w.livePages.text("ferns", "spring")).toContain("One");
    expect(w.livePages.hosts.get("fernhill")!.host.movedTo).toBe("ferns");
    expect(w.db.dump("domain_grants")).toHaveLength(1);
  });

  it("refuses a name that is someone's, kept back or not a name, a change made since, and a brand that may not host", async () => {
    for (const [name, error] of [["lumen", "taken"], ["login", "reserved"], ["Fern club!", "letters"], ["ab", "too_short"], ["", "empty"], ["a".repeat(41), "too_long"]] as const) expect((await take(name, "fernhill"))[1].error, name).toBe(error);
    expect(await take("ferns", null)).toEqual([409, { error: "changed" }]);
    w.db.raw("tenants", "ten_fernhill")!.grantedFeatures = [];
    expect(await take("ferns", "fernhill")).toEqual([403, { error: "not_allowed" }]);
    vi.stubEnv("SITES_PAGES_HOST", "");
    expect(await take("ferns", "fernhill")).toEqual([503, { error: "no_hosting" }]);
  });
});
