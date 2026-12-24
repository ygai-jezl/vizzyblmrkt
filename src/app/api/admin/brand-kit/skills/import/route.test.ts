import { zipSync, strToU8 } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Bringing a skill in, and asking Vizzy to adapt one: the gates, then what reaches the store.
const session = vi.hoisted(() => ({ getAdminContextWithHome: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ importSkill: vi.fn() }));
vi.mock("@/lib/brandSkills/store", () => store);
const adapt = vi.hoisted(() => ({ adaptSkill: vi.fn() }));
vi.mock("@/lib/brandSkills/adapt", () => adapt);
const plans = vi.hoisted(() => ({ brandCanUse: vi.fn(async () => true) }));
vi.mock("@/lib/plans/brandAccess", () => plans);
vi.mock("@/lib/review/summary", () => ({ forgetReviewCount: vi.fn() }));
const tenant = vi.hoisted(() => ({ isBrandAdminLive: vi.fn(async () => false), isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", () => ({ ...tenant, verifiedPersonOf: (s: { ctx: { userId?: string } }) => (s.ctx.userId ? { userId: s.ctx.userId } : null) }));

const { POST: save } = await import("./route");
const { POST: look } = await import("./look/route");
const { POST: ask } = await import("../[skillId]/adapt/route");

const ID = `bs_${"a".repeat(32)}`;
const params = { params: Promise.resolve({ skillId: ID }) };
const ctx = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "member" };
const MD = "---\nname: stall-recap\ndescription: Use after a market\n---\nRun scripts/a.py.";
const TWO = zipSync({ "one/SKILL.md": strToU8(MD), "one/scripts/a.py": strToU8("print('SECRET_CODE')"), "two/SKILL.md": strToU8(MD) });
const form = (parts: Record<string, string | Uint8Array>, headers: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(parts)) f.set(k, typeof v === "string" ? v : new File([Buffer.from(v)], "skills.zip"));
  return new Request("http://localhost/api/admin/brand-kit/skills/import", { method: "POST", headers: { host: "localhost", ...headers }, body: f });
};
const askReq = (body: unknown, headers = {}) => new Request("http://localhost/x", { method: "POST", headers: { host: "localhost", ...headers }, body: JSON.stringify(body) });
const every = (headers = {}) => [look(form({ text: MD }, headers)), save(form({ text: MD, name: "A", description: "d" }, headers)), ask(askReq({ version: 1 }, headers), params)];
const untouched = () => [store.importSkill, adapt.adaptSkill].forEach((fn) => expect(fn).not.toHaveBeenCalled());

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
  session.getAdminContextWithHome.mockResolvedValue({ ctx, homeTenantId: "ten_A", homeRole: "member" });
  plans.brandCanUse.mockResolvedValue(true);
  tenant.isRateLimited.mockResolvedValue(false);
  store.importSkill.mockResolvedValue({ ok: true, value: { id: ID } });
  adapt.adaptSkill.mockResolvedValue({ ok: true, value: { instructions: "New." } });
});
afterEach(() => vi.unstubAllEnvs());

describe("bringing a skill in", () => {
  it("answers off, signed out, from another site, or without it, before anything is read", async () => {
    vi.stubEnv("BRAND_SKILLS_ENABLED", "");
    for (const r of await Promise.all(every())) expect(r.status).toBe(503);
    vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
    for (const r of await Promise.all(every({ "sec-fetch-site": "cross-site" }))) expect(r.status).toBe(403);
    session.getAdminContextWithHome.mockResolvedValue(null);
    for (const r of await Promise.all(every())) expect(r.status).toBe(401);
    session.getAdminContextWithHome.mockResolvedValue({ ctx, homeTenantId: "ten_A", homeRole: "member" });
    plans.brandCanUse.mockResolvedValue(false);
    for (const r of await Promise.all(every())) expect(await r.json()).toEqual({ error: "not_included" });
    untouched();
  });

  it("shows several to pick from, then one, without a script's code, and keeps nothing", async () => {
    expect(await (await look(form({ file: TWO }))).json()).toEqual({ choices: ["one", "two"] });
    const text = await (await look(form({ file: TWO, pick: "one" }))).text();
    expect(JSON.parse(text).preview).toMatchObject({ name: "Stall recap", files: [{ path: "scripts/a.py", kind: "script" }], check: { look: "cant_run" }, outside: 0 });
    expect(text).not.toContain("SECRET_CODE");
    expect((await look(form({ file: TWO, pick: "three" }))).status).toBe(400);
    untouched();
  });

  it("saves the picked one as the file has it, with the person's name for it", async () => {
    const res = await save(form({ file: TWO, pick: "one", name: "Recap", description: "Use it", jobs: "posts,planning", instructions: "Something else", look: "ready" }));
    expect(res.status).toBe(201);
    const [who, skill, pkg, words, by] = store.importSkill.mock.calls[0]!;
    expect([who, by]).toEqual([ctx, { admin: false }]);
    expect(words).toMatchObject({ name: "Recap", description: "Use it", jobs: ["posts", "planning"], instructions: "Run scripts/a.py." });
    expect(skill.check.look).toBe("cant_run");
    expect(pkg.files).toHaveLength(1);
  });

  it("keeps pasted line breaks as the person wrote them, which a browser sends as Windows ones", async () => {
    await save(form({ text: `${MD}\nThen rest.`.replace(/\n/g, "\r\n"), name: "A", description: "d" }));
    expect(store.importSkill.mock.calls[0]![2].skillMd.bytes.toString()).toBe(`${MD}\nThen rest.`);
  });

  it("refuses no pick among several, a bad job, a bad file, and too many tries", async () => {
    expect((await save(form({ file: TWO, name: "A", description: "d" }))).status).toBe(400);
    expect((await save(form({ text: MD, name: "A", description: "d", jobs: "nope" }))).status).toBe(400);
    expect((await save(form({ text: MD, name: " ", description: "d" }))).status).toBe(400);
    expect(await (await look(form({ file: strToU8("%PDF") }))).json()).toEqual({ error: "wrong_type" });
    expect(await (await look(form({}))).json()).toEqual({ error: "empty" });
    expect((await look(form({ text: MD }, { "content-length": "99999999" }))).status).toBe(413);
    tenant.isRateLimited.mockResolvedValue(true);
    expect((await look(form({ text: MD }))).status).toBe(429);
    untouched();
  });
});

describe("asking Vizzy to adapt one", () => {
  it("passes the version the person is reading, and why there is no draft", async () => {
    expect((await ask(askReq({ version: 2 }), params)).status).toBe(200);
    expect(adapt.adaptSkill).toHaveBeenCalledWith(ctx, ID, 2);
    adapt.adaptSkill.mockResolvedValue({ ok: false, status: 429, error: "adapts_used" });
    const res = await ask(askReq({ version: 2 }), params);
    expect([res.status, await res.json()]).toEqual([429, { error: "adapts_used" }]);
    expect((await ask(askReq({}), params)).status).toBe(400);
  });
});
