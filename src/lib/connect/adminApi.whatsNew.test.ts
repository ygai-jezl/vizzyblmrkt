import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { whatsNewOf } from "@/lib/types/whatsNew";
import { __resetConnectionCaches } from "./connectionAuth";
import { createProductConnection, getConnectionDetail, listConnections, patchConnection } from "./adminApi";

const ctxA: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", email: "admin@example.com", userId: "usr_1" };
const origin = "https://yougrow.test";

beforeAll(() => {
  process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
});
beforeEach(() => {
  __resetConnectionCaches();
  vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

function seedBrand(db: FakeFirestore, github: Record<string, unknown> | null) {
  db.seed("tenants", "ten_A", {
    tenantName: "Acme",
    rootDomain: "acme.test",
    status: "active",
    region: "eu",
    allowedOrigins: [],
    billingTier: "pro",
    ownerId: "usr_1",
    createdAt: "2026-09-01T00:00:00Z",
    updatedAt: "2026-09-01T00:00:00Z",
    ...(github ? { gitConnections: { github } } : {}),
  });
}

const app = {
  provider: "github",
  kind: "app",
  installationId: 42,
  connectedAt: "2026-12-01T00:00:00Z",
  seenRepos: { repos: [{ id: 7, fullPath: "acme/app" }, { id: 8, fullPath: "acme/site" }], takenAt: "2026-12-01T00:00:00Z" },
};

async function product(db: FakeFirestore, kind: "custom" | "sandbox" = "custom") {
  const r = await createProductConnection(ctxA, { name: "Acme app", kind }, { origin, db });
  expect(r.status).toBe(201);
  return (r.body as { connection: { id: string } }).connection.id;
}

describe("the brand's one newsletter on a product (Work task 57)", () => {
  it("names the newsletter that holds the heading while its switch is on, and nothing while it is off", async () => {
    const db = new FakeFirestore();
    seedBrand(db, app);
    const id = await product(db);
    expect(((await getConnectionDetail(ctxA, id, db)).body as { features: Record<string, unknown> }).features.newsletter).toBeUndefined();
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    db.seed("tenants", "ten_A", { ...db.raw("tenants", "ten_A")!, newsletterId: "ws_nl" });
    db.seed("workspaces", "ws_nl", {
      tenantId: "ten_A",
      name: "Acme weekly",
      description: null,
      topics: [],
      defaultTags: [],
      templateGroups: [],
      kind: "newsletter",
      newsletter: { whatsNew: { productIds: [id], heading: "Shipped" } },
      createdAt: "2026-10-01T00:00:00Z",
      updatedAt: "2026-10-01T00:00:00Z",
      archivedAt: null,
    });
    expect((await getConnectionDetail(ctxA, id, db)).body).toMatchObject({
      features: { whatsNew: true, newsletter: { newsletter: { id: "ws_nl", name: "Acme weekly", ticked: true, heading: "Shipped" } } },
    });
  });

  it("keeps the product's own heading when a save leaves it out", async () => {
    const db = new FakeFirestore();
    seedBrand(db, app);
    const id = await product(db);
    expect((await patchConnection(ctxA, id, { whatsNew: { enabled: true, repos: ["acme/app"], heading: "Old heading" } }, db)).status).toBe(200);
    const second = await patchConnection(ctxA, id, { whatsNew: { repos: ["acme/app"], branch: "main", skipLabels: [] } }, db);
    expect(second.status).toBe(200);
    expect(whatsNewOf((second.body as { connection: { whatsNew?: unknown } }).connection)?.heading).toBe("Old heading");
  });
});

describe("a brand without whats_new", () => {
  it("sees no What's new on its products and can't save the setting, until it is granted", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "whats_new");
    const db = new FakeFirestore();
    seedBrand(db, app);
    const id = await product(db);
    const save = () => patchConnection(ctxA, id, { whatsNew: { enabled: true, repos: ["acme/app"] } }, db);
    expect((await listConnections(ctxA, db)).body).toMatchObject({ features: { whatsNew: false } });
    expect((await getConnectionDetail(ctxA, id, db)).body).toMatchObject({ features: { whatsNew: false } });
    expect(await save()).toMatchObject({ status: 400, body: { error: "whats_new_unavailable" } });

    db.seed("tenants", "ten_A", { ...db.raw("tenants", "ten_A")!, grantedFeatures: ["whats_new"] });
    expect((await listConnections(ctxA, db)).body).toMatchObject({ features: { whatsNew: true } });
    expect((await getConnectionDetail(ctxA, id, db)).body).toMatchObject({ features: { whatsNew: true } });
    expect((await save()).status).toBe(200);
  });
});

describe("a product's What's new setting", () => {
  it("is saved merged over what is kept, with each repository's id from the brand's App install", async () => {
    const db = new FakeFirestore();
    seedBrand(db, app);
    const id = await product(db);

    const first = await patchConnection(ctxA, id, { whatsNew: { enabled: true, repos: ["Acme/App"], skipLabels: ["internal", "Internal"] } }, db);
    expect(first.status).toBe(200);
    const second = await patchConnection(ctxA, id, { whatsNew: { heading: "Product updates" } }, db);
    expect(second.status).toBe(200);

    const kept = whatsNewOf((second.body as { connection: { whatsNew?: unknown } }).connection);
    expect(kept).toMatchObject({
      enabled: true,
      repos: [{ id: 7, fullPath: "acme/app" }],
      branch: null,
      skipLabels: ["internal"],
      heading: "Product updates",
      updatedBy: "usr_1",
    });
  });

  it("refuses a repository that isn't on the brand's App install", async () => {
    const db = new FakeFirestore();
    seedBrand(db, app);
    const id = await product(db);
    const r = await patchConnection(ctxA, id, { whatsNew: { enabled: true, repos: ["someone/else"] } }, db);
    expect(r).toEqual({ status: 400, body: { error: "repo_not_on_install", detail: "someone/else" } });
  });

  it("asks for the GitHub App when the brand has only the old GitHub connection, or none", async () => {
    for (const github of [{ provider: "github", kind: "oauth", connectedAt: "2026-09-01T00:00:00Z" }, null]) {
      const db = new FakeFirestore();
      seedBrand(db, github);
      const id = await product(db);
      const r = await patchConnection(ctxA, id, { whatsNew: { repos: ["acme/app"] } }, db);
      expect(r).toEqual({ status: 400, body: { error: "github_app_needed" } });
    }
  });

  it("may be turned on before a repository is picked", async () => {
    const db = new FakeFirestore();
    seedBrand(db, null);
    const id = await product(db);
    const r = await patchConnection(ctxA, id, { whatsNew: { enabled: true } }, db);
    expect(r.status).toBe(200);
    expect(whatsNewOf((r.body as { connection: { whatsNew?: unknown } }).connection)).toMatchObject({ enabled: true, repos: [] });
  });

  it("refuses a branch name that isn't plain", async () => {
    const db = new FakeFirestore();
    seedBrand(db, app);
    const id = await product(db);
    for (const branch of ["main branch", "../main", "a..b"]) {
      expect((await patchConnection(ctxA, id, { whatsNew: { branch } }, db)).body).toEqual({ error: "invalid_branch" });
    }
    expect((await patchConnection(ctxA, id, { whatsNew: { branch: "release/2027" } }, db)).status).toBe(200);
  });

  it("is refused with the switch off, and on a sandbox", async () => {
    const db = new FakeFirestore();
    seedBrand(db, app);
    const id = await product(db);
    const sandbox = await product(db, "sandbox");
    expect((await patchConnection(ctxA, sandbox, { whatsNew: { enabled: true } }, db)).body).toEqual({ error: "whats_new_unavailable" });
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    expect((await patchConnection(ctxA, id, { whatsNew: { enabled: true } }, db)).body).toEqual({ error: "whats_new_unavailable" });
  });

  it("refuses fields it doesn't know", async () => {
    const db = new FakeFirestore();
    seedBrand(db, app);
    const id = await product(db);
    const r = await patchConnection(ctxA, id, { whatsNew: { enabled: true, sendEveryMonday: true } }, db);
    expect(r.status).toBe(400);
    expect((r.body as { error: string }).error).toBe("invalid_input");
  });

  it("tells the product page whether the switch is on", async () => {
    const db = new FakeFirestore();
    const id = await product(db);
    expect(((await getConnectionDetail(ctxA, id, db)).body as { features: { whatsNew: boolean } }).features.whatsNew).toBe(true);
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    expect(((await getConnectionDetail(ctxA, id, db)).body as { features: { whatsNew: boolean } }).features.whatsNew).toBe(false);
  });
});
