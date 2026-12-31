import { beforeEach, expect, it, vi } from "vitest";
import type { ContentPlan } from "@/lib/types/contentPlan";

const store = vi.hoisted(() => ({ deleteWorkspaceAsset: vi.fn(async (_tenant: string, _workspace: string, _name: string) => {}) }));
vi.mock("@/lib/workspace/assetStore", () => store);
const { deleteCarouselFiles, forgetCarouselFiles } = await import("./keptFiles");

const ctx = { tenantId: "ten_A", region: "us" as const, source: "idtoken" as const };
const files = (name: string) => ({ key: "k", pdf: `${name}.pdf`, slides: [`${name}-1.png`, `${name}-2.png`] });
const plan = (...nodes: { id: string; carouselFiles?: object }[]) => ({ graph: { nodes, edges: [] } }) as unknown as ContentPlan;
const deleted = () => store.deleteWorkspaceAsset.mock.calls.map((call) => call.join(" "));

beforeEach(() => vi.clearAllMocks());

it("deletes a carousel's document and every slide of it", async () => {
  await deleteCarouselFiles(ctx, "ws_1", files("a"));
  expect(deleted()).toEqual(["ten_A ws_1 a.pdf", "ten_A ws_1 a-1.png", "ten_A ws_1 a-2.png"]);
});

it("deletes those of the posts that are gone, and leaves the others", async () => {
  const before = plan({ id: "one", carouselFiles: files("a") }, { id: "two", carouselFiles: files("b") }, { id: "three" });
  await forgetCarouselFiles(ctx, { workspaceId: "ws_1", before, after: before });
  expect(deleted()).toEqual([]);
  await forgetCarouselFiles(ctx, { workspaceId: "ws_1", before, after: plan({ id: "one" }) });
  expect(deleted()).toEqual(["ten_A ws_1 b.pdf", "ten_A ws_1 b-1.png", "ten_A ws_1 b-2.png"]);
  store.deleteWorkspaceAsset.mockClear();
  await forgetCarouselFiles(ctx, { workspaceId: "ws_1", before, after: null });
  expect(deleted()).toHaveLength(6);
});
