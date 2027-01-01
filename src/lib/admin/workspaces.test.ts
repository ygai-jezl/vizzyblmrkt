import { beforeEach, describe, expect, it, vi } from "vitest";

// Deleting a programme takes the approved examples of its plans with it, so nothing from a deleted
// programme keeps guiding the brand's email and hub writers.
const order: string[] = [];
const workspaces = vi.hoisted(() => ({ getById: vi.fn(), delete: vi.fn() }));
const articleResults = vi.hoisted(() => ({ deleteWhere: vi.fn() }));
vi.mock("@/lib/tenant", () => ({
  forTenant: () => ({ workspaces, articleResults, ingestionTickets: { find: vi.fn(async () => []), delete: vi.fn() } }),
  deleteOwnerKnowledge: vi.fn(async () => 0),
}));
vi.mock("@/lib/content/blog/pageActions", () => ({ removeWorkspacePages: vi.fn(async () => 0) }));
const examples = vi.hoisted(() => ({ forgetWorkspaceExamples: vi.fn() }));
vi.mock("@/lib/content/create/approvedExamples", () => examples);
const figures = vi.hoisted(() => ({ forgetWorkspaceArticles: vi.fn() }));
vi.mock("@/lib/brandFigures/articles", () => figures);

const carousels = vi.hoisted(() => ({ forgetWorkspaceCarouselFiles: vi.fn() }));
vi.mock("@/lib/carousel/keptFiles", () => carousels);

const { deleteWorkspace } = await import("./workspaces");

const ctx = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "usr_1" } as const;

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  workspaces.getById.mockResolvedValue({ id: "ws1", name: "Hearth Bakery" });
  workspaces.delete.mockImplementation(async () => void order.push("workspace"));
  examples.forgetWorkspaceExamples.mockImplementation(async () => (order.push("examples"), 2));
  figures.forgetWorkspaceArticles.mockImplementation(async () => void order.push("figures"));
  carousels.forgetWorkspaceCarouselFiles.mockImplementation(async () => void order.push("carousels"));
  articleResults.deleteWhere.mockImplementation(async () => (order.push("results"), 1));
});

describe("deleting a programme", () => {
  it("forgets its plans' approved examples, its articles on the brand's figures and what Google showed for them, those last so a daily look going on adds none back", async () => {
    expect(await deleteWorkspace(ctx, "ws1")).toBe(true);
    expect(examples.forgetWorkspaceExamples).toHaveBeenCalledWith(ctx, "ws1");
    expect(figures.forgetWorkspaceArticles).toHaveBeenCalledWith(ctx, "ws1");
    expect(articleResults.deleteWhere).toHaveBeenCalledWith([["workspaceId", "==", "ws1"]]);
    // The files of its posts' carousels go once nobody can open the programme, so none is missing from one that's still there.
    expect(carousels.forgetWorkspaceCarouselFiles).toHaveBeenCalledWith(ctx, "ws1");
    expect(order).toEqual(["examples", "figures", "workspace", "carousels", "results"]);
  });

  it("forgets nothing for a programme that isn't there", async () => {
    workspaces.getById.mockResolvedValue(null);
    expect(await deleteWorkspace(ctx, "ws9")).toBe(false);
    expect(examples.forgetWorkspaceExamples).not.toHaveBeenCalled();
    expect(figures.forgetWorkspaceArticles).not.toHaveBeenCalled();
    expect(articleResults.deleteWhere).not.toHaveBeenCalled();
    expect(carousels.forgetWorkspaceCarouselFiles).not.toHaveBeenCalled();
  });
});
