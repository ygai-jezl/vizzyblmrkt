import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWorkKey, WORK_KEYS } from "@/lib/tenant";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { HEARTH, LEO, makeWorld, PEOPLE, PRIYA, T0, type World } from "../testing/world";
import { LUMEN_EU, LUMEN_US, NINA, ORG, OTHER_ORG, SAM } from "../testing/fixtures";
import { storedKey } from "../testing/keys";
import { __resetWorkKeyCaches, authenticateWorkKey } from "./auth";
import { listWorkKeys, makeWorkKey, MakeWorkKeyBodySchema, permissionsToMake, reserveKeyDay, revokeWorkKey, type WorkKeyDeps } from "./service";
import { parseWorkKey } from "./token";
import { WORK_KEY_LINES, WORK_KEY_MESSAGES } from "./words";

// Making, listing and revoking Work keys on a made up world (src/lib/work/testing/world.ts):
// Lumen, owned by Nina, with Lumen Notes (United States, Sam a member) and Lumen Europe (Leo an
// admin); Fernhill Plants; Hearth Bakery, a brand on its own (Hal its admin).

let w: World;
let signedIn: { userId: string; at: Date } | null;
let deps: WorkKeyDeps;

const minutesAgo = (m: number) => new Date(Date.parse(T0) - m * 60_000);
const body = (over: Record<string, unknown> = {}) => MakeWorkKeyBodySchema.parse({ name: "Laptop", app: "claude_code", ...over });
const value = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value;
};

beforeEach(() => {
  __resetWorkKeyCaches();
  w = makeWorld();
  signedIn = { userId: NINA, at: minutesAgo(2) };
  deps = { ...w.deps, signedInAt: async () => signedIn };
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("making a key", () => {
  it("needs a sign in in the last 10 minutes, by the same person", async () => {
    const nina = await w.scope(PEOPLE.nina);
    signedIn = { userId: NINA, at: minutesAgo(11) };
    expect(await makeWorkKey(nina, body(), deps)).toEqual({ ok: false, status: 403, error: "sign_in_again", message: WORK_KEY_MESSAGES.sign_in_again });
    signedIn = null;
    expect(await makeWorkKey(nina, body(), deps)).toMatchObject({ ok: false, error: "sign_in_again" });
    signedIn = { userId: SAM, at: minutesAgo(1) };
    expect(await makeWorkKey(nina, body(), deps)).toMatchObject({ ok: false, error: "sign_in_again" });
    expect(w.control.dump(WORK_KEYS)).toHaveLength(0);

    signedIn = { userId: NINA, at: minutesAgo(9) };
    const made = await makeWorkKey(nina, body(), deps);
    expect(made).toMatchObject({ ok: true, status: 201 });
    const { key, record } = value(made);
    const parts = parseWorkKey(key);
    expect(parts?.keyId).toBe(record.id);
    expect(record).toMatchObject({ name: "Laptop", app: "claude_code", access: "read_write", brandId: LUMEN_US, userId: NINA, mine: true, person: "You", state: "live" });
    // 90 days by default, from now.
    expect(record.expiresAt).toBe(new Date(Date.parse(T0) + 90 * 86_400_000).toISOString());
    const stored = await getWorkKey(record.id, w.control);
    expect(stored?.hint).toBe(parts!.secret.slice(-4));
    expect(JSON.stringify(w.control.raw(WORK_KEYS, record.id))).not.toContain(parts!.secret);
    expect(JSON.stringify(record)).not.toContain(stored!.hash);
  });

  it("takes only 30, 90 or 365 days, and an app it knows", () => {
    for (const d of [30, 90, 365]) expect(MakeWorkKeyBodySchema.safeParse({ name: "A", app: "cursor", expiresInDays: d }).success).toBe(true);
    for (const d of [0, 7, 60, 366, "never"]) expect(MakeWorkKeyBodySchema.safeParse({ name: "A", app: "cursor", expiresInDays: d }).success).toBe(false);
    expect(MakeWorkKeyBodySchema.safeParse({ name: "A", app: "vim" }).success).toBe(false);
    expect(MakeWorkKeyBodySchema.safeParse({ name: "A", app: "cursor", brandId: LUMEN_EU }).success).toBe(false);
    expect(MakeWorkKeyBodySchema.safeParse({ name: " ", app: "cursor" }).success).toBe(false);
  });

  it("makes a script's key read only, always", async () => {
    const r = value(await makeWorkKey(await w.scope(PEOPLE.nina), body({ app: "script", access: "read_write" }), deps));
    expect(r.record.access).toBe("read");
  });

  it("records coding sessions on a Claude Code key that writes back, unless turned off, and on no other key", async () => {
    const nina = await w.scope(PEOPLE.nina);
    const made = value(await makeWorkKey(nina, body(), deps));
    expect(made.record).toMatchObject({ records: true, sessions: 0 });
    expect((await getWorkKey(made.record.id, w.control))!).toMatchObject({ sessions: true, transcripts: false });
    expect(value(await makeWorkKey(nina, body({ sessions: false }), deps)).record).toMatchObject({ records: false, sessions: 0 });
    for (const over of [{ app: "cursor" }, { access: "read" }, { app: "script" }]) {
      const r = value(await makeWorkKey(nina, body({ name: "Other", ...over }), deps));
      expect((await getWorkKey(r.record.id, w.control))!.sessions, JSON.stringify(over)).toBe(false);
    }
  });

  it("counts each Claude Code key's sessions on the keys page, and none for other apps", async () => {
    const { key } = await storedKey(w.control, NINA, LUMEN_US);
    const cursor = await storedKey(w.control, NINA, LUMEN_US, { app: "cursor", name: "Desk", sessions: false });
    for (const n of [1, 2]) w.us.seed("work_sessions", `ws_${String.fromCharCode(96 + n).repeat(20)}`, { keyId: key.id, organisationId: ORG });
    const page = value(await listWorkKeys(await w.scope(PEOPLE.nina), deps));
    expect(page.yours.find((k) => k.id === key.id)).toMatchObject({ records: true, sessions: 2 });
    expect(page.yours.find((k) => k.id === cursor.key.id)).toMatchObject({ records: false, sessions: null });
  });

  it("makes keys read only on Free with plans on, and read and write with plans off", async () => {
    w.control.seed("tenants", LUMEN_US, { ...w.control.raw("tenants", LUMEN_US), orgPlan: "free" });
    const nina = await w.scope(PEOPLE.nina);
    vi.stubEnv("PLANS_ENABLED", "true");
    expect(value(await makeWorkKey(nina, body(), deps)).record.access).toBe("read");
    // A Claude Code key made before the brand went to Free records no sessions now, and its row says so.
    const before = await storedKey(w.control, NINA, LUMEN_US);
    expect(before.key).toMatchObject({ app: "claude_code", access: "read_write", sessions: true });
    expect(value(await listWorkKeys(nina, deps)).yours.find((k) => k.id === before.key.id)).toMatchObject({ records: false });
    const page = value(await listWorkKeys(nina, deps));
    expect(page).toMatchObject({ writeBack: false, readOnly: { page: WORK_KEY_LINES.readOnlyPage, dialog: WORK_KEY_LINES.readOnlyPlan }, intro: WORK_KEY_LINES.introReadOnly });
    vi.stubEnv("PLANS_ENABLED", "false");
    expect(value(await makeWorkKey(nina, body(), deps)).record.access).toBe("read_write");
    expect(value(await listWorkKeys(nina, deps))).toMatchObject({ writeBack: true, readOnly: null });
  });

  it("keeps a person to 5 live keys in an organisation, counted from the brands it lists now", async () => {
    const nina = await w.scope(PEOPLE.nina);
    for (const b of [LUMEN_US, LUMEN_US, LUMEN_EU, LUMEN_EU]) await storedKey(w.control, NINA, b);
    // Revoked, expired, or in a brand the organisation no longer lists: none of these counts.
    await storedKey(w.control, NINA, LUMEN_US, { revokedAt: T0, revokedBy: NINA, revokedWhy: "lost", hash: "" });
    await storedKey(w.control, NINA, LUMEN_US, { expiresAt: "2026-11-19T09:00:00.000Z" });
    await storedKey(w.control, NINA, "ten_fernhill");
    expect(value(await makeWorkKey(nina, body(), deps)).record.state).toBe("live");
    expect(await makeWorkKey(nina, body(), deps)).toEqual({ ok: false, status: 409, error: "keys_full_person", message: WORK_KEY_MESSAGES.keys_full_person });
  });

  it("keeps an organisation to 50 live keys", async () => {
    for (let i = 0; i < 50; i += 1) await storedKey(w.control, `uid_p${i}`, i % 2 ? LUMEN_US : LUMEN_EU);
    expect(await makeWorkKey(await w.scope(PEOPLE.nina), body(), deps)).toMatchObject({ ok: false, status: 409, error: "keys_full_organisation" });
    // Fernhill's own count is its own.
    signedIn = { userId: PRIYA, at: minutesAgo(1) };
    expect(await makeWorkKey(await w.scope(PEOPLE.priya), body(), deps)).toMatchObject({ ok: true });
  });

  it("makes the key in the brand the person is in, whatever brand they ask for", async () => {
    signedIn = { userId: LEO, at: minutesAgo(1) };
    const r = value(await makeWorkKey(await w.scope(PEOPLE.leo), body(), deps));
    expect(r.record.brandId).toBe(LUMEN_EU);
  });
});

describe("what a key opens (slice 4)", () => {
  const sitesOn = () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("SITES_MCP_ENABLED", "true");
  };

  it("with the Sites tools off, refuses Sites and Antigravity and stores keys exactly as before", async () => {
    const nina = await w.scope(PEOPLE.nina);
    expect(await makeWorkKey(nina, body({ permissions: ["sites"] }), deps)).toEqual({ ok: false, status: 400, error: "sites_off", message: WORK_KEY_MESSAGES.sites_off });
    expect(await makeWorkKey(nina, body({ permissions: ["work", "sites"] }), deps)).toMatchObject({ ok: false, error: "sites_off" });
    expect(await makeWorkKey(nina, body({ app: "antigravity" }), deps)).toMatchObject({ ok: false, error: "sites_off" });
    expect(w.control.dump(WORK_KEYS)).toHaveLength(0);
    const made = value(await makeWorkKey(nina, body({ permissions: ["work"] }), deps));
    expect(w.control.raw(WORK_KEYS, made.record.id)).not.toHaveProperty("permissions");
    expect(made.record.opens).toEqual(["work"]);
    expect(value(await listWorkKeys(nina, deps)).sites).toBe(false);
  });

  it("with them on, keeps what was ticked: Sites alone for Antigravity unless changed, Work for the rest", async () => {
    sitesOn();
    const nina = await w.scope(PEOPLE.nina);
    const ag = value(await makeWorkKey(nina, body({ name: "Antigravity", app: "antigravity" }), deps));
    expect(ag.record).toMatchObject({ app: "antigravity", appLabel: "Antigravity", opens: ["sites"], opensLabel: "Sites", access: "read_write" });
    expect(w.control.raw(WORK_KEYS, ag.record.id)).toMatchObject({ permissions: ["sites"] });
    const agBoth = value(await makeWorkKey(nina, body({ name: "Antigravity and Work", app: "antigravity", permissions: ["sites", "work"] }), deps));
    expect(agBoth.record).toMatchObject({ opens: ["work", "sites"], opensLabel: "Work and Sites" });
    const cc = value(await makeWorkKey(nina, body({ name: "Laptop" }), deps));
    expect(cc.record.opens).toEqual(["work"]);
    const sitesOnly = value(await makeWorkKey(nina, body({ name: "Pages", app: "cursor", permissions: ["sites", "sites"] }), deps));
    expect(sitesOnly.record).toMatchObject({ opens: ["sites"], opensLabel: "Sites" });
    expect(value(await listWorkKeys(nina, deps)).sites).toBe(true);
  });

  it("needs at least one tick, and records sessions only on a key that opens Work", async () => {
    sitesOn();
    expect(MakeWorkKeyBodySchema.safeParse({ name: "A", app: "cursor", permissions: [] }).success).toBe(false);
    expect(MakeWorkKeyBodySchema.safeParse({ name: "A", app: "cursor", permissions: ["drive"] }).success).toBe(false);
    const nina = await w.scope(PEOPLE.nina);
    const made = value(await makeWorkKey(nina, body({ name: "Pages", permissions: ["sites"] }), deps));
    expect(made.record.records).toBe(false);
    expect(await getWorkKey(made.record.id, w.control)).toMatchObject({ sessions: false, transcripts: false });
  });

  it("records sessions on an Antigravity key with Work ticked, never keeps its transcripts, and records none with Sites alone", async () => {
    sitesOn();
    const nina = await w.scope(PEOPLE.nina);
    const both = value(await makeWorkKey(nina, body({ name: "Antigravity", app: "antigravity", permissions: ["sites", "work"], sessions: true, transcripts: true }), deps));
    expect(w.control.raw(WORK_KEYS, both.record.id)).toMatchObject({ sessions: true, transcripts: false });
    expect(both.record).toMatchObject({ records: true, sessions: 0 });
    const sites = value(await makeWorkKey(nina, body({ name: "Pages", app: "antigravity", sessions: true }), deps));
    expect(w.control.raw(WORK_KEYS, sites.record.id)).toMatchObject({ sessions: false, transcripts: false });
    expect(sites.record.records).toBe(false);
  });

  it("works out what to make before anything is read", () => {
    const opens = (permissions: string[]) => ({ ok: true, permissions });
    expect(permissionsToMake({ app: "antigravity" }, true)).toEqual(opens(["sites"]));
    expect(permissionsToMake({ app: "claude_code" }, true)).toEqual(opens(["work"]));
    expect(permissionsToMake({ app: "claude_code", permissions: ["sites", "work", "sites"] }, true)).toEqual(opens(["work", "sites"]));
    expect(permissionsToMake({ app: "claude_code" }, false)).toEqual(opens(["work"]));
    expect(permissionsToMake({ app: "antigravity", permissions: ["work"] }, false)).toEqual({ ok: false, why: "sites_off" });
    expect(permissionsToMake({ app: "cursor", permissions: ["sites"] }, false)).toEqual({ ok: false, why: "sites_off" });
    // Base44 (Work task 34): Sites and Products, never Work, always Sites; Products on no other key.
    expect(permissionsToMake({ app: "base44" }, true, true)).toEqual(opens(["sites", "products"]));
    expect(permissionsToMake({ app: "base44", permissions: ["work", "products"] }, true, true)).toEqual(opens(["sites", "products"]));
    expect(permissionsToMake({ app: "base44", permissions: ["sites"] }, true, true)).toEqual(opens(["sites"]));
    expect(permissionsToMake({ app: "claude_code", permissions: ["work", "products"] }, true, true)).toEqual(opens(["work"]));
    expect(permissionsToMake({ app: "base44" }, true, false)).toEqual({ ok: false, why: "base44_off" });
    expect(permissionsToMake({ app: "base44" }, false, true)).toEqual({ ok: false, why: "sites_off" });
    // Ticks none of what its app may open: said plainly, never a key that opens nothing.
    expect(permissionsToMake({ app: "cursor", permissions: ["products"] }, true, true)).toEqual({ ok: false, why: "opens_not_for_app" });
    expect(permissionsToMake({ app: "base44", permissions: ["work"] }, true, true)).toEqual({ ok: false, why: "opens_not_for_app" });
    // Lovable (Work task 85): the same, by its own switch alone. Neither builder's switch makes the other's key.
    const lovable = (permissions?: ("work" | "sites" | "products")[], on = true, sites = true) => permissionsToMake({ app: "lovable", permissions }, sites, !on, false, on);
    expect(lovable()).toEqual(opens(["sites", "products"]));
    expect(lovable(["work", "products"])).toEqual(opens(["sites", "products"]));
    expect(lovable(["sites"])).toEqual(opens(["sites"]));
    expect(lovable(undefined, false)).toEqual({ ok: false, why: "lovable_off" });
    expect(lovable(undefined, true, false)).toEqual({ ok: false, why: "sites_off" });
    expect(lovable(["work"])).toEqual({ ok: false, why: "opens_not_for_app" });
    expect(permissionsToMake({ app: "base44" }, true, false, false, true)).toEqual({ ok: false, why: "base44_off" });
    expect(permissionsToMake({ app: "cursor", permissions: ["products"] }, true, true, true, true)).toEqual({ ok: false, why: "opens_not_for_app" });
  });
});

describe("a VS Code key (website builder 8)", () => {
  const sitesOn = () => {
    for (const v of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "SITES_EDITOR_DOOR_ENABLED"]) vi.stubEnv(v, "true");
  };

  it("is refused while SITES_MORE_EDITORS_ENABLED is off, and stores nothing", async () => {
    sitesOn();
    const nina = await w.scope(PEOPLE.nina);
    expect(await makeWorkKey(nina, body({ name: "VS Code", app: "vscode" }), deps)).toEqual({ ok: false, status: 400, error: "vscode_off", message: WORK_KEY_MESSAGES.vscode_off });
    expect(w.control.dump(WORK_KEYS)).toHaveLength(0);
    expect(value(await listWorkKeys(nina, deps)).moreEditors).toBe(false);
    expect(permissionsToMake({ app: "vscode" }, true, true, false)).toEqual({ ok: false, why: "vscode_off" });
  });

  it("opens Work, Sites or both while it's on, records no coding sessions, and leaves other keys as before", async () => {
    sitesOn();
    vi.stubEnv("SITES_MORE_EDITORS_ENABLED", "true");
    const nina = await w.scope(PEOPLE.nina);
    expect(value(await listWorkKeys(nina, deps)).moreEditors).toBe(true);
    const work = value(await makeWorkKey(nina, body({ name: "VS Code", app: "vscode", sessions: true }), deps));
    expect(work.record).toMatchObject({ app: "vscode", appLabel: "VS Code", opens: ["work"], records: false });
    const both = value(await makeWorkKey(nina, body({ name: "VS Code both", app: "vscode", permissions: ["work", "sites"] }), deps));
    expect(both.record.opens).toEqual(["work", "sites"]);
    expect(w.control.raw(WORK_KEYS, both.record.id)).toMatchObject({ app: "vscode", sessions: false, transcripts: false });
    expect(permissionsToMake({ app: "vscode", permissions: ["sites"] }, true, false, true)).toEqual({ ok: true, permissions: ["sites"] });
    expect(permissionsToMake({ app: "vscode", permissions: ["products"] }, true, true, true)).toEqual({ ok: false, why: "opens_not_for_app" });
    // Another app's key is made as before.
    expect(value(await makeWorkKey(nina, body({ name: "Cursor", app: "cursor" }), deps)).record).toMatchObject({ app: "cursor", appLabel: "Cursor", opens: ["work"] });
  });
});

describe("a Lovable key (Work task 85)", () => {
  const allOn = () => {
    for (const v of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "API_V2_ENABLED", "LOVABLE_CONNECT_ENABLED", "LOVABLE_MCP_ENABLED"]) vi.stubEnv(v, "true");
  };

  it("is refused while YouGrow inside Lovable's AI is off, whatever Base44's switch says, and stores nothing", async () => {
    allOn();
    for (const v of ["BASE44_CONNECT_ENABLED", "BASE44_MCP_ENABLED"]) vi.stubEnv(v, "true");
    vi.stubEnv("LOVABLE_MCP_ENABLED", "");
    const nina = await w.scope(PEOPLE.nina);
    expect(await makeWorkKey(nina, body({ name: "Lovable", app: "lovable" }), deps)).toEqual({ ok: false, status: 400, error: "lovable_off", message: WORK_KEY_MESSAGES.lovable_off });
    expect(w.control.dump(WORK_KEYS)).toHaveLength(0);
    expect(value(await listWorkKeys(nina, deps)).lovable).toBe(false);
  });

  it("opens Sites and Products, never Work, records no coding sessions, and needs no app to sign in", async () => {
    allOn();
    const nina = await w.scope(PEOPLE.nina);
    const made = value(await makeWorkKey(nina, body({ name: "Lovable", app: "lovable", permissions: ["work", "sites", "products"], sessions: true, transcripts: true }), deps));
    expect(made.record).toMatchObject({ app: "lovable", appLabel: "Lovable", opens: ["sites", "products"], opensLabel: "Sites and Products", records: false });
    expect(w.control.raw(WORK_KEYS, made.record.id)).toMatchObject({ app: "lovable", permissions: ["sites", "products"], sessions: false, transcripts: false });
    expect(w.control.raw(WORK_KEYS, made.record.id)).not.toHaveProperty("signIn");
    expect(value(await listWorkKeys(nina, deps))).toMatchObject({ lovable: true, base44: false });
  });
});

describe("a Base44 key (Work task 34)", () => {
  const allOn = () => {
    for (const v of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "BASE44_MCP_ENABLED"]) vi.stubEnv(v, "true");
  };

  it("is refused while YouGrow inside Base44's AI is off, and stores nothing", async () => {
    for (const v of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED"]) vi.stubEnv(v, "true");
    const nina = await w.scope(PEOPLE.nina);
    expect(await makeWorkKey(nina, body({ name: "Base44", app: "base44" }), deps)).toEqual({ ok: false, status: 400, error: "base44_off", message: WORK_KEY_MESSAGES.base44_off });
    expect(w.control.dump(WORK_KEYS)).toHaveLength(0);
    expect(value(await listWorkKeys(nina, deps)).base44).toBe(false);
  });

  it("opens Sites and Products, never Work, and records no coding sessions", async () => {
    allOn();
    const nina = await w.scope(PEOPLE.nina);
    const made = value(await makeWorkKey(nina, body({ name: "Base44", app: "base44", permissions: ["work", "sites", "products"], sessions: true, transcripts: true }), deps));
    expect(made.record).toMatchObject({ app: "base44", appLabel: "Base44", opens: ["sites", "products"], opensLabel: "Sites and Products", records: false });
    expect(w.control.raw(WORK_KEYS, made.record.id)).toMatchObject({ permissions: ["sites", "products"], sessions: false, transcripts: false });
    expect(value(await listWorkKeys(nina, deps)).base44).toBe(true);
  });

  it("says plainly when what was ticked isn't for that app, and stores nothing", async () => {
    allOn();
    const nina = await w.scope(PEOPLE.nina);
    expect(await makeWorkKey(nina, body({ name: "Cursor", app: "cursor", permissions: ["products"] }), deps)).toEqual({ ok: false, status: 400, error: "opens_not_for_app", message: WORK_KEY_MESSAGES.opens_not_for_app });
    expect(w.control.dump(WORK_KEYS)).toHaveLength(0);
  });
});

describe("who sees which key", () => {
  async function lumenKeys() {
    return {
      ninaUs: await storedKey(w.control, NINA, LUMEN_US, { name: "Laptop" }),
      ninaEu: await storedKey(w.control, NINA, LUMEN_EU, { name: "Weekly report", app: "script", access: "read" }),
      sam: await storedKey(w.control, SAM, LUMEN_US, { name: "Desk", app: "cursor", access: "read" }),
      leo: await storedKey(w.control, LEO, LUMEN_EU, { name: "Build box" }),
    };
  }

  it("shows an owner their own keys, then everyone's in the organisation", async () => {
    const k = await lumenKeys();
    const page = value(await listWorkKeys(await w.scope(PEOPLE.nina), deps));
    expect(page.yours.map((v) => v.id).sort()).toEqual([k.ninaUs.key.id, k.ninaEu.key.id].sort());
    expect(page.everyone).toMatchObject({ scope: "organisation", leavers: "When someone leaves, revoke their keys here.", otherBrands: null });
    expect(page.everyone!.keys.map((v) => v.id).sort()).toEqual([k.sam.key.id, k.leo.key.id].sort());
    expect(page.everyone!.keys.find((v) => v.id === k.sam.key.id)).toMatchObject({ person: "sam", brandName: "Lumen Notes", appLabel: "Cursor", accessLabel: "Read only", canRevoke: true, mine: false });
    expect(page.sees).toBe("This key sees every task in Lumen, across Lumen Notes and Lumen Europe, as you do.");
    expect(page.waits).toBe("Its suggestions and drafted decisions wait in Review when you're in Lumen Notes.");
  });

  it("shows a brand's admin every key made in that brand, and says whose the others are", async () => {
    const k = await lumenKeys();
    const page = value(await listWorkKeys(await w.scope(PEOPLE.leo), deps));
    expect(page.yours.map((v) => v.id)).toEqual([k.leo.key.id]);
    expect(page.everyone).toMatchObject({ scope: "brand", otherBrands: "Keys made in Lumen Notes are for its admins and for Lumen's owners." });
    expect(page.everyone!.keys.map((v) => v.id)).toEqual([k.ninaEu.key.id]);
    expect(page.sees).toBe("Your keys see Lumen Europe tasks only, as you do.");
  });

  it("shows a member only their own keys, with no one else's", async () => {
    const k = await lumenKeys();
    const page = value(await listWorkKeys(await w.scope(PEOPLE.sam), deps));
    expect(page.yours.map((v) => v.id)).toEqual([k.sam.key.id]);
    expect(page.everyone).toBeNull();
    expect(JSON.stringify(page)).not.toContain(k.ninaUs.key.id);
  });

  it("gives a brand on its own its admin's view of every key made in it", async () => {
    const other = await storedKey(w.control, "uid_tom", HEARTH);
    w.control.seed("tenant_users", `uid_tom_${HEARTH}`, { userId: "uid_tom", tenantId: HEARTH, role: "member", joinedAt: T0 });
    const page = value(await listWorkKeys(await w.scope(PEOPLE.hal), deps));
    expect(page.everyone).toMatchObject({ scope: "brand", otherBrands: null });
    expect(page.everyone!.keys.map((v) => v.id)).toEqual([other.key.id]);
    expect(page.sees).toBe("This key sees every task in Hearth Bakery, as you do.");
  });

  it("never holds a hash, a secret or a key", async () => {
    const k = await lumenKeys();
    const text = JSON.stringify(value(await listWorkKeys(await w.scope(PEOPLE.nina), deps)));
    for (const x of Object.values(k)) {
      expect(text).not.toContain(x.key.hash);
      expect(text).not.toContain(parseWorkKey(x.token)!.secret);
    }
    expect(text).not.toMatch(/"hash"/);
  });

  it("names a key's state: about to expire, expired, revoked in the last 30 days, and stopped once its person left", async () => {
    const soon = await storedKey(w.control, NINA, LUMEN_US, { expiresAt: "2026-11-26T09:00:00.000Z" });
    const gone = await storedKey(w.control, NINA, LUMEN_US, { expiresAt: "2026-11-19T09:00:00.000Z" });
    const revoked = await storedKey(w.control, NINA, LUMEN_US, { revokedAt: "2026-11-12T09:00:00.000Z", revokedBy: NINA, revokedWhy: "lost", hash: "" });
    const longAgo = await storedKey(w.control, NINA, LUMEN_US, { revokedAt: "2026-10-01T09:00:00.000Z", revokedBy: NINA, revokedWhy: "replaced", hash: "" });
    const leaver = await storedKey(w.control, "uid_left", LUMEN_US);
    const page = value(await listWorkKeys(await w.scope(PEOPLE.nina), deps));
    const byId = new Map([...page.yours, ...page.everyone!.keys].map((v) => [v.id, v]));
    expect(byId.get(soon.key.id)).toMatchObject({ state: "expiring", expiresDay: "2026-11-26", canRevoke: true });
    expect(byId.get(gone.key.id)).toMatchObject({ state: "expired" });
    expect(byId.get(revoked.key.id)).toMatchObject({ state: "revoked", revokedBy: "You", revokedWhyLabel: "Lost or leaked", canRevoke: false });
    expect(byId.has(longAgo.key.id)).toBe(false);
    expect(byId.get(leaver.key.id)).toMatchObject({ state: "stopped", person: "Former team member", stopped: "Stopped: its person isn't on Lumen Notes's team now." });
  });
});

describe("revoking a key", () => {
  it("lets the person, the brand's admin and the owners revoke, and anyone else finds no key", async () => {
    const ninaEu = await storedKey(w.control, NINA, LUMEN_EU);
    const sam = await storedKey(w.control, SAM, LUMEN_US);
    const sam2 = await storedKey(w.control, SAM, LUMEN_US);
    const samScope = await w.scope(PEOPLE.sam);
    const leoScope = await w.scope(PEOPLE.leo);
    // A member can't revoke another's key, and isn't told it exists.
    expect(await revokeWorkKey(samScope, ninaEu.key.id, "lost", deps)).toEqual({ ok: false, status: 404, error: "key_missing", message: WORK_KEY_MESSAGES.key_missing });
    // An admin of Lumen Europe, not of Lumen Notes.
    expect(await revokeWorkKey(leoScope, sam.key.id, "lost", deps)).toMatchObject({ ok: false, error: "key_missing" });
    expect(value(await revokeWorkKey(leoScope, ninaEu.key.id, "not_needed", deps))).toMatchObject({ state: "revoked", revokedWhy: "not_needed", canRevoke: false });
    expect(value(await revokeWorkKey(samScope, sam.key.id, "replaced", deps))).toMatchObject({ state: "revoked", revokedBy: "You" });
    expect(value(await revokeWorkKey(await w.scope(PEOPLE.nina), sam2.key.id, "left_team", deps))).toMatchObject({ state: "revoked", revokedWhy: "left_team" });
    expect(await getWorkKey(sam2.key.id, w.control)).toMatchObject({ hash: "", revokedBy: NINA, revokedAt: T0 });
    expect(await revokeWorkKey(samScope, "wk_nope", "lost", deps)).toMatchObject({ error: "key_missing" });
  });

  it("stops the key here at once: the next call hears it was revoked", async () => {
    const k = await storedKey(w.control, NINA, LUMEN_US);
    const auth = { controlDb: w.control, now: () => w.deps.now!(), account: async () => ({ disabled: false, tenantId: null, role: null }) };
    expect(await authenticateWorkKey(k.header, auth)).toMatchObject({ ok: true });
    value(await revokeWorkKey(await w.scope(PEOPLE.nina), k.key.id, "lost", deps));
    expect(await authenticateWorkKey(k.header, auth)).toMatchObject({ ok: false, status: 401, error: "key_revoked" });
  });

  it("after a brand move, the new organisation's owners see and revoke its keys and the old one's don't, with no key changed", async () => {
    const leo = await storedKey(w.control, LEO, LUMEN_EU);
    const nina = await w.scope(PEOPLE.nina);
    expect(value(await listWorkKeys(nina, deps)).everyone!.keys.map((v) => v.id)).toContain(leo.key.id);
    // Lumen Europe moves into Fernhill's organisation, which Priya owns.
    w.control.seed("tenants", LUMEN_EU, { ...w.control.raw("tenants", LUMEN_EU), organisationId: OTHER_ORG });
    w.control.seed("organisations", OTHER_ORG, { ...w.control.raw("organisations", OTHER_ORG), brandIds: ["ten_fernhill", LUMEN_EU], ownerIds: [PRIYA] });
    w.control.seed("organisations", ORG, { ...w.control.raw("organisations", ORG), brandIds: [LUMEN_US] });
    expect(await getWorkKey(leo.key.id, w.control)).toEqual(leo.key);
    const ninaAfter = await w.scope(PEOPLE.nina);
    expect(value(await listWorkKeys(ninaAfter, deps)).everyone!.keys.map((v) => v.id)).not.toContain(leo.key.id);
    expect(await revokeWorkKey(ninaAfter, leo.key.id, "lost", deps)).toMatchObject({ ok: false, error: "key_missing" });
    const priya = await w.scope(PEOPLE.priya);
    expect(value(await listWorkKeys(priya, deps)).everyone!.keys.map((v) => v.id)).toContain(leo.key.id);
    expect(value(await revokeWorkKey(priya, leo.key.id, "left_team", deps))).toMatchObject({ state: "revoked" });
  });
});

describe("a key's day caps", () => {
  it("count on the key's brand's day", async () => {
    const k = await storedKey(w.control, NINA, LUMEN_US);
    // 03:00 in London is still the 19th in New York.
    w.at("2026-11-20T03:00:00.000Z");
    expect(await reserveKeyDay(k.key, "plans", "America/New_York", { controlDb: w.control, now: w.deps.now })).toEqual({ ok: true, used: 1 });
    expect((await getWorkKey(k.key.id, w.control))?.today?.day).toBe("2026-11-19");
  });
});

describe("the keys page's words", () => {
  it("keep the house style", () => {
    const lines = [...Object.values(WORK_KEY_MESSAGES), ...Object.values(WORK_KEY_LINES)];
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

