import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

/** Made-up brands and programmes for the newsletter's tests (Work task 57). */

export function seedBrand(db: FakeFirestore, id: string, over: Record<string, unknown> = {}) {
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

export function seedProgramme(db: FakeFirestore, tenantId: string, id: string, over: Record<string, unknown> = {}) {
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

/** A clipping in a programme's Scrapbook, with words unless told otherwise. */
export function seedClipping(db: FakeFirestore, tenantId: string, workspaceId: string, id: string, over: Record<string, unknown> = {}) {
  db.seed(`workspaces/${workspaceId}/idea_items`, id, {
    id,
    tenantId,
    workspaceId,
    title: `Clipping ${id}`,
    note: null,
    url: null,
    text: "Three bakers told us they sell out by ten.",
    screenshotPath: null,
    status: "captured",
    templateId: null,
    createdAt: "2026-12-22T09:00:00.000Z",
    updatedAt: "2026-12-22T09:00:00.000Z",
    ...over,
  });
}

/** The brand's newsletter: the programme, marked, and the brand pointing at it. */
export function seedNewsletter(db: FakeFirestore, tenantId: string, id: string, settings: Record<string, unknown> = {}, over: Record<string, unknown> = {}) {
  seedProgramme(db, tenantId, id, { name: "Acme weekly", kind: "newsletter", newsletter: settings, ...over });
  seedBrand(db, tenantId, { newsletterId: id });
}
