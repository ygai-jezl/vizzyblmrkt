import { describe, expect, it, vi } from "vitest";

// Brand search finds a file from Google Drive by its name; every other source keeps its title and
// version as before. The chunks come from a stub: no database.
const chunks = vi.hoisted(() => ({
  readKnowledgeChunkTexts: vi.fn(async () => [{ id: "tkt_1__0", title: "Pricing notes", heading: "Plans", content: "Pro costs 9 dollars a month.", sourceUri: "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUv", chunkIndex: 0 }]),
}));
vi.mock("@/lib/tenant/knowledge", () => chunks);

const { knowledgeStub } = await import("./feeders");
const { contentHash } = await import("./text");

const ctx = { tenantId: "ten_acme", region: "us", source: "system" } as const;
const ticket = (over: Record<string, unknown> = {}) =>
  ({
    id: "tkt_1",
    tenantId: "ten_acme",
    ownerKind: "workspace",
    ownerId: "ws1",
    source: "website",
    sourceUri: "https://acme.example.test/",
    topic: null,
    tags: [],
    status: "done",
    dedupeKey: "tkt_1",
    attempts: 1,
    chunksWritten: 1,
    pagesProcessed: 1,
    region: "us",
    createdAt: "2026-12-01T00:00:00.000Z",
    finishedAt: "2026-12-01T00:05:00.000Z",
    ...over,
  }) as never;

describe("knowledgeStub", () => {
  it("keeps a website's title and version as they were", async () => {
    const stub = knowledgeStub(ctx, ticket());
    expect(stub.version).toBe(contentHash("knowledge", "done", "2026-12-01T00:05:00.000Z", "1", "https://acme.example.test/"));
    expect((await stub.load())!.title).toBe("https://acme.example.test/");
  });

  it("titles a Drive file with its name, and its version moves when it is renamed", async () => {
    const file = { connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", fileId: "1AbCdEfGhIjKlMnOpQrStUv", name: "Pricing notes", mimeType: "application/vnd.google-apps.document", modifiedTime: null };
    const drive = (name: string) => ticket({ source: "google_drive", sourceUri: "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUv", driveFile: { ...file, name } });
    const stub = knowledgeStub(ctx, drive("Pricing notes"));
    const loaded = (await stub.load())!;
    expect(loaded.title).toBe("Pricing notes");
    expect(loaded.parts![0]).toMatchObject({ title: "Pricing notes: Plans", text: "Pro costs 9 dollars a month." });
    // Its address never goes in: Vizzy's search reply hands a result's link to the model.
    expect(loaded.url).toBe("/admin/workspace/ws1/curate/grounding");
    expect(loaded.parts![0]!.url).toBe("/admin/workspace/ws1/curate/grounding");
    expect(JSON.stringify(loaded)).not.toContain("drive.google.com");
    expect(knowledgeStub(ctx, drive("Pricing notes 2027")).version).not.toBe(stub.version);
  });
});
