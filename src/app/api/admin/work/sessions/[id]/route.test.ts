import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";
import { LUMEN_US, NINA, ORG, SAM, T0 } from "@/lib/work/testing/fixtures";
import { agentId, aSession } from "@/lib/work/testing/sessions";
import type { WorkDeps } from "@/lib/work/scope";

// The admin routes for coding sessions (WORK_KEYS_ENABLED, K's Work slice): Remove, link and
// unlink, close, and remove a note's text. The switch first (404 before the session is read), then
// Work's gate, then who may. Made up Lumen; one fake database per Firestore database, with
// (default) both the control plane and the United States data, as in production.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/auth/adminAuth", () => ({
  adminAuth: () => ({ getUsers: async () => ({ users: [] }) }),
}));
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const remove = await import("./route");
const link = await import("./link/route");
const close = await import("./close/route");
const noteText = await import("./notes/[noteId]/text/route");
const { addTask } = await import("@/lib/work/service");
const { workScopeFor } = await import("@/lib/work/scope");
const { addWorkSessionNote, changeWorkSession, getWorkSession, getWorkSessionNote } = await import("@/lib/tenant");

const HOST = "app.lumen.test";
const ORIGIN = `https://${HOST}`;
const KEY = `wk_${"ninalaptop".padEnd(20, "a")}`;

let w: World;
let deps: WorkDeps;
let ref: number;
let id: string;

const req = (path: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/admin/work/sessions${path}`, {
    method,
    headers: { host: HOST, origin: ORIGIN, "content-type": "application/json", ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
const p = (x: string) => ({ params: Promise.resolve({ id: x }) });
const json = async (r: Response) => (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld("2026-11-26T09:00:00.000Z");
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  dbs.map = { "(default)": w.control, "signups-eu": w.eu, "signups-asia": w.asia };
  deps = { ...w.deps, regionDb: (r) => (r === "us" ? w.control : w.dbOf(r)) };
  const scope = await workScopeFor(PEOPLE.nina, deps);
  if (!scope.ok) throw new Error(scope.why);
  const added = await addTask(scope.scope, { title: "Export notes as Markdown", brandId: LUMEN_US }, deps);
  if (!added.ok) throw new Error(added.error);
  ref = added.value.task.task.ref;
  const s = aSession({ keyId: KEY, agentSessionId: agentId(1) });
  const made = await changeWorkSession(ORG, s.id, "us", () => s, deps);
  if (!made.ok) throw new Error(made.why);
  id = s.id;
  session.getAdminContext.mockResolvedValue(PEOPLE.nina);
});
afterEach(() => vi.unstubAllEnvs());

describe("the coding session routes", () => {
  it.each([
    ["WORK_KEYS_ENABLED off", "WORK_KEYS_ENABLED"],
    ["WORK_ENABLED off", "WORK_ENABLED"],
  ])("answer 404 before the session is read (%s)", async (_name, env) => {
    vi.stubEnv(env, "");
    for (const r of [await remove.DELETE(req(`/${id}`, "DELETE"), p(id)), await link.POST(req(`/${id}/link`, "POST", { ref }), p(id)), await close.POST(req(`/${id}/close`, "POST"), p(id))]) {
      expect(r.status).toBe(404);
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("refuse another site's request and a signed out one", async () => {
    expect((await close.POST(req(`/${id}/close`, "POST", undefined, { origin: "https://elsewhere.example" }), p(id))).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await close.POST(req(`/${id}/close`, "POST"), p(id))).status).toBe(401);
  });

  it("link a session to a task from Today, refuse a body that isn't a task's number, and unlink it on the task", async () => {
    expect((await link.POST(req(`/${id}/link`, "POST", { ref: "seventy" }), p(id))).status).toBe(400);
    const r = await link.POST(req(`/${id}/link`, "POST", { ref }), p(id));
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ outcome: "linked", ref });
    expect(await getWorkSession(ORG, id, "us", deps)).toMatchObject({ linked: { how: "person", by: { kind: "person", id: NINA } } });
    // Sam, a member of the task's brand, sees it on the task and unlinks it.
    session.getAdminContext.mockResolvedValue(PEOPLE.sam);
    const off = await link.DELETE(req(`/${id}/link?ref=${ref}`, "DELETE"), p(id));
    expect(off.status).toBe(200);
    expect((await link.DELETE(req(`/${id}/link?ref=${ref}`, "DELETE"), p(id))).status).toBe(404);
  });

  it("close a session once", async () => {
    expect((await close.POST(req(`/${id}/close`, "POST"), p(id))).status).toBe(200);
    expect(await getWorkSession(ORG, id, "us", deps)).toMatchObject({ state: "closed", closed: { why: "person" } });
    expect((await close.POST(req(`/${id}/close`, "POST"), p(id))).status).toBe(409);
  });

  it("remove a session for its person, its brand's admins and the owners only, and answer 404 for a bad id", async () => {
    await link.POST(req(`/${id}/link`, "POST", { ref }), p(id));
    session.getAdminContext.mockResolvedValue(PEOPLE.sam);
    const member = await remove.DELETE(req(`/${id}`, "DELETE"), p(id));
    expect(member.status).toBe(403);
    expect(await json(member)).toMatchObject({ error: "session_remove_forbidden" });
    session.getAdminContext.mockResolvedValue(PEOPLE.nina);
    expect((await remove.DELETE(req(`/${id}`, "DELETE"), p(id))).status).toBe(200);
    expect(await getWorkSession(ORG, id, "us", deps)).toBeNull();
    expect((await remove.DELETE(req(`/${id}`, "DELETE"), p(id))).status).toBe(404);
    expect((await remove.DELETE(req("/wt_aaaa", "DELETE"), p("wt_aaaa"))).status).toBe(404);
  });

  it("remove a note's text for admins and owners, keeping the note", async () => {
    await link.POST(req(`/${id}/link`, "POST", { ref }), p(id));
    const added = await addWorkSessionNote(ORG, id, "us", { kind: "progress", trigger: null, text: "The made up password hunter-two is in here.", removed: {}, by: { kind: "coding_agent", id: KEY }, tool: "save_session_note", at: T0 }, (s) => s, deps);
    if (!added.ok) throw new Error(added.why);
    const params = { params: Promise.resolve({ id, noteId: added.note.id }) };
    session.getAdminContext.mockResolvedValue(PEOPLE.sam);
    const member = await noteText.DELETE(req(`/${id}/notes/${added.note.id}/text`, "DELETE"), params);
    expect(member.status).toBe(403);
    expect(await json(member)).toMatchObject({ error: "session_note_text_admins" });
    session.getAdminContext.mockResolvedValue(PEOPLE.nina);
    const r = await noteText.DELETE(req(`/${id}/notes/${added.note.id}/text`, "DELETE"), params);
    expect(r.status).toBe(200);
    expect(JSON.stringify(await json(r))).not.toContain("hunter-two");
    expect(await getWorkSessionNote(ORG, added.note.id, "us", deps)).toMatchObject({ text: "", textRemoved: { by: NINA }, n: 1 });
    expect((await noteText.DELETE(req(`/${id}/notes/${added.note.id}/text`, "DELETE"), params)).status).toBe(409);
  });
});
