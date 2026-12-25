import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./activeBrandVoice", () => ({ activeBrandVoiceText: vi.fn(async () => null) }));
vi.mock("@/lib/content/blog/pageActions", () => ({ syncPlanPageSoftly: vi.fn(async () => undefined) }));
vi.mock("@/lib/content/blog/liveWatchWake", () => ({ wakeLiveWatch: vi.fn(async () => undefined) }));

const templates = vi.hoisted(() => ({ getTemplate: vi.fn(async (): Promise<unknown> => null) }));
vi.mock("@/lib/tenant/workspaceContent", async (original) => ({ ...(await original<typeof import("@/lib/tenant/workspaceContent")>()), ...templates }));

import { fillPlanNode, type FillDeps } from "./fillPlan";
import type { GenerateNodeInput } from "./generateNode";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { sampleHub, samplePlan } from "@/lib/content/blog/testing/samplePlan";
import { BlogOutlineSchema, ContentPlanSchema, type BlogOutline } from "@/lib/types/contentPlan";

/**
 * Which outline an article is written from (CREATE_BLOG_OUTLINE_ENABLED, the article_outline grant):
 * a fresh one always, one made on the way only for a person, and none otherwise, when the article is
 * written as before.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "member" };
const PATH = "workspaces/ws1/content_plans";
const RESEARCHED = "2026-10-07T09:00:00.000Z"; // SAMPLE_BRIEF's
const AFTER = "2026-10-07T10:00:00.000Z";
const BEFORE = "2026-10-07T08:00:00.000Z";

const outline = (over: Partial<BlogOutline> = {}): BlogOutline => BlogOutlineSchema.parse({ answer: "Weekly is enough.", format: "guide", sections: [{ heading: "One" }, { heading: "Two" }], at: AFTER, ...over });

let db: FakeFirestore;
const generate = vi.fn(async (_input: GenerateNodeInput) => ({ body: "The copy.", placeholderValues: {}, status: "generated" as const, warnings: [], format: "blog-pillar" }));
const make = vi.fn(async (): Promise<BlogOutline | null> => outline({ answer: "Made just now." }));

async function write(brief: { outline?: BlogOutline } = {}, deps: Partial<FillDeps> = {}, hub = sampleHub({ body: "" })) {
  const base = samplePlan({}, hub);
  const plan = ContentPlanSchema.parse({ ...base, blog: { ...base.blog, ...brief } });
  db.seed(PATH, plan.id, plan);
  const r = await fillPlanNode(ctx, { workspace: { id: "ws1" }, plan, nodeId: "hub" }, { db, generate, loadMap: async () => null, outline: { canUse: async () => true, make }, ...deps });
  return { r, told: generate.mock.calls.at(-1)![0].outline, stored: ContentPlanSchema.parse(db.raw(PATH, plan.id)).blog?.outline };
}

beforeEach(() => {
  db = new FakeFirestore();
  vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true");
  vi.stubEnv("CREATE_BLOG_OUTLINE_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("the outline an article is written from", () => {
  it("is made on a person's Generate when there is none, kept on the brief and handed back", async () => {
    const { r, told, stored } = await write();
    expect(make).toHaveBeenCalledTimes(1);
    expect(told?.answer).toBe("Made just now.");
    expect(stored).toEqual(told);
    expect(r).toMatchObject({ ok: true, outline: { answer: "Made just now." } });
  });

  it("is the one on the brief while it is fresh, made by the model or changed by a person", async () => {
    expect(Date.parse(BEFORE)).toBeLessThan(Date.parse(RESEARCHED));
    for (const kept of [outline(), outline({ by: "person", at: BEFORE })]) {
      const { r, told, stored } = await write({ outline: kept });
      expect(told).toEqual(kept);
      expect(stored).toEqual(kept);
      expect(r).not.toHaveProperty("outline");
    }
    expect(make).not.toHaveBeenCalled();
  });

  it("is made again when research ran after the model made it", async () => {
    const { told } = await write({ outline: outline({ at: BEFORE }) });
    expect(told?.answer).toBe("Made just now.");
  });

  it("is never made in an agent's write or against a deadline, which still follow a fresh one", async () => {
    for (const deps of [{ quick: true }, { deadlineMs: Date.now() + 60_000 }, { by: "autopilot" as const }, { by: "vizzy" as const, quick: true }]) {
      expect((await write({}, deps)).told).toBeUndefined();
      expect((await write({ outline: outline({ at: BEFORE }) }, deps)).told).toBeUndefined();
      expect((await write({ outline: outline() }, deps)).told).toEqual(outline());
    }
    expect(make).not.toHaveBeenCalled();
  });

  it("is none when it can't be made: the article is written all the same", async () => {
    make.mockResolvedValueOnce(null);
    const slow = await write();
    make.mockRejectedValueOnce(new Error("down"));
    const failed = await write();
    for (const { r, told, stored } of [slow, failed]) {
      expect(r).toMatchObject({ ok: true, node: { body: "The copy." } });
      expect(told).toBeUndefined();
      expect(stored).toBeUndefined();
    }
  });

  it("is none with the switch off, for a brand not granted, or for a piece that isn't a blog hub", async () => {
    vi.stubEnv("CREATE_BLOG_OUTLINE_ENABLED", "false");
    expect((await write({ outline: outline() })).told).toBeUndefined();
    vi.stubEnv("CREATE_BLOG_OUTLINE_ENABLED", "true");
    expect((await write({ outline: outline() }, { outline: { canUse: async () => false, make } })).told).toBeUndefined();
    expect((await write({ outline: outline() }, {}, sampleHub({ body: "", channel: "newsletter" }))).told).toBeUndefined();
    // The control: with nothing in the way, the same outline is followed.
    expect((await write({ outline: outline() })).told).toEqual(outline());
    expect(make).not.toHaveBeenCalled();
  });

  it("is none for an article that fills a template's skeleton, whose words set its sections", async () => {
    templates.getTemplate.mockResolvedValueOnce({ id: "tpl_1", channel: "blog", body: "# {{topic}}" });
    expect((await write({ outline: outline() }, {}, sampleHub({ body: "", templateId: "tpl_1" }))).told).toBeUndefined();
    expect(generate.mock.calls.at(-1)![0].skeletonBody).toBe("# {{topic}}");
    expect(make).not.toHaveBeenCalled();
  });
});
