import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setStopped } from "@/lib/tenant/testing/brand";
import { LEO, makeWorld, PEOPLE, type World } from "../testing/world";
import { LUMEN_EU, LUMEN_US, NINA, SAM } from "../testing/fixtures";
import { storedKey } from "../testing/keys";
import { __resetWorkKeyCaches } from "./auth";
import { keysScreen } from "./screen";
import { KEY_CAN_RULES_WORDS, KEY_CAN_WORDS } from "./screenWords";
import type { WorkKeyDeps } from "./service";
import { WORK_KEY_LINES } from "./words";

// The Work keys page's data (K's Work slice, plan section 9, screen 1) on a made up world: Lumen,
// owned by Nina, with Lumen Notes (United States, Sam a member) and Lumen Europe (Leo an admin);
// Fernhill Plants, one brand.

const NOW = "2026-11-26T15:00:00.000Z";
const HOST = "https://app.lumen.example";
let w: World;
let signedIn: { userId: string; at: Date } | null;
let deps: WorkKeyDeps;
const minutesAgo = (m: number) => new Date(Date.parse(NOW) - m * 60_000);
const iso = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();
const DAY = 86_400_000;

beforeEach(() => {
  __resetWorkKeyCaches();
  w = makeWorld(NOW);
  signedIn = { userId: NINA, at: minutesAgo(2) };
  deps = { ...w.deps, signedInAt: async () => signedIn };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("an owner's keys page", () => {
  it("shows their own keys, then everyone's keys in the organisation, each in words", async () => {
    await storedKey(w.control, NINA, LUMEN_US, { name: "Laptop", createdAt: iso(-5 * DAY), lastUsedAt: iso(-2 * 60_000), lastTool: "save_plan", expiresAt: "2027-02-24T15:00:00.000Z" });
    await storedKey(w.control, NINA, LUMEN_US, { name: "Weekly report", app: "script", access: "read", createdAt: iso(-4 * DAY), lastUsedAt: iso(-3 * DAY), lastTool: "list_tasks", expiresAt: iso(6 * DAY) });
    await storedKey(w.control, NINA, LUMEN_US, { name: "Old laptop", createdAt: iso(-60 * DAY), revokedAt: "2026-11-12T15:00:00.000Z", revokedBy: NINA, revokedWhy: "lost", hash: "" });
    await storedKey(w.control, SAM, LUMEN_US, { name: "Desk", app: "cursor", access: "read", createdAt: iso(-10 * DAY), lastUsedAt: iso(-DAY), lastTool: "get_task" });
    await storedKey(w.control, LEO, LUMEN_EU, { name: "Build box", createdAt: iso(-2 * DAY), lastUsedAt: iso(-20 * 60_000), lastTool: "ask_plan_approval" });
    const s = await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps);

    expect(s.yours.map((k) => [k.title, k.meta, k.used, k.tool, k.state, k.tone, k.canRevoke])).toEqual([
      ["“Weekly report”", "A script · Read only · Lumen Notes", "last used 3 days ago", "list_tasks", "expires in 6 days", "amber", true],
      ["“Laptop”", "Claude Code · Read and write back · Lumen Notes", "last used 2 minutes ago", "save_plan", "expires 24 Feb 2027", "neutral", true],
      ["“Old laptop”", "Claude Code · Read and write back · Lumen Notes", "not used yet", null, "revoked 12 Nov by you, Lost or leaked", "neutral", false],
    ]);
    expect(s.everyone?.title).toBe("Everyone's keys in Lumen");
    expect(s.everyone?.rows.map((k) => [k.title, k.meta, k.used, k.canRevoke, k.revokeTitle])).toEqual([
      ["leo's “Build box”", "Claude Code · Read and write back · Lumen Europe", "last used 20 minutes ago", true, "Revoke leo's “Build box”?"],
      ["sam's “Desk”", "Cursor · Read only · Lumen Notes", "last used yesterday", true, "Revoke sam's “Desk”?"],
    ]);
    expect(s.page.everyone).toEqual({ scope: "organisation", leavers: WORK_KEY_LINES.leavers, otherBrands: null });
    expect(s.page.sees).toBe("This key sees every task in Lumen, across Lumen Notes and Lumen Europe, as you do.");
    expect(s.page.waits).toBe("Its suggestions and drafted decisions wait in Review when you're in Lumen Notes.");
    expect(s.view).toBe("organisation");
    expect(s.urls).toEqual({ mcp: `${HOST}/api/mcp/work`, rest: `${HOST}/api/v2/work` });
    expect(s.can).toEqual([KEY_CAN_WORDS.read, ...KEY_CAN_WORDS.write]);
    // While brands keep rules for their coding agents, a key may suggest one and never keeps one.
    vi.stubEnv("WORK_RULES_ENABLED", "true");
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    const ruled = await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps);
    expect(ruled.can).toEqual([...s.can, KEY_CAN_RULES_WORDS.write]);
    expect(ruled.never).toEqual([...s.never, KEY_CAN_RULES_WORDS.never]);
    // No hash and no key reaches the page: only the secret's last 4 characters.
    const all = JSON.stringify(s);
    expect(all).not.toMatch(/[0-9a-f]{64}/);
    expect(all).not.toMatch(/ygw_[a-z2-7]{20}_/);
  });

  it("says which brand each key was made in while only one of its brands is open", async () => {
    await storedKey(w.control, NINA, LUMEN_US, { name: "Laptop" });
    await storedKey(w.control, NINA, LUMEN_EU, { name: "Old desk" });
    setStopped(w.control, LUMEN_EU, true);
    const s = await keysScreen(await w.scope(PEOPLE.nina), { origin: HOST }, deps);
    expect(s.yours.map((k) => [k.title, k.meta.split(" · ").at(-1)]).sort()).toEqual([
      ["“Laptop”", "Lumen Notes"],
      ["“Old desk”", "Lumen Europe"],
    ]);
  });

  it("says when the sign in is fresh enough to make a key, and only for this person's own", async () => {
    const nina = await w.scope(PEOPLE.nina);
    expect((await keysScreen(nina, { origin: HOST }, deps)).freshUntil).toBe("2026-11-26T15:08:00.000Z");
    signedIn = { userId: NINA, at: minutesAgo(11) };
    expect((await keysScreen(nina, { origin: HOST }, deps)).freshUntil).toBeNull();
    signedIn = { userId: SAM, at: minutesAgo(1) };
    expect((await keysScreen(nina, { origin: HOST }, deps)).freshUntil).toBeNull();
    signedIn = null;
    expect((await keysScreen(nina, { origin: HOST }, deps)).freshUntil).toBeNull();
  });
});

describe("an admin's and a member's", () => {
  it("shows a brand's admin every key made in their brand, and whose the other brands' are", async () => {
    await storedKey(w.control, NINA, LUMEN_EU, { name: "Laptop" });
    await storedKey(w.control, NINA, LUMEN_US, { name: "Weekly report" });
    await storedKey(w.control, LEO, LUMEN_EU, { name: "Build box" });
    const s = await keysScreen(await w.scope(PEOPLE.leo), { origin: HOST }, deps);
    expect(s.view).toBe("brand");
    expect(s.page.sees).toBe("Your keys see Lumen Europe tasks only, as you do.");
    expect(s.yours.map((k) => k.title)).toEqual(["“Build box”"]);
    expect(s.everyone?.title).toBe("Everyone's keys in Lumen Europe");
    expect(s.everyone?.rows.map((k) => [k.title, k.canRevoke])).toEqual([["nina's “Laptop”", true]]);
    expect(s.page.everyone?.otherBrands).toBe("Keys made in Lumen Notes are for its admins and for Lumen's owners.");
  });

  it("shows a member their own keys only, with no one else's", async () => {
    await storedKey(w.control, NINA, LUMEN_US, { name: "Laptop" });
    await storedKey(w.control, SAM, LUMEN_US, { name: "Desk" });
    const s = await keysScreen(await w.scope(PEOPLE.sam), { origin: HOST }, { ...deps, signedInAt: async () => ({ userId: SAM, at: minutesAgo(1) }) });
    expect(s.yours.map((k) => k.title)).toEqual(["“Desk”"]);
    expect(s.everyone).toBeNull();
    expect(s.page.everyone).toBeNull();
  });
});

describe("on Free", () => {
  it("reads only, and says so above the page and in the make dialog, with only the read line in what it can do", async () => {
    w.control.seed("tenants", "ten_fernhill", { ...w.control.raw("tenants", "ten_fernhill"), orgPlan: "free" });
    vi.stubEnv("PLANS_ENABLED", "true");
    const s = await keysScreen(await w.scope(PEOPLE.priya), { origin: HOST }, deps);
    expect(s.page).toMatchObject({ writeBack: false, readOnly: { page: WORK_KEY_LINES.readOnlyPage, dialog: WORK_KEY_LINES.readOnlyPlan }, intro: WORK_KEY_LINES.introReadOnly });
    expect(s.can).toEqual([KEY_CAN_WORDS.read]);
    expect(s.yours).toEqual([]);
  });
});
