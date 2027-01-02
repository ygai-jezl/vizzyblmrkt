import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReleaseEditor } from "@/components/admin/release/ReleaseEditor";
import { ReleaseRead } from "@/components/admin/release/ReleaseRead";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { releaseGraph } from "@/lib/pressReleases/kind";
import { wrenfold } from "@/lib/pressReleases/testing/wrenfold";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ContentPlanSchema } from "@/lib/types/contentPlan";

/** The page a press release is written on: who gets it, and what it opens with. Wrenfold Cycles and its people are made up. */
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
class NotFound extends Error {}
class Redirected extends Error {}
vi.mock("next/navigation", () => ({
  notFound: () => { throw new NotFound(); },
  redirect: (to: string) => { throw new Redirected(to); },
  useRouter: () => ({}),
}));
// The canvas is a big one to load, and a press release never gets to it, or to its templates.
vi.mock("@/components/admin/workspace/create/ContentCanvas", () => ({ ContentCanvas: () => null }));
vi.mock("@/lib/tenant/workspaceContent", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/workspaceContent")>()), listTemplates: async () => [] }));
const { default: Page } = await import("./page");
const { default: CanvasPage } = await import("../page");

const T = "2027-02-01T09:00:00.000Z";
const admin = { tenantId: "ten_wrenfold", region: "us", userId: "usr_1", role: "admin", source: "idtoken" };
const contact = { name: "Nell Quill", email: "press@wrenfold.example", phone: "" };
const NEWS = "Our van starts on Monday.";
const plan = (id: string, piece: object = {}, { tenantId = "ten_wrenfold", hubChannel = "press_release" } = {}) =>
  ContentPlanSchema.parse({
    id, tenantId, workspaceId: "ws_1", name: "Repair van", strategy: { objective: "brand_visibility" }, scope: { spark: NEWS }, knowledge: {}, topology: { hubChannel },
    graph: { nodes: releaseGraph({ name: "Repair van", spark: NEWS }).nodes.map((n) => ({ ...n, ...piece })), edges: [] }, createdAt: T, updatedAt: T,
  });
const open = (planId = "new", workspaceId = "ws_1") => Page({ params: Promise.resolve({ workspaceId, planId }) });
const db = () => store.db as FakeFirestore;
const put = (...args: Parameters<typeof plan>) => db().seed("workspaces/ws_1/content_plans", args[0], plan(...args));

beforeEach(() => {
  vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
  vi.useFakeTimers({ now: new Date("2027-02-03T03:00:00.000Z"), toFake: ["Date"] });
  store.db = new FakeFirestore();
  seedBrand(db(), "ten_wrenfold", { tenantName: "Wrenfold Cycles", timeZone: "America/New_York" });
  for (const [id, tenantId] of [["ws_1", "ten_wrenfold"], ["ws_b", "ten_other"]] as const) db().seed("workspaces", id, { id, tenantId, name: "News" });
  db().seed("press_details", "prd_ten_wrenfold", { id: "prd_ten_wrenfold", tenantId: "ten_wrenfold", about: "We mend bikes.", contact, updatedAt: T });
  put("new");
  put("made", { release: wrenfold({ version: 4 }), body: "Kept.", status: "generated", warnings: ["ideas_unread"], skills: { used: [{ skillId: "bs_1", version: 1, name: "News voice", useId: null }] } });
  session.requireAdminContext.mockResolvedValue(admin);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("the page a press release is written on", () => {
  it("starts a new one from its news and the brand's last About, in the brand's own day and English", async () => {
    const page = await open();
    expect(page.type).toBe(ReleaseEditor);
    expect(page.props).toMatchObject({
      workspaceId: "ws_1", planId: "new", nodeId: "hub_release", name: "Repair van", news: NEWS, admin: true, contact, today: "2027-02-02", skills: null, ideasUnread: false,
      start: { version: 0, company: "Wrenfold Cycles", language: "en-US", about: "We mend bikes.", headline: "", blocks: [] },
    });
  });

  it("goes on from the one it has, and from what its last draft was written with", async () => {
    session.requireAdminContext.mockResolvedValue({ ...admin, role: "member" });
    expect((await open("made")).props).toMatchObject({ start: wrenfold({ version: 4 }), admin: false, ideasUnread: true, skills: { used: [{ name: "News voice" }] } });
  });

  it("can only be read with the feature off, or when a newer copy of the app wrote it", async () => {
    put("newer", { body: "# Words", status: "generated" });
    const newer = await open("newer");
    expect([newer.type, newer.props]).toEqual([ReleaseRead, { workspaceId: "ws_1", name: "Repair van", contact, admin: true, release: null, body: "# Words" }]);
    vi.stubEnv("PRESS_RELEASES_ENABLED", "false");
    const off = await open("made");
    expect([off.type, off.props.release]).toEqual([ReleaseRead, wrenfold({ version: 4 })]);
  });

  it("isn't there for anything else, or for anybody else's", async () => {
    put("letter", { channel: "newsletter" }, { hubChannel: "newsletter" });
    put("theirs", {}, { tenantId: "ten_other" });
    for (const [planId, workspaceId] of [["none"], ["letter"], ["theirs"], ["new", "ws_b"], ["new", "none"]] as const) await expect(open(planId, workspaceId), planId).rejects.toThrow(NotFound);
  });

  it("is where a link to its workflow goes", async () => {
    await expect(CanvasPage({ params: Promise.resolve({ workspaceId: "ws_1", planId: "made" }) })).rejects.toThrow(new Redirected("/admin/workspace/ws_1/create/made/release"));
  });
});
