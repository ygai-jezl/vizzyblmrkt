import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { TenantCollection } from "@/lib/tenant/repository";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { linkTagging } from "./load";

/** What the tagger learns about a brand: Harbour Kiln (ten_kiln), beside another brand on the same copy. */
const ctx: TenantContext = { tenantId: "ten_kiln", region: "eu", source: "system" };
const SEND = { kind: "newsletter", id: "nl_1", title: "Spring glazes" } as const;
const kiln = (over: Partial<Tenant> = {}) =>
  ({ id: "ten_kiln", tenantName: "Harbour Kiln", rootDomain: "harbourkiln.example", allowedOrigins: [], linkTags: { on: true }, ...over }) as unknown as Tenant;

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
  db.seed("product_connections", "con_1", { tenantId: "ten_kiln", kind: "custom", status: "active", linkDomains: ["bookings.example"] });
  db.seed("product_connections", "con_2", { tenantId: "ten_kiln", kind: "custom", status: "paused", linkDomains: ["members.example"] });
  db.seed("product_connections", "con_3", { tenantId: "ten_kiln", kind: "custom", status: "revoked", linkDomains: ["oldapp.example"] });
  db.seed("product_connections", "con_4", { tenantId: "ten_kiln", kind: "sandbox", status: "active", linkDomains: ["sandbox.example"] });
  db.seed("product_connections", "con_5", { tenantId: "ten_other", kind: "custom", status: "active", linkDomains: ["otherapp.example"] });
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

  it("knows its own YouGrow pages by their idea, and not another brand's, a deleted one's or a private list's", async () => {
    expect(await tagged("https://launch.example/waitlist/cmp_clay?t=ten_kiln")).toBe(true);
    for (const other of ["cmp_other", "cmp_other?t=ten_other", "cmp_gone", "ul-updates"]) expect(await tagged(`https://launch.example/waitlist/${other}`), other).toBe(false);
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

  it("holds nothing up when it goes wrong itself: the words go out as written, and the log says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // A record and words it can't read stand in for any fault of its own.
    expect(await linkTagging(ctx, kiln({ allowedOrigins: {} as never }), db)!.tagger(SEND, ["https://harbourkiln.example"])).toBeNull();
    const tagger = (await linkTagging(ctx, kiln(), db)!.tagger(SEND, ["https://harbourkiln.example"]))!;
    const words = { not: "words" } as never;
    for (const put of [tagger.text, tagger.html, tagger.body]) expect(put(words)).toBe(words);
    expect(warn).toHaveBeenCalledTimes(4);
  });
});
