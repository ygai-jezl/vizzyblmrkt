import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { seedBrand } from "@/lib/tenant/testing/brand";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { createProductConnection, getConnectionDetail, patchConnection } from "./adminApi";
import { __resetConnectionCaches } from "./connectionAuth";
import { buildIntegrationGuide } from "./integrationGuide";
import { rotateConnectionSecret } from "./keys";
import { LOVABLE_SECRET } from "./lovableNames";
import { handlePatchUser } from "./v2/http";
import { __resetWrongSecretNotes } from "./wrongSecret";

/** Built with Lovable (Work task 85, LOVABLE_CONNECT_ENABLED), and Built with changed later (Work task 44). */

const ctxA: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", email: "admin@example.com", userId: "usr_1" };
const ctxB: TenantContext = { tenantId: "ten_B", region: "eu", source: "idtoken", role: "admin", email: "other@example.com", userId: "usr_2" };
const origin = "https://yougrow.test";

type Made = { connection: { id: string; keyId: string; builtWith?: { platform: string } }; secret: string };

async function make(db: FakeFirestore, input: Record<string, unknown> = {}, ctx = ctxA) {
  const r = await createProductConnection(ctx, { name: "Fernhill app", kind: "custom", ...input }, { origin, db });
  expect(r.status).toBe(201);
  return r.body as Made;
}
const stored = async (db: FakeFirestore, id: string, ctx = ctxA) => (await forTenant(ctx, db).productConnections.getById(id))!;
const guideOf = async (db: FakeFirestore, id: string) => {
  const connection = await stored(db, id);
  return buildIntegrationGuide({ connection, origin, productName: connection.name, docs: true });
};

beforeAll(() => {
  process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
});
beforeEach(() => {
  __resetConnectionCaches();
  __resetRateLimitState();
  __resetWrongSecretNotes();
  for (const name of ["API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "LOVABLE_CONNECT_ENABLED"]) vi.stubEnv(name, "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Built with Lovable when connecting a product", () => {
  it("keeps the person's choice, and hands back Lovable's own prompt with no secret in it", async () => {
    const db = new FakeFirestore();
    const { connection, secret } = await make(db, { builtWith: "lovable" });
    expect(connection.builtWith).toMatchObject({ platform: "lovable", appId: null, by: "chosen" });
    const guide = await guideOf(db, connection.id);
    expect(guide.builderPrompt?.builder).toBe("lovable");
    expect(guide.base44Prompt).toBeNull();
    for (const part of [connection.keyId, LOVABLE_SECRET, origin]) expect(guide.builderPrompt?.prompt).toContain(part);
    expect(guide.builderPrompt?.prompt).not.toContain(secret);
  });

  it("ignores the choice while Lovable's switch is off, whatever Base44's says", async () => {
    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "false");
    expect((await make(new FakeFirestore(), { builtWith: "lovable" })).connection.builtWith).toBeUndefined();
  });

  it("tells the screens which builders are on", async () => {
    const db = new FakeFirestore();
    const { connection } = await make(db);
    const features = async () => ((await getConnectionDetail(ctxA, connection.id, db)).body as { features: Record<string, unknown> }).features;
    expect(await features()).toMatchObject({ base44: true, lovable: true });
    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "false");
    expect(await features()).toMatchObject({ base44: true, lovable: false });
  });
});

describe("saying what a connected product is built with, later", () => {
  it("changes its guide and nothing else: its key and secret stay the same", async () => {
    const db = new FakeFirestore();
    const { connection } = await make(db);
    const before = await stored(db, connection.id);
    expect((await guideOf(db, connection.id)).builderPrompt).toBeNull();

    expect((await patchConnection(ctxA, connection.id, { builtWith: "lovable" }, db)).status).toBe(200);
    expect((await guideOf(db, connection.id)).builderPrompt?.builder).toBe("lovable");
    const after = await stored(db, connection.id);
    expect(after.builtWith).toMatchObject({ platform: "lovable", by: "chosen" });
    for (const kept of ["keyId", "secretEnc", "secretPrefix", "status", "catalog"] as const) expect(after[kept], kept).toEqual(before[kept]);

    // From one builder to the other, then to neither.
    expect((await patchConnection(ctxA, connection.id, { builtWith: "base44" }, db)).status).toBe(200);
    expect((await guideOf(db, connection.id)).builderPrompt?.builder).toBe("base44");
    expect((await patchConnection(ctxA, connection.id, { builtWith: null }, db)).status).toBe(200);
    expect((await stored(db, connection.id)).builtWith ?? null).toBeNull();
    expect((await guideOf(db, connection.id)).builderPrompt).toBeNull();
  });

  it("drops the app id Base44 gave when the product turns out to be Lovable's", async () => {
    const db = new FakeFirestore();
    const { connection } = await make(db, { builtWith: "base44" });
    await forTenant(ctxA, db).productConnections.update(connection.id, { builtWith: { platform: "base44", appId: "6a0dbc029e40a42add13e1c8", by: "base44", at: "2026-12-15T12:00:00.000Z" } });
    await patchConnection(ctxA, connection.id, { builtWith: "lovable" }, db);
    expect((await stored(db, connection.id)).builtWith).toMatchObject({ platform: "lovable", appId: null, by: "chosen" });
  });

  it("is refused for a builder that is off, one it doesn't know, a sandbox and another brand's product", async () => {
    const db = new FakeFirestore();
    const { connection } = await make(db);
    const sandbox = await make(db, { kind: "sandbox" });
    const theirs = await make(db, {}, ctxB);
    expect((await patchConnection(ctxA, connection.id, { builtWith: "bolt" }, db)).status).toBe(400);
    for (const choice of ["lovable", null]) expect((await patchConnection(ctxA, sandbox.connection.id, { builtWith: choice }, db)).status, String(choice)).toBe(400);
    expect((await patchConnection(ctxA, theirs.connection.id, { builtWith: "lovable" }, db)).status).toBe(404);
    expect((await stored(db, theirs.connection.id, ctxB)).builtWith).toBeUndefined();
    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "false");
    const r = await patchConnection(ctxA, connection.id, { builtWith: "lovable" }, db);
    expect([r.status, (r.body as { error: string }).error]).toEqual([400, "built_with_unavailable"]);
  });

  it("leaves a product as an ordinary one once Lovable's switch goes off, and it can still be cleared", async () => {
    const db = new FakeFirestore();
    const { connection } = await make(db, { builtWith: "lovable" });
    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "false");
    expect((await guideOf(db, connection.id)).builderPrompt).toBeNull();
    expect((await patchConnection(ctxA, connection.id, { name: "Fernhill" }, db)).status).toBe(200);
    expect((await stored(db, connection.id)).builtWith).toMatchObject({ platform: "lovable" });
    expect((await patchConnection(ctxA, connection.id, { builtWith: null }, db)).status).toBe(200);
  });
});

describe("a wrong secret from a Lovable app", () => {
  const call = (db: FakeFirestore, keyId: string, secret: string) =>
    handlePatchUser(
      new Request(`${origin}/api/v2/users/u_1`, {
        method: "PATCH",
        headers: { authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}`, "content-type": "application/json" },
        body: JSON.stringify({ email: "sam@example.com", signedUpAt: "2026-12-27T10:00:00Z" }),
      }),
      "u_1",
      { db },
    );

  it("is noted for its steps to say so, and only while Lovable's switch is on", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = new FakeFirestore();
    seedBrand(db, "ten_A", { region: "eu" });
    const { connection, secret } = await make(db, { builtWith: "lovable" });
    expect((await call(db, connection.keyId, "ygs_not_this_one")).status).toBe(401);
    expect((await stored(db, connection.id)).health.lastWrongSecretAt).toBeTruthy();
    expect((await call(db, connection.keyId, secret)).status).toBe(200);
    expect((await stored(db, connection.id)).health.lastEventAt).toBeTruthy();

    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "false");
    const off = await make(db, { builtWith: "base44", name: "Other" });
    await forTenant(ctxA, db).productConnections.update(off.connection.id, { builtWith: { platform: "lovable", appId: null, by: "chosen", at: "2026-12-28T09:00:00.000Z" } });
    __resetConnectionCaches();
    expect((await call(db, off.connection.keyId, "ygs_not_this_one")).status).toBe(401);
    expect((await stored(db, off.connection.id)).health.lastWrongSecretAt ?? null).toBeNull();
  });

  it("goes when a new secret is made, and the new one works", async () => {
    const db = new FakeFirestore();
    seedBrand(db, "ten_A", { region: "eu" });
    const { connection } = await make(db, { builtWith: "lovable" });
    await call(db, connection.keyId, "ygs_not_this_one");
    const { secret } = (await rotateConnectionSecret(ctxA, connection.id, db))!;
    expect((await stored(db, connection.id)).health.lastWrongSecretAt ?? null).toBeNull();
    __resetConnectionCaches();
    expect((await call(db, connection.keyId, secret)).status).toBe(200);
  });
});
