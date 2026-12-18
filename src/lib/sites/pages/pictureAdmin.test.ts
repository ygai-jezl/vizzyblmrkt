import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({
  stored: [] as Array<{ tenantId: string; category: string; bytes: Buffer }>,
  storeBrandAsset: vi.fn(),
  deleteBrandAssetBytes: vi.fn(async () => {}),
  removeBrandAssetBytes: vi.fn(async () => true),
}));
vi.mock("@/lib/tenant/brandAssetStore", () => store);

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike } from "@/lib/tenant/types";
import { PAGE_PICTURE_LIMITS } from "../blocks/pictures";
import { PageDraftSchema, type PageDraft } from "../blocks/schema";
import { handleDeletePagePicture, handleListPagePictures, handleUploadPagePicture, PAGE_PICTURES_LISTED } from "./pictureAdmin";

// An idea page's pictures: the switch, sign-in, admins for changes, still pictures by their bytes
// without their details, the brand's own only, and none deleted while a page uses it.

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const OURS = "0b4e8a52-3f0e-4b8e-9d55-1c2f3a4b5c6d";
const THEIRS = "7d6c5b4a-3f2e-4d1c-8b0a-9e8f7d6c5b4a";
const ICON = "11111111-2222-4333-8444-555555555555";

// A small JPEG with EXIF (a place and a camera) before its frame, as a phone would send.
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const seg = (marker: number, payload: number[]) => [0xff, marker, ...be16(payload.length + 2), ...payload];
const GPS = ascii("GPS 51.5N 0.1W Phone 12");
const jpeg = (w: number, h: number, exif = true) =>
  Buffer.from([0xff, 0xd8, ...(exif ? seg(0xe1, [...ascii("Exif"), 0, 0, ...GPS]) : []), ...seg(0xc0, [8, ...be16(h), ...be16(w), 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 0x3f, 0]), 1, 2, 3, 0xff, 0xd9]);

const req = (method: string, path = "", body?: BodyInit, headers: Record<string, string> = {}) =>
  new Request(`https://yougrow.test/api/admin/sites/page-pictures${path}`, { method, headers: { host: "yougrow.test", ...headers }, body });
const upload = (bytes: Buffer, name = "fern.jpg", type = "image/jpeg") => {
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], name, { type }));
  return req("POST", "", fd);
};

const row = (tenantId: string, category: string, n = 0) => ({
  tenantId,
  category,
  filename: `file-${n}.jpg`,
  mimeType: "image/jpeg",
  title: "A picture",
  byteSize: 1000,
  width: 1600,
  height: 900,
  createdAt: `2026-12-17T00:00:${String(n).padStart(2, "0")}.000Z`,
});

function draftWith(picture: string | null): PageDraft {
  return PageDraftSchema.parse({
    look: "clean",
    blocks: [
      { id: "hero", kind: "hero", eyebrow: "", heading: "Plants", lede: "", button: "Join", ...(picture ? { picture: { id: picture, description: "" } } : {}) },
      { id: "waitlist", kind: "waitlist", heading: "Join", line: "" },
      { id: "footer", kind: "footer", line: "", contact: "" },
    ],
  });
}

function world() {
  const db = new FakeFirestore();
  db.seed("brand_assets", OURS, { id: OURS, ...row("ten_A", "page") });
  db.seed("brand_assets", THEIRS, { id: THEIRS, ...row("ten_B", "page") });
  db.seed("brand_assets", ICON, { id: ICON, ...row("ten_A", "icon") });
  return { db, deps: { db: db as unknown as FirestoreLike } };
}
const page = (db: FakeFirestore, campaignId: string, draft: PageDraft, liveVersion: number | null = null, liveDraft?: PageDraft) => {
  db.seed("site_pages", campaignId, { id: campaignId, tenantId: "ten_A", campaignId, draft, draftChecks: [], draftChanged: true, liveVersion, liveSince: null, updatedAt: "2026-12-17T00:00:00.000Z" });
  if (liveVersion && liveDraft) db.seed("site_page_versions", `${campaignId}_v${liveVersion}`, { id: `${campaignId}_v${liveVersion}`, tenantId: "ten_A", campaignId, number: liveVersion, draft: liveDraft, publishedAt: "2026-12-10T00:00:00.000Z" });
};

beforeEach(() => {
  vi.clearAllMocks();
  for (const n of ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED", "SITES_FULL_EDITOR_ENABLED"]) vi.stubEnv(n, "true");
  session.getAdminContext.mockResolvedValue(admin);
  store.stored = [];
  let n = 0;
  store.storeBrandAsset.mockImplementation(async (tenantId: string, category: string, bytes: Buffer, mimeType: string) => {
    store.stored.push({ tenantId, category, bytes });
    return { ok: true, filename: `new-${++n}.${mimeType.split("/")[1]}`, mimeType };
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("the gate", () => {
  it("answers 503 for every route while the full editor is off, reading and writing nothing", async () => {
    vi.stubEnv("SITES_FULL_EDITOR_ENABLED", "false");
    const { deps } = world();
    for (const res of [await handleListPagePictures(req("GET"), deps), await handleUploadPagePicture(upload(jpeg(10, 10)), deps), await handleDeletePagePicture(req("DELETE"), OURS, deps)]) {
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "page_pictures_disabled" });
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(store.storeBrandAsset).not.toHaveBeenCalled();
  });

  it("answers 401 signed out, and lets a member look but not change", async () => {
    const { deps } = world();
    session.getAdminContext.mockResolvedValue(null);
    expect((await handleListPagePictures(req("GET"), deps)).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await handleListPagePictures(req("GET"), deps)).status).toBe(200);
    expect((await handleUploadPagePicture(upload(jpeg(10, 10)), deps)).status).toBe(403);
    expect((await handleDeletePagePicture(req("DELETE"), OURS, deps)).status).toBe(403);
    expect(store.storeBrandAsset).not.toHaveBeenCalled();
    expect(store.removeBrandAssetBytes).not.toHaveBeenCalled();
  });

  it("refuses a request from another site", async () => {
    const res = await handleUploadPagePicture(new Request("https://yougrow.test/api/admin/sites/page-pictures", { method: "POST", headers: { host: "yougrow.test", origin: "https://elsewhere.example" } }), world().deps);
    expect(res.status).toBe(403);
    expect(store.storeBrandAsset).not.toHaveBeenCalled();
  });
});

describe("listing", () => {
  it("lists only the brand's own page pictures, with their public address and size", async () => {
    const res = await handleListPagePictures(req("GET"), world().deps);
    expect(await res.json()).toEqual({ pictures: [{ id: OURS, title: "A picture", src: "/api/brand-asset/page/ten_A/file-0.jpg", width: 1600, height: 900, byteSize: 1000, createdAt: "2026-12-17T00:00:00.000Z" }] });
  });

  it("lists past the cap, so any extras can still be seen and deleted", async () => {
    const { db, deps } = world();
    for (let i = 1; i <= PAGE_PICTURE_LIMITS.count + 2; i++) db.seed("brand_assets", `pic_${i}`, { id: `pic_${i}`, ...row("ten_A", "page", i) });
    const out = (await (await handleListPagePictures(req("GET"), deps)).json()) as { pictures: unknown[] };
    expect(out.pictures).toHaveLength(PAGE_PICTURE_LIMITS.count + 3);
    expect(PAGE_PICTURES_LISTED).toBeGreaterThan(PAGE_PICTURE_LIMITS.count);
  });

  it("fails when the pictures can't be read, never answering an empty list", async () => {
    const { db, deps } = world();
    vi.spyOn(db, "collection").mockImplementation(() => {
      throw new Error("unavailable");
    });
    const res = await handleListPagePictures(req("GET"), deps);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "list_failed" });
  });
});

describe("uploading", () => {
  it("keeps a JPEG without its details, with its size, as a page picture of this brand", async () => {
    const { db, deps } = world();
    const res = await handleUploadPagePicture(upload(jpeg(1600, 900), "Spring fern.jpg"), deps);
    expect(res.status).toBe(201);
    const { picture } = (await res.json()) as { picture: { id: string; src: string; width: number; height: number; title: string } };
    expect(picture).toMatchObject({ src: "/api/brand-asset/page/ten_A/new-1.jpeg", width: 1600, height: 900, title: "Spring fern" });
    expect(store.stored).toHaveLength(1);
    expect(store.stored[0]).toMatchObject({ tenantId: "ten_A", category: "page" });
    expect(store.stored[0]!.bytes.includes(Buffer.from(GPS))).toBe(false);
    expect(db.raw("brand_assets", picture.id)).toMatchObject({ tenantId: "ten_A", category: "page", width: 1600, height: 900, byteSize: store.stored[0]!.bytes.length });
  });

  it("refuses a file that isn't a picture, one it can't read, one too big and one too wide, storing nothing", async () => {
    const { deps } = world();
    const cases: Array<[Buffer, number, string]> = [
      [Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), 400, "Upload a PNG, JPG or WebP picture."],
      [Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 2]), 400, "We couldn't read this picture, or it moves. Save it as a still PNG, JPG or WebP."],
      [Buffer.concat([jpeg(10, 10), Buffer.alloc(PAGE_PICTURE_LIMITS.bytes)]), 413, "The picture is over 4 MB. Try a smaller one."],
      [jpeg(PAGE_PICTURE_LIMITS.width + 1, 10), 400, "A picture can be at most 4096 pixels wide and 4096 tall."],
    ];
    for (const [bytes, status, message] of cases) {
      const res = await handleUploadPagePicture(upload(bytes), deps);
      expect(res.status, message).toBe(status);
      expect(((await res.json()) as { message: string }).message).toBe(message);
    }
    expect(store.storeBrandAsset).not.toHaveBeenCalled();
  });

  it("keeps at most 20, counting only page pictures", async () => {
    const { db, deps } = world();
    for (let i = 1; i < PAGE_PICTURE_LIMITS.count; i++) db.seed("brand_assets", `pic_${i}`, { id: `pic_${i}`, ...row("ten_A", "page", i) });
    const res = await handleUploadPagePicture(upload(jpeg(10, 10)), deps);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "limit_reached", message: "You can keep up to 20 page pictures. Delete one to add another." });
    expect(store.storeBrandAsset).not.toHaveBeenCalled();
  });

  it("adds nothing when it can't count the pictures, so the cap always holds", async () => {
    const { db, deps } = world();
    const find = vi.spyOn(db, "collection");
    find.mockImplementation(() => {
      throw new Error("unavailable");
    });
    const res = await handleUploadPagePicture(upload(jpeg(10, 10)), deps);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "count_failed", message: "Couldn't save the picture. Try again." });
    expect(store.storeBrandAsset).not.toHaveBeenCalled();
  });
});

describe("deleting", () => {
  it("deletes a picture no page uses, bytes then row", async () => {
    const { db, deps } = world();
    page(db, "sensor", draftWith(null));
    const res = await handleDeletePagePicture(req("DELETE"), OURS, deps);
    expect(res.status).toBe(200);
    expect(db.raw("brand_assets", OURS)).toBeUndefined();
    expect(store.removeBrandAssetBytes).toHaveBeenCalledWith("ten_A", "page", "file-0.jpg");
  });

  it("keeps the row when the bytes won't delete, so the picture is never public with nothing to delete it by", async () => {
    const { db, deps } = world();
    store.removeBrandAssetBytes.mockResolvedValueOnce(false);
    const res = await handleDeletePagePicture(req("DELETE"), OURS, deps);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "delete_failed", message: "Couldn't delete the picture. Try again." });
    expect(db.raw("brand_assets", OURS)).toBeDefined();
  });

  it("names the idea whose page holds the picture", async () => {
    const { db, deps } = world();
    db.seed("campaigns", "sensor", { tenantId: "ten_A", waitlistName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {}, createdAt: "2026-12-01T00:00:00Z" });
    page(db, "sensor", draftWith(OURS));
    const res = await handleDeletePagePicture(req("DELETE"), OURS, deps);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "picture_in_use", message: "This picture is on the page for Fernhill Sensor. Take it off there first." });
    expect(store.removeBrandAssetBytes).not.toHaveBeenCalled();
  });

  it("refuses while a page's draft or its live version uses it", async () => {
    for (const setup of [(db: FakeFirestore) => page(db, "sensor", draftWith(OURS)), (db: FakeFirestore) => page(db, "sensor", draftWith(null), 2, draftWith(OURS))]) {
      const { db, deps } = world();
      setup(db);
      const res = await handleDeletePagePicture(req("DELETE"), OURS, deps);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "picture_in_use", message: "This picture is on a page. Take it off the page first." });
      expect(db.raw("brand_assets", OURS)).toBeDefined();
      expect(store.removeBrandAssetBytes).not.toHaveBeenCalled();
    }
  });

  it("fails, deleting nothing, when it can't read the picture, never answering not found", async () => {
    const { db, deps } = world();
    vi.spyOn(db, "collection").mockImplementation(() => {
      throw new Error("unavailable");
    });
    const res = await handleDeletePagePicture(req("DELETE"), OURS, deps);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "delete_failed", message: "Couldn't delete the picture. Try again." });
    expect(store.removeBrandAssetBytes).not.toHaveBeenCalled();
  });

  it("fails, deleting nothing, when it can't check whether a page uses the picture", async () => {
    const { db, deps } = world();
    const real = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation(((name: string) => {
      if (name === "site_pages") throw new Error("unavailable");
      return real(name);
    }) as typeof db.collection);
    const res = await handleDeletePagePicture(req("DELETE"), OURS, deps);
    expect(res.status).toBe(502);
    expect(store.removeBrandAssetBytes).not.toHaveBeenCalled();
    expect(db.raw("brand_assets", OURS)).toBeDefined();
  });

  it("answers 404 for another brand's picture and for a library icon, deleting nothing", async () => {
    const { db, deps } = world();
    for (const id of [THEIRS, ICON, "nothing"]) expect((await handleDeletePagePicture(req("DELETE"), id, deps)).status, id).toBe(404);
    expect(db.raw("brand_assets", THEIRS)).toBeDefined();
    expect(db.raw("brand_assets", ICON)).toBeDefined();
    expect(store.removeBrandAssetBytes).not.toHaveBeenCalled();
  });
});
