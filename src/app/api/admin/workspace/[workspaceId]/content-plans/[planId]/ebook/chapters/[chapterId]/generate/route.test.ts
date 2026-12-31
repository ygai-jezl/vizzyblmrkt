import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST_GAP_WORDS } from "@/lib/content/create/postGapWords";
import type { EbookChapter } from "@/lib/types/contentPlan";

// A chapter written without the brand's ideas says so (IDEA_OFFER_ENABLED, Work task 87), as a
// price or a claim in it was then held to nothing. Made up Hearth Bakery book.
const m = vi.hoisted(() => ({
  guardEbookRoute: vi.fn(),
  updateContentPlanChapter: vi.fn(),
  ideasToTell: vi.fn(),
  generateTextStream: vi.fn(),
}));
vi.mock("@/lib/content/create/ebookRoute", () => ({ guardEbookRoute: m.guardEbookRoute }));
vi.mock("@/lib/tenant/workspaceContent", () => ({ updateContentPlanChapter: m.updateContentPlanChapter }));
vi.mock("@/lib/brandContext/ideas", async (original) => ({ ...(await original<typeof import("@/lib/brandContext/ideas")>()), ideasToTell: m.ideasToTell }));
vi.mock("@/lib/agents/gemini", async (original) => ({ ...(await original<typeof import("@/lib/agents/gemini")>()), generateTextStream: m.generateTextStream }));
vi.mock("@/lib/agents/knowledgeRetrieval", () => ({ retrieveSemanticKnowledgeContext: async () => null }));
vi.mock("@/lib/content/create/activeBrandVoice", () => ({ activeBrandVoiceText: async () => "" }));
vi.mock("@/lib/i18n/writingLanguage", () => ({ inBrandLanguage: async (prompt: string) => prompt }));
vi.mock("@/lib/loops/count", () => ({ countMade: async () => undefined }));
vi.mock("@/lib/loops/read", () => ({ learnedFor: async () => ({ stamp: null }) }));
vi.mock("@/lib/aiDrafts/keep", () => ({ keepDraft: async () => undefined }));
vi.mock("@/lib/plans/meter", () => ({ aiUsage: () => ({}), countAction: async () => undefined }));

import { POST } from "./route";

const chapter = { id: "c1", title: "Rye", summary: "Why it is wet", bodyHtml: "", status: "empty", images: [] } as unknown as EbookChapter;
const write = async () => {
  const res = await POST(new Request("http://localhost/x", { method: "POST" }), { params: Promise.resolve({ workspaceId: "ws1", planId: "p1", chapterId: "c1" }) });
  return (await res.text()).split("\n\n").filter(Boolean).map((line) => JSON.parse(line.slice("data: ".length)) as { type: string; message?: string });
};

beforeEach(() => {
  const plan = { ebookDraft: { title: "Bread at home", subtitle: "", industryLens: "", tocConfirmed: true, chapters: [chapter] }, scope: { spark: "", topics: [], industryLens: "" }, knowledge: { groundingScope: "all", proofAssets: [] } };
  m.guardEbookRoute.mockResolvedValue({ ok: { ctx: { tenantId: "ten_A" }, ws: { brandVoice: null, audience: null }, plan } });
  m.updateContentPlanChapter.mockImplementation(async (_c, _w, _p, _id, patch) => ({ ...chapter, ...patch }));
  m.generateTextStream.mockImplementation(async function* () {
    yield "<p>Rye needs more water than wheat.</p>";
  });
});
afterEach(() => vi.clearAllMocks());

describe("writing one chapter", () => {
  it("says so when the ideas couldn't be read, once the chapter is saved", async () => {
    m.ideasToTell.mockResolvedValue(null);
    const events = await write();
    expect(events.map((e) => e.type)).toEqual(["text", "chapter", "warning", "done"]);
    expect(events[2]!.message).toBe(POST_GAP_WORDS.ideas_unread);
    // Nothing was saved, so there is nothing to read again.
    m.updateContentPlanChapter.mockResolvedValue(null);
    expect((await write()).map((e) => e.type)).toEqual(["text", "error", "done"]);
  });

  it("says nothing more when they were read, or there are none", async () => {
    m.ideasToTell.mockResolvedValue([]);
    expect((await write()).map((e) => e.type)).toEqual(["text", "chapter", "done"]);
  });
});
