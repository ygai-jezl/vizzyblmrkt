import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { TenantCollection } from "@/lib/tenant/repository";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { linksOffYouGrow, linkTagging } from "./load";

/** What the tagger learns about a brand: Harbour Kiln (ten_kiln), beside another brand on the same copy. */
const ctx: TenantContext = { tenantId: "ten_kiln", region: "eu", source: "system" };
const SEND = { kind: "newsletter", id: "nl_1", title: "Spring glazes" } as const;
const kiln = (over: Partial<Tenant> = {}) =>
  ({ id: "ten_kiln", tenantName: "Harbour Kiln", rootDomain: "harbourkiln.example", allowedOrigins: [], linkTags: { on: true }, ...over }) as unknown as Tenant;

/** A page's address, proven by the tag the brand put on it. */
const provenClaim = (origin: string) => {
  const at = new Date().toISOString();
  return { origin, token: "a".repeat(32), state: "proven", addedAt: at, provenAt: at, lastFoundAt: at };
};

/** What publishing at the brand's own address needs on. */
const HOSTING = ["SITES_HOSTING_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_LOOKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_MCP_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED"];

let db: FakeFirestore;
/** Every read of the brand's data, as the repository makes them. */
const watchReads = () => ({ find: vi.spyOn(TenantCollection.prototype, "find"), getById: vi.spyOn(TenantCollection.prototype, "getById") });
let reads: ReturnType<typeof watchReads>;
beforeEach(() => {
  vi.stubEnv("LINK_TAGS_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://launch.example");
  db = new FakeFirestore();
  db.seed("campaigns", "cmp_clay", { tenantId: "ten_kiln", waitlistName: "Clay for beginners" });
  db.seed("campaigns", "ul-updates", { tenantId: "ten_kiln", waitlistName: "Get our monthly update", linkOnly: true });
  db.seed("campaigns", "cmp_other", { tenantId: "ten_other", waitlistName: "Someone else's" });
  const app = (id: string, host: string, over: object = {}) => db.seed("product_connections", id, { tenantId: "ten_kiln", kind: "custom", status: "active", linkDomains: [host], signupUrl: `https://${host}/join`, ...over });
  app("con_1", "bookings.example");
  app("con_2", "members.example", { status: "paused" });
  app("con_3", "oldapp.example", { status: "revoked" });
  app("con_4", "sandbox.example", { kind: "sandbox" });
  app("con_5", "otherapp.example", { tenantId: "ten_other" });
  reads = watchReads();
});
const nothingRead = () => {
  expect(reads.find).not.toHaveBeenCalled();
  expect(reads.getById).not.toHaveBeenCalled();
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const tagged = async (address: string, tenant = kiln()) => {
  const tagger = await linkTagging(ctx, tenant, db)!.tagger(SEND, [`See ${address}`]);
  return tagger !== null && tagger.text(address) !== address;
};

describe("linksOffYouGrow", () => {
  const [idea, hosted, shop] = ["https://launch.example/waitlist/cmp_clay", "https://harbour-kiln.pages.example/cmp_clay/", "https://harbourkiln.example/shop"];

  it("looks through everything a link can be in, on any address this copy serves pages at", () => {
    vi.stubEnv("SITES_PAGES_HOST", "pages.example");
    vi.stubEnv("EMAIL_LINK_ORIGIN", "https://test-copy.example");
    expect(linksOffYouGrow([`Join us: ${idea}`, null, undefined, "", hosted, "https://test-copy.example/waitlist/cmp_clay"])).toBe(false);
    // What only the address says is served here: a form on this copy's own, or on the one its emails link to.
    expect(linksOffYouGrow(["https://launch.example/embed/cmp_clay", "https://test-copy.example/embed/cmp_clay"])).toBe(false);
    expect(linksOffYouGrow(["https://harbourkiln.example/embed/cmp_clay"])).toBe(true);
    expect(linksOffYouGrow([`Join us: ${idea}`, null, shop])).toBe(true);
    expect(linksOffYouGrow([])).toBe(false);
  });

  it("takes no address for one of this copy's while none is set", () => {
    vi.stubEnv("SITES_PAGES_HOST", "");
    expect(linksOffYouGrow([hosted])).toBe(true);
  });
});

describe("linkTagging", () => {
  it("is null, with nothing read, while the switch or the brand's tick is off", async () => {
    expect(linkTagging(ctx, kiln({ linkTags: undefined }), db)).toBeNull();
    expect(linkTagging(ctx, kiln({ linkTags: { on: false } }), db)).toBeNull();
    expect(linkTagging(ctx, null, db)).toBeNull();
    vi.stubEnv("LINK_TAGS_ENABLED", "");
    expect(linkTagging(ctx, kiln(), db)).toBeNull();
    nothingRead();
  });

  it("reads nothing for something with no https link in it", async () => {
    expect(await linkTagging(ctx, kiln(), db)!.tagger(SEND, ["Classes start on Friday", null, undefined, "http://harbourkiln.example"])).toBeNull();
    nothingRead();
  });

  it("knows the brand's site and its connected apps, but not a revoked one, the sandbox's or another brand's", async () => {
    expect(await tagged("https://harbourkiln.example/classes")).toBe(true);
    expect(await tagged("https://bookings.example/kiln")).toBe(true);
    expect(await tagged("https://my.members.example/")).toBe(true);
    for (const other of ["https://oldapp.example/", "https://sandbox.example/", "https://otherapp.example/"]) expect(await tagged(other), other).toBe(false);
  });

  it("doesn't take the domains an app may link to for its own: one can be a service, or the builder it is on", async () => {
    db.seed("product_connections", "con_6", { tenantId: "ten_kiln", kind: "custom", status: "active", linkDomains: ["manus.space", "cal.com", "stripe.com"], signupUrl: "https://harbourkiln.manus.space/join" });
    expect(await tagged("https://harbourkiln.manus.space/classes")).toBe(true);
    for (const other of ["https://glazeco.manus.space/", "https://manus.space/", "https://cal.com/glazeco", "https://buy.stripe.com/x"]) expect(await tagged(other), other).toBe(false);
  });

  it("knows an app on a builder's domain by the addresses it was given, and a page it connected", async () => {
    db.seed("product_connections", "con_6", {
      tenantId: "ten_kiln", kind: "custom", status: "active", linkDomains: ["base44.app"], signupUrl: "https://kiln-app.base44.app/sign-up",
      contextEndpoint: { url: "https://kiln-functions.base44.app/context", enabled: true, timeoutMs: 2000 },
      // Somebody else's service that hears about sign-ups: not on its link domains, so not its page.
      webhookEndpoint: { url: "https://hooks.automation.example/kiln", enabled: true },
    });
    db.seed("product_connections", "con_7", { tenantId: "ten_kiln", kind: "custom", status: "active", linkDomains: ["manus.space"], webhookEndpoint: { url: "https://kiln-shop.manus.space/hooks", enabled: true } });
    for (const own of ["https://kiln-app.base44.app/classes", "https://kiln-functions.base44.app/", "https://kiln-shop.manus.space/mugs"]) expect(await tagged(own), own).toBe(true);
    for (const other of ["https://someone-else.base44.app/", "https://hooks.automation.example/kiln"]) expect(await tagged(other), other).toBe(false);

    const origin = "https://spring.lovable.app";
    const connected = kiln({ pageTagOrigins: [origin], pageTagClaims: [provenClaim(origin)] });
    expect(await tagged(`${origin}/visit`, connected)).toBe(false);
    for (const on of ["SITES_PAGE_KEYS_ENABLED", "SITES_TAG_VERIFY_ENABLED"]) vi.stubEnv(on, "true");
    expect(await tagged(`${origin}/visit`, connected)).toBe(true);
    expect(await tagged("https://summer.lovable.app/visit", connected)).toBe(false);
  });

  it("knows a page the brand published at its own address here, and not its neighbour's or a preview", async () => {
    const page = "https://harbour-kiln.pages.example/cmp_clay/";
    const hosted = kiln({ siteAddress: { name: "harbour-kiln", old: ["kiln"], since: "2026-12-28T10:00:00Z" } });
    vi.stubEnv("SITES_PAGES_HOST", "pages.example");
    expect(await tagged(page, hosted)).toBe(false);
    for (const on of HOSTING) vi.stubEnv(on, "true");
    expect(await tagged(page, hosted)).toBe(true);
    // The name it had before sends visitors on, with what is after the question mark.
    expect(await tagged("https://kiln.pages.example/cmp_clay/", hosted)).toBe(true);
    for (const other of ["https://someone-else.pages.example/cmp_other/", "https://preview-abc.pages.example/cmp_clay/", "https://pages.example/"]) expect(await tagged(other, hosted), other).toBe(false);
  });

  it("knows the copy's address from where its emails link, when nothing else says it", async () => {
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "");
    expect(await tagged("https://launch.example/waitlist/cmp_clay")).toBe(false);
    vi.stubEnv("EMAIL_LINK_ORIGIN", "https://launch.example/");
    expect(await tagged("https://launch.example/waitlist/cmp_clay")).toBe(true);
    expect(await tagged("https://launch.example/waitlist/cmp_other")).toBe(false);
  });

  it("knows both of the copy's addresses when its emails link somewhere else, as a test copy's do", async () => {
    vi.stubEnv("EMAIL_LINK_ORIGIN", "https://test-copy.example");
    for (const host of ["launch.example", "test-copy.example"]) {
      expect(await tagged(`https://${host}/waitlist/cmp_clay`), host).toBe(true);
      expect(await tagged(`https://${host}/waitlist/cmp_other`), host).toBe(false);
    }
  });

  it("knows its own YouGrow pages by their idea, and not another brand's, a deleted one's or a private list's", async () => {
    expect(await tagged("https://launch.example/waitlist/cmp_clay?t=ten_kiln")).toBe(true);
    for (const other of ["cmp_other", "cmp_other?t=ten_other", "cmp_gone", "ul-updates"]) expect(await tagged(`https://launch.example/waitlist/${other}`), other).toBe(false);
  });

  it("leaves a page on the brand's own domain alone when it can't tell whether it is a private list's", async () => {
    const page = "https://harbourkiln.example/waitlist/ul-updates";
    expect(await tagged(page)).toBe(false);
    // A page of its own that only happens to be kept there.
    expect(await tagged("https://harbourkiln.example/waitlist/spring")).toBe(true);
    // Its idea can't be read.
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    reads.getById.mockRejectedValueOnce(new Error("unavailable"));
    expect(await tagged(page)).toBe(false);
    // More ideas are named than are looked up.
    const many = Array.from({ length: 20 }, (_, i) => `https://harbourkiln.example/waitlist/cmp_${i}`);
    reads.getById.mockClear();
    const tagger = (await linkTagging(ctx, kiln(), db)!.tagger(SEND, [...many, page]))!;
    expect(reads.getById).toHaveBeenCalledTimes(20);
    expect(tagger.text(page)).toBe(page);
    expect(tagger.text(many[19]!)).not.toBe(many[19]);
  });

  it("reads a brand's apps and ideas once for a run of sends", async () => {
    const tagging = linkTagging(ctx, kiln(), db)!;
    const words = ["https://launch.example/waitlist/cmp_clay and https://launch.example/waitlist/cmp_other"];
    const first = await tagging.tagger(SEND, words);
    const second = await tagging.tagger({ ...SEND, id: "nl_2" }, words);
    expect(reads.find).toHaveBeenCalledTimes(1);
    expect(reads.getById.mock.calls.map((c) => c[0])).toEqual(["cmp_clay", "cmp_other"]);
    expect(first!.code).not.toBe(second!.code);
  });

  it("holds nothing up when a read fails: those links go out as written, and the log says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    reads.find.mockRejectedValue(new Error("unavailable"));
    reads.getById.mockRejectedValue(new Error("unavailable"));
    expect(await tagged("https://bookings.example/kiln")).toBe(false);
    expect(await tagged("https://launch.example/waitlist/cmp_clay")).toBe(false);
    expect(await tagged("https://harbourkiln.example/classes")).toBe(true);
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain("harbourkiln");
  });

  it("holds nothing up when a read never answers: after five seconds those links go out as written", async () => {
    vi.useFakeTimers();
    try {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      reads.find.mockReturnValue(new Promise(() => undefined));
      let app: boolean | undefined;
      void tagged("https://bookings.example/kiln").then((t) => (app = t));
      await vi.advanceTimersByTimeAsync(4_900);
      expect(app).toBeUndefined();
      await vi.advanceTimersByTimeAsync(200);
      expect(app).toBe(false);
      expect(warn).toHaveBeenCalledOnce();
      // One that answers leaves no timer behind to keep the job waiting.
      reads.find.mockResolvedValue([]);
      await tagged("https://harbourkiln.example/classes");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds nothing up when it goes wrong itself: the words go out as written, and the log says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // A record and words it can't read stand in for any fault of its own.
    expect(await linkTagging(ctx, kiln({ allowedOrigins: {} as never }), db)!.tagger(SEND, ["https://harbourkiln.example"])).toBeNull();
    const tagger = (await linkTagging(ctx, kiln(), db)!.tagger(SEND, ["https://harbourkiln.example"]))!;
    const words = { not: "words" } as never;
    for (const put of [tagger.address, tagger.text, tagger.html, tagger.body]) expect(put(words)).toBe(words);
    expect(warn).toHaveBeenCalledTimes(4);
  });
});
