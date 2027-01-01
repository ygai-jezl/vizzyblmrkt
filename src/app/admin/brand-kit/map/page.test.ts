import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Brand › Brand map (Work task 81): only a founder who said they have no website is told that research
// reads the pages they made here. For any other brand an empty Primary domain says nothing.
const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const tenant = vi.hoisted(() => ({ getTenantById: vi.fn(), forTenant: vi.fn() }));
vi.mock("@/lib/tenant", () => tenant);
vi.mock("@/lib/brandMap/store", () => ({ readBrandMap: vi.fn(async () => ({ state: "none" })) }));
/** What the page gives its two parts that say what research reads. */
const given = vi.hoisted(() => ({ editor: [] as unknown[], situations: [] as unknown[] }));
vi.mock("@/components/admin/brand-kit/BrandMapEditor", () => ({ BrandMapEditor: (p: { readsPagesHere?: boolean }) => (given.editor.push(p.readsPagesHere), null) }));
vi.mock("@/components/admin/brand-kit/BrandMapSituations", () => ({ BrandMapSituations: (p: { readsPagesHere?: boolean }) => (given.situations.push(p.readsPagesHere), null) }));
vi.mock("@/components/admin/brand-kit/BrandMapSubjectsTab", () => ({ BrandMapSubjectsTab: () => null }));
vi.mock("@/components/admin/brand-kit/brandMapMove", () => ({ BrandMapMoveProvider: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/admin/brand-kit/BrandMapTabs", () => ({
  BrandMapTabs: ({ editor, extra }: { editor: ReactNode; extra: Array<{ node: ReactNode }> }) => [editor, ...extra.map((tab) => tab.node)],
}));

const { default: BrandMapPage } = await import("./page");
const EDITOR = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED"];
const FOUNDER = { id: "ten_fern_lane", tenantName: "Fern Lane Suppers", rootDomain: null as string | null, signupLink: { id: "sul_five" } };

async function told(brand: object | null) {
  given.editor = [];
  given.situations = [];
  tenant.getTenantById.mockResolvedValue(brand);
  renderToStaticMarkup((await BrandMapPage({})) as ReactElement);
  return [given.editor, given.situations];
}

beforeEach(() => {
  session.requireAdminContext.mockResolvedValue({ tenantId: "ten_fern_lane", region: "eu", userId: "usr_ada", role: "admin", source: "idtoken" });
  for (const name of ["BRAND_MAP_ENABLED", "BRAND_MAP_SCALE_ENABLED", "BRAND_MAP_SITUATIONS_ENABLED", "BRAND_MAP_RESEARCH_ENABLED", "IDEA_START_ENABLED", ...EDITOR]) vi.stubEnv(name, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("what the Brand map page says research reads", () => {
  it("is the pages made here for a founder with no website, on both of its parts", async () => {
    expect(await told(FOUNDER)).toEqual([[true], [true]]);
  });

  it("is the site of a brand with one, of one that only never set it here, and of any while the switch is off", async () => {
    const site = [[false], [false]];
    expect(await told({ ...FOUNDER, rootDomain: "fernlane.example" })).toEqual(site);
    expect(await told({ ...FOUNDER, signupLink: undefined })).toEqual(site);
    expect(await told(null)).toEqual(site);
    vi.stubEnv("IDEA_START_ENABLED", "");
    expect(await told(FOUNDER)).toEqual(site);
  });
});
