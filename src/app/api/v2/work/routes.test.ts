import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";
import { LUMEN_US, NINA } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import { addTask } from "@/lib/work/service";
import { savePlan } from "@/lib/work/plans";
import { workScopeFor } from "@/lib/work/scope";
import { __resetWorkKeyCaches } from "@/lib/work/keys/auth";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";

// Work's REST reads for a person's Work key (WORK_KEYS_ENABLED, K's Work slice): the 6 read tools
// as GET routes for a person's own scripts, with the same gate and tool code as the MCP server.
// No REST route writes a task, plan or decision; the hook's two routes are tested on their own.
// Made up people and brands only.
vi.mock("@/lib/auth/session", () => ({ getAdminContext: vi.fn(async () => null), sessionSignedInAt: vi.fn(async () => null) }));
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => ({ getUsers: async () => ({ users: [] }), getUser: async (uid: string) => ({ uid, disabled: false, customClaims: {} }) }) }));
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const me = await import("./me/route");
const tasks = await import("./tasks/route");
const task = await import("./tasks/[ref]/route");
const plan = await import("./tasks/[ref]/plans/[step]/route");
const log = await import("./log/route");
const decisions = await import("./decisions/route");

const HOST = "app.lumen.test";
let w: World;
let header: string;
let ref: number;
const json = async (r: Response) => (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (path: string, h = header) => new Request(`https://${HOST}/api/v2/work${path}`, { headers: { host: HOST, authorization: h } });
const params = <T>(p: T) => ({ params: Promise.resolve(p) });

beforeEach(async () => {
  __resetWorkKeyCaches();
  __resetRateLimitState();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.spyOn(console, "info").mockImplementation(() => {});
  w = makeWorld(new Date().toISOString());
  w.deps.regionDb = (r) => (r === "us" ? w.control : w.dbOf(r));
  // The United States' regional database is the control plane's own (default) one, as deployed.
  dbs.map = { "(default)": w.control, "signups-eu": w.eu, "signups-asia": w.asia };
  const scoped = await workScopeFor(PEOPLE.nina, w.deps);
  if (!scoped.ok) throw new Error(scoped.why);
  const added = await addTask(scoped.scope, { title: "Export notes as Markdown", brandId: LUMEN_US }, w.deps);
  if (!added.ok) throw new Error(added.error);
  ref = added.value.task.task.ref;
  const saved = await savePlan(scoped.scope, { ref, step: "plan", title: "Export plan", text: "# Export\n\n- One file a note.\n" }, w.deps);
  if (!saved.ok) throw new Error(saved.error);
  header = (await storedKey(w.control, NINA, LUMEN_US, { app: "script", access: "read" })).header;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("/api/v2/work", { timeout: 30_000 }, () => {
  it("answers each read with a script's Read only key", async () => {
    expect(await json(await me.GET(get("/me")))).toMatchObject({ key: { app: "A script", access: "Read only" } });
    expect((await json(await tasks.GET(get("/tasks?status=open&must_have=0")))).tasks).toHaveLength(1);
    expect((await json(await task.GET(get(`/tasks/${ref}`), params({ ref: String(ref) })))).task.ref).toBe(`#${ref}`);
    expect((await json(await plan.GET(get(`/tasks/${ref}/plans/plan`), params({ ref: String(ref), step: "plan" })))).text.quoted).toBe("# Export\n\n- One file a note.\n");
    expect((await json(await log.GET(get("/log")))).today).toBe(true);
    expect(await json(await decisions.GET(get(`/decisions?ref=${ref}`)))).toMatchObject({ decisions: [] });
  });

  it("refuses a step that isn't one, and a key that isn't one", async () => {
    const bad = await plan.GET(get(`/tasks/${ref}/plans/draft`), params({ ref: String(ref), step: "draft" }));
    expect(bad.status).toBe(400);
    expect(await json(bad)).toMatchObject({ error: "invalid_input" });
    expect((await me.GET(get("/me", "Bearer not-a-key"))).status).toBe(401);
  });

  it("answers 404 while the switch is off", async () => {
    vi.stubEnv("WORK_KEYS_ENABLED", "false");
    expect(await json(await me.GET(get("/me")))).toMatchObject({ error: "work_off" });
  });
});
