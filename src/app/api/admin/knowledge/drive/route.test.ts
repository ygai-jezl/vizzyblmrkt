import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { driveFile, driveTransport, seedDriveConnection, stubDriveEnv } from "@/lib/connectors/testing/drive";

// Knowledge › Add › Google Drive (KNOWLEDGE_GOOGLE_DRIVE_ENABLED): the origin check, the switch, then
// sign-in, the role and input. Only the connection's signer adds a file; any admin refreshes one.
// Google is never called (a stub transport answers Drive), nothing embeds for real, and the chunks'
// store is a stub. Every brand, person and file is made up.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown, transport: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/connectors/safeFetch", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/connectors/safeFetch")>();
  return { ...real, connectorFetch: (call: Parameters<typeof real.connectorFetch>[0], deps: Parameters<typeof real.connectorFetch>[1] = {}) => real.connectorFetch(call, { ...deps, transport: store.transport as never, limit: async () => false, log: () => {} }) };
});
const embeddings = vi.hoisted(() => ({
  embedDocuments: vi.fn(async (items: unknown[]) => items.map(() => Array.from({ length: 768 }, () => 0.01))),
  isEmbeddingsConfigured: vi.fn(() => true),
}));
vi.mock("@/lib/agents/embeddings", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/agents/embeddings")>()), ...embeddings }));
const chunks = vi.hoisted(() => ({ writeKnowledgeChunks: vi.fn(async (_c: unknown, _k: unknown, _o: unknown, opts: { chunks: unknown[] }) => ({ ok: true, written: opts.chunks.length })) }));
vi.mock("@/lib/tenant/knowledge", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/knowledge")>()), ...chunks }));

const { POST } = await import("./route");
const { changeDataConnection, forTenant } = await import("@/lib/tenant");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "founder@example.test" };
const otherAdmin = { ...admin, userId: "usr_sam", email: "sam@example.test" };
const member = { ...admin, userId: "usr_member", role: "member", email: "teammate@example.test" };
const fernhill = { tenantId: "ten_fernhill", region: "us", source: "idtoken", userId: "usr_fern", role: "admin", email: "fern@example.test" };
const CONN = "dcn_aaaaaaaaaaaaaaaaaaaa";
const FILE = "1AbCdEfGhIjKlMnOpQrStUv";
const NOW = new Date();
const addBody = { op: "add", ownerKind: "workspace", ownerId: "ws1", connectionId: CONN, fileId: FILE, tags: ["Pricing"] };
const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(new Request("http://localhost/api/admin/knowledge/drive", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
const tickets = () => (store.db as FakeFirestore).dump("ingestion_tickets") as Array<Record<string, unknown>>;

let db: FakeFirestore;
beforeEach(async () => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  store.transport = driveTransport({ [FILE]: driveFile(FILE, { name: "Pricing notes", mimeType: "application/vnd.google-apps.document" }) }, { [FILE]: "# Plans\n\nPro costs 9 dollars a month." });
  stubDriveEnv();
  vi.stubEnv("KNOWLEDGE_GOOGLE_DRIVE_ENABLED", "true");
  vi.stubEnv("USAGE_METER_ENABLED", "");
  db.seed("workspaces", "ws1", { id: "ws1", tenantId: "ten_acme", name: "Newsletter" });
  db.seed("workspaces", "ws_fern", { id: "ws_fern", tenantId: "ten_fernhill", name: "Journal" });
  await seedDriveConnection(admin as never, db, { id: CONN, now: NOW, tokenValidMs: 24 * 3_600_000 });
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/admin/knowledge/drive", () => {
  it("answers that it is off with the switch or Google Drive off, before anything else", async () => {
    for (const [name, value] of [
      ["KNOWLEDGE_GOOGLE_DRIVE_ENABLED", "false"],
      ["CONNECTOR_GOOGLE_DRIVE_ENABLED", "false"],
    ] as const) {
      vi.stubEnv("KNOWLEDGE_GOOGLE_DRIVE_ENABLED", "true");
      vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
      vi.stubEnv(name, value);
      const res = await post(addBody);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "knowledge_drive_disabled" });
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(store.transport).not.toHaveBeenCalled();
  });

  it("refuses another site's page before the switch", async () => {
    const res = await post(addBody, { "sec-fetch-site": "cross-site" });
    expect(res.status).toBe(403);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("401s signed out and 403s for a member", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await post(addBody)).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await post(addBody)).status).toBe(403);
    expect((await post({ op: "refresh", ticketId: "tkt_1" })).status).toBe(403);
    expect(store.transport).not.toHaveBeenCalled();
  });

  it.each([
    ["no body", undefined],
    ["an unknown op", { op: "delete", ticketId: "tkt_1" }],
    ["a name from the browser", { ...addBody, name: "Not what Drive says" }],
    ["a bad file id", { ...addBody, fileId: "../about?x" }],
    ["a bad connection id", { ...addBody, connectionId: "conn_1" }],
    ["too many tags", { ...addBody, tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }],
  ])("400s for %s", async (_label, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_input" });
    expect(store.transport).not.toHaveBeenCalled();
  });

  it("400s for a topic that isn't one", async () => {
    const res = await post({ ...addBody, topic: "not-a-topic" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_topic" });
  });

  it("adds a file for the connection's signer, from what Drive says, and answers once its text is stored", async () => {
    const res = await post(addBody);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { ticketId: string };
    expect(body).toEqual({ ticketId: body.ticketId, status: "done", chunksWritten: 1 });
    // Everything happened in the request: nothing is left to run after the response.
    expect(chunks.writeKnowledgeChunks).toHaveBeenCalledTimes(1);
    expect(embeddings.embedDocuments).toHaveBeenCalledWith([{ content: "# Plans\n\nPro costs 9 dollars a month.", title: "Pricing notes" }], "us", { signal: expect.any(AbortSignal) });
    expect(tickets()).toEqual([expect.objectContaining({ dedupeKey: body.ticketId, tenantId: "ten_acme", source: "google_drive", status: "done", chunksWritten: 1, tags: ["pricing"], driveFile: expect.objectContaining({ name: "Pricing notes", connectionId: CONN, fileId: FILE }) })]);
  });

  it("refuses an admin who didn't sign in to the connection", async () => {
    session.getAdminContext.mockResolvedValue(otherAdmin);
    const res = await post(addBody);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "not_signer" });
    expect(store.transport).not.toHaveBeenCalled();
    expect(tickets()).toEqual([]);
  });

  it("tells the signer their own connection is paused", async () => {
    await changeDataConnection(admin as never, CONN, () => ({ patch: { pausedAt: NOW.toISOString() }, activity: [] }), store.db as FakeFirestore);
    const res = await post(addBody);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "drive_paused" });
    expect(tickets()).toEqual([]);
  });

  it("lets any admin refresh a file", async () => {
    const { ticketId } = (await (await post(addBody)).json()) as { ticketId: string };
    session.getAdminContext.mockResolvedValue(otherAdmin);
    const res = await post({ op: "refresh", ticketId });
    expect(res.status).toBe(200);
    expect(chunks.writeKnowledgeChunks).toHaveBeenCalledTimes(2);
    expect(tickets()[0]).toMatchObject({ status: "done", attempts: 2 });
  });

  it("leaves another brand's source alone", async () => {
    const { ticketId } = (await (await post(addBody)).json()) as { ticketId: string };
    const before = tickets()[0];
    session.getAdminContext.mockResolvedValue(fernhill);
    const res = await post({ op: "refresh", ticketId });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    // Fernhill's admin names Acme's connection for Fernhill's own programme: not theirs.
    expect((await post({ ...addBody, ownerId: "ws_fern" })).status).toBe(403);
    expect(tickets()).toEqual([before]);
    expect(await forTenant(fernhill as never, db).ingestionTickets.find({})).toEqual([]);
    expect(chunks.writeKnowledgeChunks).toHaveBeenCalledTimes(1);
  });

  it("says why a file can't be read, at once, and keeps nothing", async () => {
    store.transport = driveTransport({ [FILE]: driveFile(FILE, { mimeType: "application/pdf" }) });
    const res = await post(addBody);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "not_google_file" });
    expect(tickets()).toEqual([]);
    expect(embeddings.embedDocuments).not.toHaveBeenCalled();
  });

  it("says when the text couldn't be stored, and marks the read failed", async () => {
    chunks.writeKnowledgeChunks.mockRejectedValueOnce(new Error("UNAVAILABLE"));
    const res = await post(addBody);
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: "drive_store_failed" });
    expect(tickets()[0]).toMatchObject({ status: "failed", lastError: "drive_store_failed" });
  });
});
