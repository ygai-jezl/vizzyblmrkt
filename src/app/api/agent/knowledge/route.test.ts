import { beforeEach, describe, expect, it, vi } from "vitest";

// Vizzy's knowledge route: the token, then input, then retrieval. The brand comes from the token only.
// What Vizzy reads of each passage stays as it was: a chunk's source kind and ticket id stay on the
// server (they let a Drive file be kept out of links and still be stamped by id).
const auth = vi.hoisted(() => ({ isCanvasAuthConfigured: vi.fn(() => true), verifyCanvasContext: vi.fn(), tenantContextFromCanvasToken: vi.fn() }));
vi.mock("@/lib/canvas/auth", () => auth);
const retrieval = vi.hoisted(() => ({ retrieveSemanticKnowledgeContext: vi.fn() }));
vi.mock("@/lib/agents/knowledgeRetrieval", () => retrieval);

const { POST } = await import("./route");
const ctx = { tenantId: "ten_A", region: "us", source: "agent" };
const post = (body: unknown) =>
  POST(new Request("http://localhost/api/agent/knowledge", { method: "POST", headers: { "content-type": "application/json", "x-canvas-context": "tok" }, body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  auth.isCanvasAuthConfigured.mockReturnValue(true);
  auth.verifyCanvasContext.mockReturnValue({ ok: true, claims: { tenantId: "ten_A" } });
  auth.tenantContextFromCanvasToken.mockReturnValue(ctx);
});

describe("POST /api/agent/knowledge", () => {
  it("answers with the same fields for each passage as before, without its source kind or ticket id", async () => {
    retrieval.retrieveSemanticKnowledgeContext.mockResolvedValue({
      formatted: "REF",
      chunks: [
        { title: "Pricing notes", content: "Pro costs 9 dollars.", sourceUri: "", source: "google_drive", ticketId: "tkt_drive0000000000001", path: null, heading: "Plans", topic: null, tags: [] },
        { title: "Pricing", content: "Studio costs 24 dollars.", sourceUri: "https://acme.example.test/pricing", source: "website", ticketId: "tkt_site00000000000001", path: "pricing", heading: null, topic: null, tags: [] },
      ],
    });
    const res = await post({ campaignId: "camp_1", query: "What does Pro cost?" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { context: string; chunks: Array<Record<string, unknown>> };
    expect(body.context).toBe("REF");
    expect(body.chunks.map((c) => Object.keys(c).sort())).toEqual([
      ["content", "heading", "path", "sourceUri", "tags", "title", "topic"],
      ["content", "heading", "path", "sourceUri", "tags", "title", "topic"],
    ]);
    expect(JSON.stringify(body)).not.toMatch(/tkt_|google_drive/);
    expect(retrieval.retrieveSemanticKnowledgeContext).toHaveBeenCalledWith(expect.objectContaining({ ctx, ownerKind: "campaign", ownerId: "camp_1", queryText: "What does Pro cost?" }));
  });

  it("refuses a request without a good token, and reads nothing", async () => {
    auth.verifyCanvasContext.mockReturnValue({ ok: false, error: "bad_signature" });
    const res = await post({ campaignId: "camp_1", query: "What does Pro cost?" });
    expect(res.status).toBe(401);
    expect(retrieval.retrieveSemanticKnowledgeContext).not.toHaveBeenCalled();
  });
});
