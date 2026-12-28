import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { createProductConnection, getConnectionDetail, patchConnection } from "./adminApi";
import { buildIntegrationGuide } from "./integrationGuide";
import { n8nChangeNodes, n8nEveryoneNodes, n8nPasteText, n8nRemoveNodes, n8nSignUpNodes } from "./n8nNodes";

/** Built with n8n (Work task 85, N8N_CONNECT_ENABLED): what an admin's product and its guide hold. */

const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", role: "admin", email: "admin@example.com", userId: "usr_1" };
const origin = "https://yougrow.test";

type Made = { connection: { id: string; keyId: string; builtWith?: { platform: string } }; secret: string };
async function make(db: FakeFirestore, input: Record<string, unknown> = {}) {
  const r = await createProductConnection(ctx, { name: "Fernhill reminders", kind: "custom", ...input }, { origin, db });
  expect(r.status).toBe(201);
  return r.body as Made;
}
async function guideOf(db: FakeFirestore, id: string) {
  const connection = (await forTenant(ctx, db).productConnections.getById(id))!;
  return buildIntegrationGuide({ connection, origin, productName: connection.name, docs: true });
}

beforeAll(() => {
  process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
});
beforeEach(() => {
  for (const name of ["API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "LOVABLE_CONNECT_ENABLED", "N8N_CONNECT_ENABLED"]) vi.stubEnv(name, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a product built with n8n", () => {
  it("keeps the person's choice, and its guide holds the nodes to paste, with no key and no secret in them", async () => {
    const db = new FakeFirestore();
    const { connection, secret } = await make(db, { builtWith: "n8n" });
    expect(connection.builtWith).toMatchObject({ platform: "n8n", appId: null, by: "chosen" });
    const guide = await guideOf(db, connection.id);
    expect(guide.builderPrompt).toEqual({
      builder: "n8n",
      prompt: n8nPasteText(n8nSignUpNodes(origin)),
      more: { everyone: n8nPasteText(n8nEveryoneNodes(origin)), changes: n8nPasteText(n8nChangeNodes(origin)), remove: n8nPasteText(n8nRemoveNodes(origin)) },
    });
    for (const never of [secret, connection.keyId]) expect(JSON.stringify(guide.builderPrompt)).not.toContain(never);
    // A page or an AI that knows only Base44's prompt is given none of it.
    expect(guide.base44Prompt).toBeNull();
  });

  it("can be chosen later, or cleared, and nothing else of the product changes", async () => {
    const db = new FakeFirestore();
    const { connection } = await make(db);
    const stored = async () => (await forTenant(ctx, db).productConnections.getById(connection.id))!;
    const before = await stored();
    expect((await patchConnection(ctx, connection.id, { builtWith: "n8n" }, db)).status).toBe(200);
    expect((await guideOf(db, connection.id)).builderPrompt?.builder).toBe("n8n");
    for (const kept of ["keyId", "secretEnc", "status", "catalog"] as const) expect((await stored())[kept], kept).toEqual(before[kept]);
    expect((await patchConnection(ctx, connection.id, { builtWith: null }, db)).status).toBe(200);
    expect((await guideOf(db, connection.id)).builderPrompt).toBeNull();
  });

  it("isn't offered, taken or guided while its own switch is off, whatever the others say", async () => {
    const db = new FakeFirestore();
    const { connection } = await make(db, { builtWith: "n8n" });
    vi.stubEnv("N8N_CONNECT_ENABLED", "false");
    expect((await guideOf(db, connection.id)).builderPrompt).toBeNull();
    expect(((await getConnectionDetail(ctx, connection.id, db)).body as { features: Record<string, unknown> }).features).toMatchObject({ base44: true, lovable: true, n8n: false });
    expect((await make(db, { builtWith: "n8n", name: "Another" })).connection.builtWith).toBeUndefined();
    const other = await make(db, { name: "Third" });
    expect((await patchConnection(ctx, other.connection.id, { builtWith: "n8n" }, db)).status).toBe(400);
  });
});
