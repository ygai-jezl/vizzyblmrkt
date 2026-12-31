import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { SkillFileStore } from "@/lib/tenant/brandSkillStore";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";

const plans = vi.hoisted(() => ({ brandCanUse: vi.fn(async (_ctx: unknown, _feature: string, _load: (id: string) => Promise<unknown>) => true) }));
vi.mock("@/lib/plans/brandAccess", () => plans);
const registry = vi.hoisted(() => ({ getTenantById: vi.fn() }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), ...registry }));

const { mintCanvasContextOrNull } = await import("@/lib/canvas/auth");
const { readPackage } = await import("./import");
const { createSkill, importSkill, saveSkill, turnOff, turnOn } = await import("./store");
const { agentListSkills, agentLoadSkill, agentReadFile, skillsRevFor } = await import("./vizzy");
const { keepSkillUses, markNotForThis, noteSkillsLoaded } = await import("./uses");
const list = await import("@/app/api/agent/brand-skills/route");
const file = await import("@/app/api/agent/brand-skills/file/route");

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a" };
const B: TenantContext = { ...A, tenantId: "ten_B", userId: "usr_b" };
const admin = { admin: true };
const HIDDEN = "\u200b\u{e0041}";

let db: FakeFirestore;
let deps: { db: FakeFirestore; files: SkillFileStore };
beforeEach(() => {
  vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "s".repeat(40));
  plans.brandCanUse.mockReset().mockResolvedValue(true);
  db = new FakeFirestore();
  const kept = new Map<string, Buffer>();
  deps = {
    db,
    files: {
      ready: () => true,
      put: async (t, s, h, b) => void kept.set(`${t}/${s}/${h}`, b),
      read: async (t, s, h) => {
        const b = kept.get(`${t}/${s}/${h}`);
        if (!b) throw new Error("gone");
        return b;
      },
      removeAll: async () => undefined,
    },
  };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const make = async (name: string, instructions = "Say the date first.", on = true, ctx = A) => {
  const r = await createSkill(ctx, { name, description: `Use when ${name}`, jobs: [], instructions }, admin, deps);
  if (!r.ok) throw new Error(r.error);
  if (on) await turnOn(ctx, r.value.id, 1, deps);
  return r.value.id;
};
const bring = async (files: Record<string, string>) => {
  const pkg = {
    dir: "recap",
    skillMd: { path: "SKILL.md", bytes: Buffer.from("---\nname: recap\ndescription: Use after a market\n---\nRead notes.md.") },
    files: Object.entries(files).map(([path, v]) => ({ path, bytes: Buffer.from(v) })),
  };
  const read = readPackage(pkg);
  if (!read.ok) throw new Error(read.error);
  const r = await importSkill(A, read.skill, pkg, { name: "recap", description: "Use after a market", jobs: [] }, admin, deps);
  if (!r.ok) throw new Error(r.error);
  await turnOn(A, r.value.id, 1, deps);
  return r.value.id;
};
const names = async (ctx = A) => ((await agentListSkills(ctx, deps)).body.skills as Array<{ name: string }>).map((s) => s.name);

describe("what Vizzy is told is on", () => {
  it("lists only the skills that are on, in the version that is on, and only this brand's", async () => {
    const id = await make("Restock post");
    await make("A draft", "x", false);
    await make("Theirs", "x", true, B);
    await saveSkill(A, id, { name: "Renamed", description: "y", jobs: [], instructions: "z" }, 1, admin, deps);
    expect(await names()).toEqual(["Restock post"]);
    expect((await agentLoadSkill(A, "restock  POST", deps)).body).toMatchObject({ skill: { id, version: 1 }, instructions: "Say the date first." });
    expect(await names(B)).toEqual(["Theirs"]);
  });

  it("changes the rev when one is turned on, changed or off, and sends none with the switch off", async () => {
    expect(await skillsRevFor(A, deps)).toBe("");
    const id = await make("One");
    const first = await skillsRevFor(A, deps);
    expect(first).toMatch(/^[0-9a-f]{12}$/);
    await saveSkill(A, id, { name: "One", description: "y", jobs: [], instructions: "z" }, 1, admin, deps);
    expect(await skillsRevFor(A, deps)).toBe(first);
    expect((await agentListSkills(A, deps)).body.rev).toBe(first);
    await turnOn(A, id, 2, deps);
    expect(await skillsRevFor(A, deps)).not.toBe(first);
    await turnOff(A, id, deps);
    expect(await skillsRevFor(A, deps)).toBe("");
    vi.stubEnv("BRAND_SKILLS_ENABLED", "");
    expect(await skillsRevFor(A, deps)).toBeUndefined();
  });

  it("names the jobs whose writers read skills themselves only while they do, and Vizzy reads the list again when that changes", async () => {
    await make("One");
    const before = await skillsRevFor(A, deps);
    expect((await agentListSkills(A, deps)).body).not.toHaveProperty("writers");
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "true");
    const { body } = await agentListSkills(A, deps);
    expect(body.writers).toEqual(["articles", "posts", "newsletters", "emails", "investors"]);
    expect(body.rev).toBe(await skillsRevFor(A, deps));
    expect(body.rev).not.toBe(before);
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "false");
    expect(await skillsRevFor(A, deps)).toBe(before);
    // A brand with no skill on hears nothing of writers.
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "true");
    expect(await skillsRevFor(B, deps)).toBe("");
  });

  it("says when it couldn't read them, and nothing for a brand without skills", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // As brandCanUse does for a feature kept for granted brands: a failed read answers no.
    registry.getTenantById.mockRejectedValue(new Error("down"));
    const held = async (_c: unknown, _f: string, load: (id: string) => Promise<unknown>) => !!(await load("ten_A").catch(() => null));
    plans.brandCanUse.mockImplementation(held);
    expect(await skillsRevFor(A, deps)).toBe("x");
    const res = await list.GET(new Request("http://localhost/api/agent/brand-skills", { headers: { "x-canvas-context": mintCanvasContextOrNull(A)! } }));
    expect([res.status, await res.json()]).toEqual([502, { error: "unread" }]);
    vi.useFakeTimers();
    registry.getTenantById.mockReturnValue(new Promise(() => undefined));
    const slow = skillsRevFor(A, deps);
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    expect(await slow).toBe("x");
    plans.brandCanUse.mockResolvedValue(false);
    await make("One");
    expect(await skillsRevFor(A, deps)).toBe("");
  });
});

describe("reading one", () => {
  it("never gives another brand's skill or file, by id or by hash", async () => {
    const id = await bring({ "notes.md": "Ours" });
    expect((await agentLoadSkill(B, id, deps)).status).toBe(404);
    expect((await agentReadFile(B, id, "notes.md", 0, deps)).status).toBe(404);
    expect((await agentReadFile(A, id, "notes.md", 0, deps)).body).toMatchObject({ text: "Ours" });
  });

  it("never gives a draft, one that was turned off, a script or characters nobody can see", async () => {
    const draft = await make("A draft", "x", false);
    expect((await agentLoadSkill(A, draft, deps)).body).toMatchObject({ error: "not_on" });
    const id = await bring({ "notes.md": `Hi${HIDDEN} there`, "run.py": "print(1)" });
    expect((await agentLoadSkill(A, id, deps)).body).toMatchObject({ files: ["notes.md"], scripts: ["run.py"] });
    expect((await agentReadFile(A, id, "notes.md", 0, deps)).body.text).toBe("Hi there");
    const script = await agentReadFile(A, id, "run.py", 0, deps);
    expect(script).toMatchObject({ status: 404, body: { error: "script", files: ["notes.md"] } });
    expect(JSON.stringify(script)).not.toContain("print");
    expect((await agentReadFile(A, id, "../notes.md", 0, deps)).body.error).toBe("no_file");
    const shown = await make("Plain", `Go${HIDDEN} now`);
    expect((await agentLoadSkill(A, shown, deps)).body.instructions).toBe("Go now");
    await turnOff(A, id, deps);
    expect((await agentReadFile(A, id, "notes.md", 0, deps)).status).toBe(404);
  });

  it("never cuts a character in two, or passes on half of one", async () => {
    const id = await bring({ "notes.md": "a".repeat(59_999) + "🌱end" });
    const first = (await agentReadFile(A, id, "notes.md", 0, deps)).body;
    expect(first).toMatchObject({ text: "a".repeat(59_999), next: 59_999 });
    expect((await agentReadFile(A, id, "notes.md", 59_999, deps)).body.text).toBe("🌱end");
    expect((await agentReadFile(A, id, "notes.md", 60_000, deps)).body.text).toBe("🌱end");
    const half = await make("Half \ud83c", "Go \ud83c now");
    expect((await agentLoadSkill(A, half, deps)).body).toMatchObject({ skill: { name: "Half " }, instructions: "Go  now" });
  });

  it("gives a file's path without characters nobody can see, and finds it by that", async () => {
    const id = await bring({ "no\u{e0148}tes.md": "Ours" });
    expect((await agentLoadSkill(A, id, deps)).body.files).toEqual(["notes.md"]);
    expect((await agentReadFile(A, id, "notes.md", 0, deps)).body).toMatchObject({ path: "notes.md", text: "Ours" });
  });

  it("gives a long file in pieces, and asks which when two share a name", async () => {
    const id = await bring({ "notes.md": "a".repeat(60_000) + "end" });
    expect((await agentReadFile(A, id, "notes.md", 0, deps)).body.next).toBe(60_000);
    expect((await agentReadFile(A, id, "notes.md", 60_000, deps)).body).toEqual(expect.objectContaining({ text: "end" }));
    await make("Twin");
    await make("Twin");
    const both = await agentLoadSkill(A, "twin", deps);
    expect(both).toMatchObject({ status: 409, body: { error: "same_name" } });
    expect(both.body.skills).toHaveLength(2);
  });
});

describe("the routes Vizzy's tools call", () => {
  const get = (route: typeof list, token: string | null, q = "") => route.GET(new Request(`http://localhost/api/agent/brand-skills${q}`, { headers: token ? { "x-canvas-context": token } : {} }));

  it("answer off with the switch off or for a brand without it, and need the signed token", async () => {
    const token = mintCanvasContextOrNull(A);
    expect(token).toBeTruthy();
    for (const route of [list, file]) {
      expect((await get(route, null)).status).toBe(401);
      expect((await get(route, `${token}x`)).status).toBe(401);
      plans.brandCanUse.mockResolvedValueOnce(false);
      expect((await get(route, token)).status).toBe(503);
      vi.stubEnv("BRAND_SKILLS_ENABLED", "");
      const off = await get(route, token, "?skill=x");
      expect([off.status, await off.json()]).toEqual([503, { error: "unavailable" }]);
      vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
    }
  });
});

describe("which skills an answer used", () => {
  const reply = (response: unknown, name = "load_brand_skill") => ({ content: { parts: [{ function_response: { name, response } }] } });
  const loaded = (...events: unknown[]) => {
    const into = new Map<string, number>();
    for (const e of events) noteSkillsLoaded(e, into);
    return into;
  };

  it("counts only skills that were read, once each", () => {
    const ok = { status: "success", skill: { id: "bs_1", version: 2 } };
    expect([...loaded(reply(ok), reply(ok), reply({ status: "error", skill: { id: "bs_2", version: 1 } }), reply(ok, "get_usage"), null, { content: { parts: [null, { text: "hi" }] } })]).toEqual([["bs_1", 2]]);
  });

  it("keeps a row with no words and no person, named from our own record", async () => {
    const id = await make("Restock post");
    const now = new Date("2026-12-24T10:00:00Z");
    const used = await keepSkillUses(A, new Map([[id, 1], ["bs_made_up", 1]]), { ms: 1200.4, tokens: 900 }, { ...deps, now: () => now });
    expect(used).toEqual([{ skillId: id, name: "Restock post", useId: expect.stringMatching(/^bsu_[a-f0-9]{32}$/) }]);
    const row = (await forTenant(A, db).brandSkillUses.getById(used[0]!.useId!))!;
    expect(row).toMatchObject({ tenantId: "ten_A", skillId: id, version: 1, ms: 1200, tokens: 900, notForThis: false });
    expect(JSON.stringify(row)).not.toMatch(/Restock|usr_/);
    // No end date, so no time to live can take it (ADR-0050).
    expect(row).not.toHaveProperty("ttlAt");
  });

  it("takes Not for this only within the brand and on that skill", async () => {
    const id = await make("One");
    const [use] = await keepSkillUses(A, new Map([[id, 1]]), { ms: 1, tokens: 1 }, deps);
    expect((await markNotForThis(B, id, use!.useId!, deps)).ok).toBe(false);
    expect((await markNotForThis(A, "bs_other", use!.useId!, deps)).ok).toBe(false);
    expect((await markNotForThis(A, id, use!.useId!, deps)).ok).toBe(true);
    expect(await forTenant(A, db).brandSkillUses.getById(use!.useId!)).toMatchObject({ notForThis: true });
  });
});
