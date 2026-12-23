import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { forTenant } from "./repository";
import { getBrandNewsletter, makeBrandNewsletter, saveNewsletterSettings } from "./newsletter";
import type { TenantContext } from "./types";
import { workspaceKind } from "@/lib/types/workspace";

const ctxA: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const ctxB: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOW = "2026-12-22T10:00:00.000Z";

function brand(db: FakeFirestore, id: string, over: Record<string, unknown> = {}) {
  db.seed("tenants", id, {
    tenantName: `${id} Co`,
    rootDomain: `${id.toLowerCase()}.test`,
    status: "active",
    region: "us",
    allowedOrigins: [`https://${id.toLowerCase()}.test`],
    ownerId: "usr_owner",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    ...over,
  });
}

function programme(db: FakeFirestore, tenantId: string, id: string, over: Record<string, unknown> = {}) {
  db.seed("workspaces", id, {
    tenantId,
    name: `Programme ${id}`,
    description: null,
    topics: [],
    defaultTags: [],
    templateGroups: [],
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    archivedAt: null,
    ...over,
  });
}

function seeded(): FakeFirestore {
  const db = new FakeFirestore();
  brand(db, "ten_A");
  brand(db, "ten_B");
  programme(db, "ten_A", "blog-a");
  programme(db, "ten_B", "blog-b");
  return db;
}

describe("the brand's one newsletter", () => {
  it("is none until one is made, and old programmes read as programmes", async () => {
    const db = seeded();
    expect(await getBrandNewsletter(ctxA, db)).toBeNull();
    const old = await forTenant(ctxA, db).workspaces.getById("blog-a");
    expect(old?.kind).toBeUndefined();
    expect(old?.newsletter).toBeUndefined();
    expect(workspaceKind(old)).toBe("programme");
  });

  it("makes a new programme of the newsletter kind and points the brand at it", async () => {
    const db = seeded();
    const made = await makeBrandNewsletter(ctxA, { kind: "new", name: "Example weekly" }, { db, now: NOW });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.newsletter.name).toBe("Example weekly");
    expect(made.newsletter.kind).toBe("newsletter");
    expect(made.newsletter.id).toMatch(/^example-weekly-[0-9a-f]{6}$/);
    expect(db.raw("tenants", "ten_A")!.newsletterId).toBe(made.newsletter.id);
    expect(db.raw("workspaces", made.newsletter.id)).toMatchObject({ tenantId: "ten_A", kind: "newsletter", newsletter: {} });
    expect((await getBrandNewsletter(ctxA, db))?.id).toBe(made.newsletter.id);
  });

  it("refuses a second newsletter, new or picked, and hands back the one there is", async () => {
    const db = seeded();
    const first = await makeBrandNewsletter(ctxA, { kind: "new", name: "Example weekly" }, { db, now: NOW });
    if (!first.ok) throw new Error("first should be made");
    const again = await makeBrandNewsletter(ctxA, { kind: "new", name: "Another" }, { db, now: NOW });
    expect(again).toMatchObject({ ok: false, error: "newsletter_exists", newsletter: { id: first.newsletter.id } });
    const pick = await makeBrandNewsletter(ctxA, { kind: "pick", workspaceId: "blog-a" }, { db, now: NOW });
    expect(pick).toMatchObject({ ok: false, error: "newsletter_exists" });
    expect(db.raw("workspaces", "blog-a")!.kind).toBeUndefined();
    expect(db.dump("workspaces").filter((w) => w.tenantId === "ten_A" && w.kind === "newsletter")).toHaveLength(1);
  });

  it("makes only one when two clicks land at once", async () => {
    const db = seeded();
    const results = await Promise.all([
      makeBrandNewsletter(ctxA, { kind: "new", name: "One" }, { db, now: NOW }),
      makeBrandNewsletter(ctxA, { kind: "new", name: "Two" }, { db, now: NOW }),
      makeBrandNewsletter(ctxA, { kind: "pick", workspaceId: "blog-a" }, { db, now: NOW }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const pointer = db.raw("tenants", "ten_A")!.newsletterId as string;
    expect(db.raw("workspaces", pointer)!.kind).toBe("newsletter");
    expect(db.dump("workspaces").filter((w) => w.tenantId === "ten_A" && w.kind === "newsletter")).toHaveLength(1);
    // The losers made no stray programme: blog-a plus the one newsletter at most.
    expect(db.dump("workspaces").filter((w) => w.tenantId === "ten_A").length).toBeLessThanOrEqual(2);
  });

  it("turns an existing programme into the newsletter, keeping its name", async () => {
    const db = seeded();
    const made = await makeBrandNewsletter(ctxA, { kind: "pick", workspaceId: "blog-a" }, { db, now: NOW });
    expect(made).toMatchObject({ ok: true, newsletter: { id: "blog-a", name: "Programme blog-a", kind: "newsletter" } });
    expect(db.raw("tenants", "ten_A")!.newsletterId).toBe("blog-a");
    expect(db.raw("workspaces", "blog-a")!.kind).toBe("newsletter");
  });

  it("never picks another brand's programme, an archived one or one that isn't there", async () => {
    const db = seeded();
    programme(db, "ten_A", "old-a", { archivedAt: "2026-11-01T00:00:00.000Z" });
    for (const workspaceId of ["blog-b", "old-a", "missing"]) {
      expect(await makeBrandNewsletter(ctxA, { kind: "pick", workspaceId }, { db, now: NOW })).toEqual({ ok: false, error: "programme_not_found" });
    }
    expect(db.raw("tenants", "ten_A")!.newsletterId).toBeUndefined();
    expect(db.raw("workspaces", "blog-b")!.kind).toBeUndefined();
  });

  it("leaves another brand alone", async () => {
    const db = seeded();
    await makeBrandNewsletter(ctxA, { kind: "new", name: "Example weekly" }, { db, now: NOW });
    expect(db.raw("tenants", "ten_B")!.newsletterId).toBeUndefined();
    expect(await getBrandNewsletter(ctxB, db)).toBeNull();
    const madeB = await makeBrandNewsletter(ctxB, { kind: "pick", workspaceId: "blog-b" }, { db, now: NOW });
    expect(madeB.ok).toBe(true);
    expect(db.raw("tenants", "ten_A")!.newsletterId).not.toBe("blog-b");
  });

  it("can be made again once the newsletter was archived or deleted, and the old one is a programme again", async () => {
    const db = seeded();
    programme(db, "ten_A", "news-a", { kind: "newsletter", archivedAt: "2026-12-01T00:00:00.000Z" });
    brand(db, "ten_A", { newsletterId: "news-a" });
    expect(await getBrandNewsletter(ctxA, db)).toBeNull();
    const made = await makeBrandNewsletter(ctxA, { kind: "pick", workspaceId: "blog-a" }, { db, now: NOW });
    expect(made.ok).toBe(true);
    expect(db.raw("tenants", "ten_A")!.newsletterId).toBe("blog-a");
    expect(db.raw("workspaces", "news-a")!.kind).toBe("programme");

    brand(db, "ten_B", { newsletterId: "gone-b" });
    const madeB = await makeBrandNewsletter(ctxB, { kind: "new", name: "Other weekly" }, { db, now: NOW });
    expect(madeB.ok).toBe(true);
  });

  it("says so when ctx names no brand", async () => {
    const db = seeded();
    const ghost: TenantContext = { tenantId: "ten_ghost", region: "us", source: "system" };
    expect(await makeBrandNewsletter(ghost, { kind: "new", name: "X" }, { db, now: NOW })).toEqual({ ok: false, error: "brand_not_found" });
  });
});

describe("saving the newsletter's Settings", () => {
  it("saves the name and Settings on the newsletter, with who and when", async () => {
    const db = seeded();
    const made = await makeBrandNewsletter(ctxA, { kind: "new", name: "Example weekly" }, { db, now: NOW });
    if (!made.ok) throw new Error("made");
    const saved = await saveNewsletterSettings(
      ctxA,
      made.newsletter.id,
      { name: "Example notes", settings: { lists: ["cmp_1"], whatsNew: { productIds: ["pcn_1"], heading: "New this week" }, updatedBy: "someone_else" } },
      { userId: "usr_admin", now: NOW },
      db,
    );
    expect(saved.ok).toBe(true);
    expect(db.raw("workspaces", made.newsletter.id)).toMatchObject({
      name: "Example notes",
      newsletter: { lists: ["cmp_1"], whatsNew: { productIds: ["pcn_1"], heading: "New this week" }, updatedBy: "usr_admin", updatedAt: NOW },
    });
  });

  it("refuses a programme that isn't the brand's newsletter, and another brand's newsletter", async () => {
    const db = seeded();
    const madeB = await makeBrandNewsletter(ctxB, { kind: "new", name: "Other weekly" }, { db, now: NOW });
    if (!madeB.ok) throw new Error("made");
    expect(await saveNewsletterSettings(ctxA, "blog-a", { settings: { lists: [] } }, { userId: "usr_admin" }, db)).toEqual({ ok: false, error: "not_newsletter" });
    expect(await saveNewsletterSettings(ctxA, madeB.newsletter.id, { settings: { lists: ["cmp_x"] } }, { userId: "usr_admin" }, db)).toEqual({ ok: false, error: "not_newsletter" });
    expect(db.raw("workspaces", madeB.newsletter.id)!.newsletter).toEqual({});
    expect(db.raw("workspaces", "blog-a")!.newsletter).toBeUndefined();
  });
});
