import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ContentPlanSchema } from "@/lib/types/contentPlan";

/** The page a LinkedIn post's carousel is made on: who gets it, and what the editor starts from. */
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
class NotFound extends Error {}
vi.mock("next/navigation", () => ({ notFound: () => { throw new NotFound(); }, useRouter: () => ({}) }));
const { default: Page } = await import("./page");

const T = "2026-12-01T09:00:00.000Z";
const CAROUSEL = { version: 4, title: "Bread", slides: [{ id: "a", kind: "cover", headline: "Bake twice a day" }] };
const post = { id: "hub", type: "hub", channel: "linkedin", role: "LinkedIn post", position: { x: 0, y: 0 }, body: "\n We start at four.\n\nHere is why." };
const plan = (id: string, tenantId = "ten_A") =>
  ContentPlanSchema.parse({
    id, tenantId, workspaceId: "ws_1", name: "The early start", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel: "linkedin" },
    graph: { nodes: [post, { ...post, id: "made", status: "approved", carousel: CAROUSEL }, { ...post, id: "emptied", carousel: { version: 5, title: "", slides: [] } }, { ...post, id: "x", channel: "x" }], edges: [] }, createdAt: T, updatedAt: T,
  });
const open = async ({ post = "hub", planId = "plan_1", workspaceId = "ws_1" }: { post?: string; planId?: string; workspaceId?: string } = {}) =>
  (await Page({ params: Promise.resolve({ workspaceId, planId }), searchParams: Promise.resolve({ post }) })).props;
const db = () => store.db as FakeFirestore;

beforeEach(() => {
  vi.stubEnv("CAROUSELS_ENABLED", "true");
  store.db = new FakeFirestore();
  seedBrand(db(), "ten_A");
  for (const [id, tenantId] of [["ws_1", "ten_A"], ["ws_b", "ten_B"]] as const) db().seed("workspaces", id, { id, tenantId, name: "Posts" });
  db().seed("workspaces/ws_1/content_plans", "plan_1", plan("plan_1"));
  db().seed("workspaces/ws_1/content_plans", "plan_b", plan("plan_b", "ten_B"));
  for (const [id, tenantId, category] of [["people", "ten_A", "screenshot"], ["loaf", "ten_A", "graphic"], ["mark", "ten_A", "icon"], ["theirs", "ten_B", "screenshot"]] as const) {
    db().seed("brand_assets", id, { id, tenantId, category, filename: `${id}.png`, mimeType: "image/png", title: `The ${id}`, byteSize: 1, createdAt: T, ...(id === "people" ? { shows: "Five new sign-ups", madeUp: true } : {}) });
  }
  session.requireAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", userId: "usr_1", role: "member", source: "idtoken" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the page a carousel is made on", () => {
  it("starts a first one from the workflow's name and the post's opening line, saved as nothing yet", async () => {
    const { start, ...rest } = await open();
    expect(start).toEqual({ title: "The early start", slides: [{ id: expect.any(String), kind: "cover", headline: "We start at four." }] });
    expect(rest).toEqual({
      workspaceId: "ws_1", planId: "plan_1", nodeId: "hub", saved: false, version: 0, approved: false, body: post.body,
      pictures: [{ id: "people", title: "The people", kind: "screenshot", shows: "Five new sign-ups", madeUp: true }, { id: "loaf", title: "The loaf", kind: "graphic" }],
      show: null,
    });
  });

  it("offers to show Vizzy the product where the brand may", async () => {
    vi.stubEnv("PRODUCT_SCREENS_ENABLED", "true");
    expect((await open()).show).toMatchObject({ brandId: "ten_A", addon: null, links: false });
  });

  it("goes on from the one it has, and says whether the post is approved", async () => {
    const { start, saved, version, approved } = await open({ post: "made" });
    expect([start, saved, version, approved]).toEqual([{ title: CAROUSEL.title, slides: CAROUSEL.slides }, true, 4, true]);
  });

  it("starts again after every slide was taken away, over the version that did it", async () => {
    const { start, saved, version } = await open({ post: "emptied" });
    expect([start.slides, saved, version]).toEqual([[expect.objectContaining({ kind: "cover", headline: "We start at four." })], false, 5]);
  });

  it("isn't there while the feature is off, for a post of another kind, or for anything that isn't the brand's", async () => {
    const gone = async (at?: Parameters<typeof open>[0]) => expect(open(at)).rejects.toThrow(NotFound);
    await gone({ post: "x" });
    await gone({ post: "none" });
    await gone({ planId: "none" });
    await gone({ planId: "plan_b" });
    await gone({ workspaceId: "ws_b" });
    vi.stubEnv("CAROUSELS_ENABLED", "false");
    await gone();
  });

  it("opens when its pictures can't be listed, and tells the editor so instead of showing none", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const { collection } = db();
    vi.spyOn(db(), "collection").mockImplementation((name) => {
      if (name === "brand_assets") throw new Error("index building");
      return collection.call(db(), name);
    });
    expect((await open()).pictures).toBeNull();
    expect(said).toHaveBeenCalledTimes(1);
  });
});
