import { beforeEach, expect, it, vi } from "vitest";
import type { ContentPlan } from "@/lib/types/contentPlan";

const store = vi.hoisted(() => ({ deleteWorkspaceAsset: vi.fn(async (_tenant: string, _workspace: string, _name: string) => {}) }));
vi.mock("@/lib/workspace/assetStore", () => store);
const plans = vi.hoisted(() => ({ pageContentPlans: vi.fn() }));
vi.mock("@/lib/tenant/workspaceContent", () => plans);
const { deleteCarouselFiles, forgetCarouselFiles, forgetWorkspaceCarouselFiles } = await import("./keptFiles");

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

it("deletes those of every post in a programme, however many plans it has", async () => {
  plans.pageContentPlans.mockResolvedValueOnce({ plans: [plan({ id: "one", carouselFiles: files("a") })], next: "p1" }).mockResolvedValueOnce({ plans: [plan({ id: "two", carouselFiles: files("b") })], next: null });
  await forgetWorkspaceCarouselFiles(ctx, "ws_1");
  expect(plans.pageContentPlans.mock.calls.map(([, workspace, { after }]) => [workspace, after])).toEqual([["ws_1", null], ["ws_1", "p1"]]);
  expect(deleted()).toHaveLength(6);
});

it("says so, and stops nothing, when the plans of a programme can't be read", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  plans.pageContentPlans.mockRejectedValue(new Error("unavailable"));
  await expect(forgetWorkspaceCarouselFiles(ctx, "ws_1")).resolves.toBeUndefined();
  expect(said).toHaveBeenCalledTimes(1);
});
