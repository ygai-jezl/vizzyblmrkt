import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { __resetConnectionCaches } from "./connectionAuth";
import { createProductConnection, getConnectionDetail, patchConnection } from "./adminApi";

/** Built with Base44 in Connect a product (Work task 34, BASE44_CONNECT_ENABLED). */

const ctxA: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", email: "admin@example.com", userId: "usr_1" };
const ctxB: TenantContext = { tenantId: "ten_B", region: "eu", source: "idtoken", role: "admin", email: "other@example.com", userId: "usr_2" };
const origin = "https://yougrow.test";

type Made = { connection: { id: string; builtWith?: unknown } };

async function make(db: FakeFirestore, input: Record<string, unknown>, ctx = ctxA) {
  const r = await createProductConnection(ctx, { name: "Fernhill app", kind: "custom", ...input }, { origin, db });
  expect(r.status).toBe(201);
  return (r.body as Made).connection;
}

beforeAll(() => {
  process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
});
beforeEach(() => {
  __resetConnectionCaches();
  vi.stubEnv("API_V2_ENABLED", "true");
  vi.stubEnv("BASE44_CONNECT_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Built with Base44 when connecting a product", () => {
  it("keeps the person's choice, with no app id until Base44 names one", async () => {
    const db = new FakeFirestore();
    const c = await make(db, { builtWith: "base44" });
    expect(c.builtWith).toMatchObject({ platform: "base44", appId: null, by: "chosen" });
    const stored = await forTenant(ctxA, db).productConnections.getById(c.id);
    expect(stored?.builtWith).toMatchObject({ platform: "base44", appId: null, by: "chosen" });
  });

  it("leaves it out with no choice, exactly as before", async () => {
    const db = new FakeFirestore();
    const c = await make(db, {});
    expect(c.builtWith).toBeUndefined();
  });

  it("ignores the choice while the switch is off", async () => {
    vi.stubEnv("BASE44_CONNECT_ENABLED", "false");
    const db = new FakeFirestore();
    const c = await make(db, { builtWith: "base44" });
    expect(c.builtWith).toBeUndefined();
  });

  it("ignores the choice while API v2 is off, since a Base44 app sends through it", async () => {
    vi.stubEnv("API_V2_ENABLED", "false");
    const db = new FakeFirestore();
    const c = await make(db, { builtWith: "base44" });
    expect(c.builtWith).toBeUndefined();
  });

  it("never marks a sandbox", async () => {
    const db = new FakeFirestore();
    const r = await createProductConnection(ctxA, { name: "Sandbox", kind: "sandbox", builtWith: "base44" }, { origin, db });
    expect((r.body as Made).connection.builtWith).toBeUndefined();
  });

  it("refuses a builder it doesn't know", async () => {
    const db = new FakeFirestore();
    const r = await createProductConnection(ctxA, { name: "App", kind: "custom", builtWith: "lovable" }, { origin, db });
    expect(r.status).toBe(400);
  });

  it("tells the screen whether Base44 is on", async () => {
    const db = new FakeFirestore();
    const c = await make(db, {});
    const on = await getConnectionDetail(ctxA, c.id, db);
    expect((on.body as { features: { base44: boolean } }).features.base44).toBe(true);
    vi.stubEnv("BASE44_CONNECT_ENABLED", "false");
    const off = await getConnectionDetail(ctxA, c.id, db);
    expect((off.body as { features: { base44: boolean } }).features.base44).toBe(false);
  });
});

describe("changing Built with Base44 later", () => {
  it("sets it, keeps it when chosen again, and clears it with null", async () => {
    const db = new FakeFirestore();
    const c = await make(db, {});
    expect((await patchConnection(ctxA, c.id, { builtWith: "base44" }, db)).status).toBe(200);
    const repo = forTenant(ctxA, db).productConnections;
    // As if Base44 had named the app since: choosing Base44 again must keep the id.
    await repo.update(c.id, { builtWith: { platform: "base44", appId: "6a0dbc029e40a42add13e1c8", by: "base44", at: "2026-12-15T12:00:00.000Z" } });
    expect((await patchConnection(ctxA, c.id, { builtWith: "base44" }, db)).status).toBe(200);
    expect((await repo.getById(c.id))?.builtWith?.appId).toBe("6a0dbc029e40a42add13e1c8");
    expect((await patchConnection(ctxA, c.id, { builtWith: null }, db)).status).toBe(200);
    expect((await repo.getById(c.id))?.builtWith ?? null).toBeNull();
  });

  it("refuses the change while the switch is off, and on a sandbox", async () => {
    const db = new FakeFirestore();
    const c = await make(db, {});
    const sandbox = (await createProductConnection(ctxA, { name: "Sandbox", kind: "sandbox" }, { origin, db })).body as Made;
    expect((await patchConnection(ctxA, sandbox.connection.id, { builtWith: "base44" }, db)).status).toBe(400);
    vi.stubEnv("BASE44_CONNECT_ENABLED", "false");
    const r = await patchConnection(ctxA, c.id, { builtWith: "base44" }, db);
    expect(r.status).toBe(400);
    expect((r.body as { error: string }).error).toBe("built_with_unavailable");
  });

  it("never reaches another brand's product", async () => {
    const db = new FakeFirestore();
    const c = await make(db, {}, ctxB);
    expect((await patchConnection(ctxA, c.id, { builtWith: "base44" }, db)).status).toBe(404);
    expect((await forTenant(ctxB, db).productConnections.getById(c.id))?.builtWith).toBeUndefined();
  });
});
