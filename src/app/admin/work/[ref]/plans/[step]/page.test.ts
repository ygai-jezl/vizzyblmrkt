import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";
import { LUMEN_US } from "@/lib/work/testing/fixtures";
import { agentScope } from "@/lib/work/testing/keys";
import { addTask } from "@/lib/work/service";
import { savePlan } from "@/lib/work/plans";

// A task's plan page (WORK_KEYS_ENABLED, K's Work slice), as it draws on the server. Made up Lumen:
// Nina owns it, Sam is a member of Lumen Notes (United States, a repo selected), Leo an admin of
// Lumen Europe. One fake database per Firestore database, with (default) both the control plane
// and the United States data, as in production.
const { requireAdminContext, notFound } = vi.hoisted(() => ({
  requireAdminContext: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext }));
// Firebase Auth knows each made up person by their user id, named after it ("uid_sam" is "sam").
vi.mock("@/lib/auth/adminAuth", () => ({
  adminAuth: () => ({ getUsers: async (ids: Array<{ uid: string }>) => ({ users: ids.map(({ uid }) => ({ uid, displayName: uid.replace("uid_", ""), customClaims: {} })) }) }),
}));
vi.mock("next/navigation", () => ({ notFound, useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work/1/plans/plan" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const { default: PlanRoute } = await import("./page");

let w: World;
const as = (ctx: unknown) => requireAdminContext.mockResolvedValue(ctx);
const plan = async (ref: string, step: string, sp: Record<string, string> = {}) =>
  renderToStaticMarkup((await PlanRoute({ params: Promise.resolve({ ref, step }), searchParams: Promise.resolve(sp) })) as ReactElement);
/** The pages read the United States data from (default), so the service writes there too. */
const usDeps = () => ({ ...w.deps, regionDb: (r: "us" | "eu" | "asia") => (r === "us" ? w.control : w.dbOf(r)) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld(new Date().toISOString());
  dbs.map = { "(default)": w.control, "signups-eu": w.eu, "signups-asia": w.asia };
  as(PEOPLE.nina);
});
afterEach(() => vi.unstubAllEnvs());

describe("with the switch off", () => {
  it.each([
    ["WORK_KEYS_ENABLED off", { WORK_KEYS_ENABLED: "" }],
    ["WORK_ENABLED off", { WORK_ENABLED: "" }],
  ])("the page is not found, before the session is read (%s)", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    await expect(plan("1", "plan")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(requireAdminContext).not.toHaveBeenCalled();
  });
});

describe("a task's plan", () => {
  it("shows the newest version from its Markdown, with Approve, Change it and Not now, and Copy as Markdown", async () => {
    const added = await addTask(await w.scope(PEOPLE.nina), { title: "Export notes as Markdown", brandId: LUMEN_US }, usDeps());
    if (!added.ok) throw new Error(added.error);
    const ref = added.value.task.task.ref;
    const agent = await agentScope({ ...w, deps: usDeps() }, PEOPLE.nina);
    const saved = await savePlan(agent, { ref, step: "plan", title: "Export notes plan", text: "# Export\n\n- One file a note.\n\nSee the [spec](https://github.com/lumen-example/notes/issues/12)." }, usDeps());
    expect(saved.ok).toBe(true);
    const page = await plan(String(ref), "plan");
    expect(page).toContain("Plan v1: Export notes plan");
    expect(page).toContain("One file a note.");
    expect(page).toContain("(github.com)");
    expect(page).toContain(">Approve<");
    expect(page).toContain(">Change it<");
    expect(page).toContain(">Not now<");
    expect(page).toContain("Copy as Markdown");
    expect(page).toContain("Remove this version&#x27;s text");
    expect(page).toContain(`href="/admin/work/${ref}"`);
    // A member decides too, and has no Remove.
    as(PEOPLE.sam);
    const sam = await plan(String(ref), "plan");
    expect(sam).toContain(">Approve<");
    expect(sam).not.toContain("Remove this version&#x27;s text");
  });

  it("is not found for a step, a version or a ref that isn't one, and a plan that isn't there", async () => {
    await expect(plan("1", "draft")).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(plan("abc", "plan")).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(plan("1", "plan", { v: "x" })).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(plan("1", "plan")).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
