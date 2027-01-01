import { crc32 } from "node:zlib";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bucket } from "@/lib/carousel/testing/pretendBucket";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { BrandAsset } from "@/lib/types/brandAsset";

// Screenshots from upload to delete, over the real routes, with a pretend bucket and database.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("firebase-admin/app", async () => (await import("@/lib/carousel/testing/pretendBucket")).app);
vi.mock("firebase-admin/storage", async () => (await import("@/lib/carousel/testing/pretendBucket")).storage);
// Drawing an image takes seconds. What it's drawn from is enough here.
vi.mock("@/lib/content/imageStyle/render/render", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/content/imageStyle/render/render")>()), renderPng: async () => Buffer.from("drawn") }));

const { POST } = await import("./upload/route");
const one = await import("./[id]/route");
const { GET: open } = await import("./[id]/file/route");
const { GET: openPublic } = await import("@/app/api/brand-asset/[category]/[...path]/route");
const { inTurn } = await import("@/lib/carousel/draw/queue");
const { brandAssetUrl } = await import("@/lib/content/brandKit");
const { renderStyleImage } = await import("@/lib/content/imageStyle/render/styleImage");

const member = (tenantId = "ten_A"): TenantContext => ({ tenantId, region: "us", source: "idtoken", userId: "usr_member", role: "member" });
const plain = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#33aa77" } });
const PNG = await plain(40, 30).png().toBuffer();

async function add(bytes: Buffer = PNG, facts: Record<string, string> = {}, type = "image/png", category = "screenshot", headers: Record<string, string> = {}) {
  const body = new FormData();
  body.append("category", category);
  body.append("file", new File([new Uint8Array(bytes)], "people.png", { type }));
  for (const [name, value] of Object.entries(facts)) body.append(name, value);
  const res = await POST(new Request("http://localhost/api/admin/brand-kit/assets/upload", { method: "POST", headers, body }));
  return { status: res.status, ...((await res.json()) as { asset?: BrandAsset; error?: string; message?: string }) };
}
const added = async (...how: Parameters<typeof add>) => (await add(...how)).asset!;
const at = (id: string) => ({ params: Promise.resolve({ id }) });
const send = (method: string, body?: unknown) => new Request("http://localhost/x", { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const change = async (asset: BrandAsset, body: unknown) => {
  const res = await one.PATCH(send("PATCH", body), at(asset.id));
  return [res.status, await res.json()] as const;
};
const signedIn = (asset: BrandAsset) => open(send("GET"), at(asset.id));
const anyone = (asset: BrandAsset, category: string = asset.category) => openPublic(send("GET"), { params: Promise.resolve({ category, path: [asset.tenantId, asset.filename] }) });
const status = async (res: Promise<Response>) => (await res).status;

beforeEach(() => {
  vi.stubEnv("EMAIL_ASSET_BUCKET", "example-assets");
  vi.stubEnv("CAROUSELS_ENABLED", "true");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  bucket.empty();
  const db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_A");
  seedBrand(db, "ten_B");
  session.getAdminContext.mockResolvedValue(member());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a new screenshot", () => {
  it("opens for its brand's own people and for nobody else, whatever address they try", async () => {
    const asset = await added();
    expect([...bucket.files.keys()]).toEqual([`brand/ten_A/private-screenshots/${asset.filename}`]);
    expect(brandAssetUrl(asset)).toBe(`/api/admin/brand-kit/assets/${asset.id}/file`);

    const mine = await signedIn(asset);
    expect([mine.status, mine.headers.get("content-type"), mine.headers.get("cache-control"), mine.headers.get("x-content-type-options")]).toEqual([200, "image/png", "private, max-age=3600", "nosniff"]);
    expect(await sharp(Buffer.from(await mine.arrayBuffer())).metadata()).toMatchObject({ width: 40, height: 30 });

    for (const kind of ["screenshot", "private-screenshot", "icon", "graphic", "header", "page"]) expect(await status(anyone(asset, kind)), kind).toBe(404);
    session.getAdminContext.mockResolvedValue(member("ten_B"));
    expect(await status(signedIn(asset))).toBe(404);
    session.getAdminContext.mockResolvedValue(null);
    expect(await status(signedIn(asset))).toBe(401);
  });

  it("changes nothing for one added before, whose links still open", async () => {
    vi.stubEnv("CAROUSELS_ENABLED", "false");
    const before = await added(PNG, { shows: "People", madeUp: "true" });
    expect(Object.keys(before).sort()).toEqual(["byteSize", "category", "createdAt", "filename", "height", "id", "mimeType", "tenantId", "title", "width"]);
    vi.stubEnv("CAROUSELS_ENABLED", "true");
    expect(brandAssetUrl(before)).toBe(`/api/brand-asset/screenshot/ten_A/${before.filename}`);
    expect([await status(anyone(before)), await status(signedIn(before))]).toEqual([200, 200]);
  });

  it("stays private, and still opens, after the switch goes off again", async () => {
    const asset = await added();
    vi.stubEnv("CAROUSELS_ENABLED", "false");
    expect([await status(signedIn(asset)), await status(anyone(asset))]).toEqual([200, 404]);
  });

  it("isn't added at all when the page said it stays private and it can't", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "carousels");
    const db = store.db as FakeFirestore;
    const refused = { status: 409, error: "not_private", message: expect.stringContaining("Reload the page") };
    const none = () => expect([bucket.files.size, db.cols.get("brand_assets")?.size ?? 0]).toEqual([0, 0]);
    // Its grant has gone since the page was opened.
    expect(await add(PNG, { private: "true" })).toMatchObject(refused);
    none();
    // It has one, and its record can't be read just now.
    seedBrand(db, "ten_A", { grantedFeatures: ["carousels"] });
    db.getFails = (collection) => collection === "tenants";
    expect(await add(PNG, { private: "true" })).toMatchObject(refused);
    none();
    db.getFails = undefined;
    expect((await add(PNG, { private: "true" })).asset?.private).toBe(true);
    vi.stubEnv("CAROUSELS_ENABLED", "false");
    expect(await add(PNG, { private: "true" })).toMatchObject(refused);
    // Nobody was told a graphic is private, and a page that says nothing adds one as ever.
    expect((await add(PNG, { private: "true" }, "image/png", "graphic")).status).toBe(200);
    expect((await add()).asset?.private).toBeUndefined();
  });

  it("isn't added at all from a page left open on another brand", async () => {
    expect(await add(PNG, {}, "image/png", "screenshot", { "x-for-brand": "ten_B" })).toMatchObject({ status: 409, error: "other_brand", message: expect.stringContaining("Switch back") });
    expect([bucket.files.size, (store.db as FakeFirestore).cols.get("brand_assets")?.size ?? 0]).toEqual([0, 0]);
    expect((await add(PNG, {}, "image/png", "screenshot", { "x-for-brand": "ten_A" })).status).toBe(200);
  });

  it("is only shown by an image, which anyone can see, once somebody says it may be", async () => {
    const image = async () => (await renderStyleImage({ ctx: member(), tenant: null, template: "product_noir", size: "square", headline: "Hi" }))!.note;
    const shown = async (asset: BrandAsset) => {
      bucket.reads = [];
      return [await image(), bucket.reads.some((key) => key.endsWith(asset.filename))];
    };
    const asset = await added(PNG, { inImages: "yes" });
    expect(asset.inImages).toBeUndefined();
    expect(await shown(asset)).toEqual(["no_screenshot", false]);
    expect((await change(asset, { inImages: true }))[0]).toBe(200);
    expect(await shown(asset)).toEqual(["bundled_font", true]);
    // The newest that may be shown, not the newest.
    const newer = await added();
    expect((await shown(newer))[1]).toBe(false);
    expect(await shown(asset)).toEqual(["bundled_font", true]);
    const newest = await added(PNG, { inImages: "true" });
    expect((await shown(newest))[1]).toBe(true);
    expect((await change(newest, { inImages: false }))[0]).toBe(200);
    expect((await shown(newest))[1]).toBe(false);
  });

  it("can be kept out of images again after the switch goes off, and nothing else about it changed", async () => {
    const asset = await added(PNG, { inImages: "true" });
    vi.stubEnv("CAROUSELS_ENABLED", "false");
    for (const more of [{ inImages: true }, { inImages: false, shows: "People" }, { madeUp: false }]) expect((await change(asset, more))[0], JSON.stringify(more)).toBe(400);
    expect(await change(asset, { title: "People", inImages: false })).toEqual([200, { asset: { ...asset, title: "People", inImages: false } }]);
  });

  it("keeps how sharp its screen was, from the browser that captured it or from its own file", async () => {
    const mac = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#33aa77" } }).withMetadata({ density: 144 }).png().toBuffer();
    const sharpness = async (...how: Parameters<typeof added>) => (({ density, densityGuessed }) => [density, densityGuessed])(await added(...how));
    expect([await sharpness(PNG, { density: "1.25" }), await sharpness(mac), await sharpness(mac, { density: "1" })]).toEqual([[1.25, true], [2, undefined], [1, true]]);
    // The page a picture was taken on knows it for certain.
    expect(await sharpness(PNG, { density: "3", densitySure: "true" })).toEqual([3, undefined]);
    for (const density of ["", "0", "9", "sharp"]) expect((await added(PNG, { density })).density).toBeUndefined();
  });

  it("leaves no file behind when it can't be listed, as nobody could see or delete that", async () => {
    const db = store.db as FakeFirestore;
    db.createFails = (collection) => collection === "brand_assets";
    expect(await add()).toMatchObject({ status: 502, error: "record_failed" });
    expect(bucket.files.size).toBe(0);
  });

  it("leaves icons and graphics as they were", async () => {
    const icon = await added(PNG, { shows: "A leaf" }, "image/png", "icon");
    expect([icon.private, icon.shows, await status(anyone(icon))]).toEqual([undefined, undefined, 200]);
    expect((await change(icon, { shows: "A leaf" }))[0]).toBe(400);
  });
});

describe("what a screenshot says about itself", () => {
  it("is kept when it's added, and can be changed", async () => {
    const asset = await added(PNG, { shows: "  Five new sign-ups ", madeUp: "true" });
    expect(asset).toMatchObject({ shows: "Five new sign-ups", madeUp: true });
    expect(await change(asset, { title: "People", shows: " The People page ", madeUp: false })).toEqual([200, { asset: { ...asset, title: "People", shows: "The People page", madeUp: false } }]);
    expect(await change(asset, { shows: "" })).toEqual([200, { asset: expect.objectContaining({ title: "People", shows: "" }) }]);
  });

  it("is left out when nothing is said", async () => {
    const asset = await added(PNG, { shows: "   ", madeUp: "false" });
    expect([asset.shows, asset.madeUp]).toEqual([undefined, undefined]);
  });

  it("can't be anything but words and a yes or no", async () => {
    const asset = await added();
    for (const wrong of [{ shows: 7 }, { madeUp: "yes" }, { shows: "x".repeat(201) }, {}, null, { title: "People", madeUp: 1 }, { inImages: "true" }, { private: false }]) expect((await change(asset, wrong))[0], JSON.stringify(wrong)).toBe(400);
    expect((await change(asset, { title: " " }))[1]).toMatchObject({ message: "Name can't be empty." });
  });

  it("is only for a brand that may make carousels", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "carousels");
    // Its screenshots are as they always were, so its images can go on showing them.
    const asset = await added(PNG, { shows: "People" });
    expect([asset.private, asset.shows, await status(anyone(asset))]).toEqual([undefined, undefined, 200]);
    expect((await change(asset, { shows: "People" }))[0]).toBe(400);
    expect((await change(asset, { title: "People" }))[0]).toBe(200);
  });
});

describe("a picture a slide has to be able to open", () => {
  it("is turned the right way up, since its note to turn it is taken out", async () => {
    const photo = await sharp({ create: { width: 60, height: 20, channels: 3, background: "#3344aa" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const asset = await added(photo, {}, "image/jpeg");
    expect([asset.width, asset.height]).toEqual([20, 60]);
    const [kept] = bucket.files.values();
    expect(await sharp(kept).metadata()).toMatchObject({ format: "jpeg", width: 20, height: 60 });
    expect((await sharp(kept).metadata()).orientation).toBeUndefined();
  });

  it("is refused when it's too large to open, as only a slide would find out later", async () => {
    const huge = Buffer.from(PNG);
    huge.writeUInt32BE(9000, 16);
    huge.writeUInt32BE(9000, 20);
    huge.writeUInt32BE(crc32(huge.subarray(12, 29)), 29);
    expect(await add(huge)).toMatchObject({ status: 400, error: "cant_open", message: expect.stringContaining("too large for a slide") });
    vi.stubEnv("CAROUSELS_ENABLED", "false");
    expect((await add(huge)).status).toBe(200);
  });

  it("waits its turn to be turned, and says so when there are too many", async () => {
    const photo = await plain(60, 20).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    let done = () => {};
    const busy = Array.from({ length: 40 }, () => inTurn(() => new Promise<void>((resolve) => (done = resolve))));
    expect(await add(photo, {}, "image/jpeg")).toMatchObject({ status: 429, error: "busy", message: expect.stringContaining("Try again") });
    expect((await add()).status).toBe(200);
    for (const turn of busy) {
      await new Promise((resolve) => setTimeout(resolve));
      done();
      await turn;
    }
  });
});

describe("deleting a screenshot", () => {
  it("takes its file away, wherever that is", async () => {
    const asset = await added();
    expect(await status(one.DELETE(send("DELETE"), at(asset.id)))).toBe(200);
    expect([bucket.files.size, await status(signedIn(asset))]).toEqual([0, 404]);
    vi.stubEnv("CAROUSELS_ENABLED", "false");
    const before = await added();
    expect(await status(one.DELETE(send("DELETE"), at(before.id)))).toBe(200);
    expect(bucket.files.size).toBe(0);
  });

  it("keeps a private one listed when its file couldn't be deleted, so it can be tried again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const asset = await added();
    bucket.fails = "delete";
    expect(await status(one.DELETE(send("DELETE"), at(asset.id)))).toBe(502);
    bucket.fails = null;
    expect(await status(signedIn(asset))).toBe(200);
    expect(await status(one.DELETE(send("DELETE"), at(asset.id)))).toBe(200);
  });
});
