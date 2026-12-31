import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand } from "@/lib/tenant/testing/brand";
import { OrganisationChangeSchema } from "@/lib/types/organisation";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { FERN, LUMEN, World } from "@/lib/sites/built/testing/world";

// Stop and Start again (Work task 81). Made up brands: ten_main is the copy's own, ten_tidewell is a
// repair shop's, ten_harbour somebody else's.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

/** Firebase Auth as Stop uses it: accounts listed two to a page, and the sign-ins it ended, in order. */
const auth = vi.hoisted(() => ({
  users: [] as Array<{ uid: string; customClaims?: Record<string, unknown> }>,
  ended: [] as string[],
  fails: new Map<string, string>(),
  listFails: null as string | null,
  onEnd: (() => {}) as () => void,
}));
const authError = (code: string) => Object.assign(new Error(code), { code });
vi.mock("@/lib/auth/adminAuth", () => ({
  adminAuth: () => ({
    listUsers: async (_max: number, token?: string) => {
      if (auth.listFails) throw authError(auth.listFails);
      const from = Number(token ?? 0);
      return { users: auth.users.slice(from, from + 2), ...(from + 2 < auth.users.length ? { pageToken: String(from + 2) } : {}) };
    },
    revokeRefreshTokens: async (uid: string) => {
      auth.onEnd();
      const code = auth.fails.get(uid);
      if (code) throw authError(code);
      auth.ended.push(uid);
    },
  }),
}));

const { checkStart, checkStop, followPages, mainBrandWords, SETTLE_MS, startBrand, stopBrand, STOP_REFUSAL_WORDS, whoIsIn } = await import("./stop");
const { beginBrandDeletion, updateTenantConfig } = await import("@/lib/tenant");

const BY = { actor: "script:sam" };
const FERN_BRAND = { id: "ten_fernhill", region: "eu" } as const;
let db: FakeFirestore;
let waits: number[];
/** What the brand was when the wait began: a wait before it closes would let people back in. */
let closedThen: unknown[];
const sleep = async (ms: number) => {
  waits.push(ms);
  closedThen.push(db.raw("tenants", "ten_tidewell")?.status);
};
const stop = (id = "ten_tidewell") => stopBrand(id, { ...BY, sleep });
const brand = (id = "ten_tidewell") => db.raw("tenants", id)!;
const log = () => Object.values(db.dump("organisation_changes")).map((row) => OrganisationChangeSchema.parse(row));

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-28T10:00:00Z") });
  vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_main");
  db = new FakeFirestore();
  store.db = db;
  waits = [];
  closedThen = [];
  seedBrand(db, "ten_main");
  // It joined another brand's organisation, so its own rows are on that one's log.
  seedBrand(db, "ten_tidewell", { tenantName: "Tidewell Bike Repairs", organisationId: "org_ten_quayside" });
  seedBrand(db, "ten_harbour");
  Object.assign(auth, {
    users: [
      { uid: "u_main", customClaims: { tenant_id: "ten_main" } },
      { uid: "u_sam", customClaims: { tenant_id: "ten_tidewell" } },
      { uid: "u_new" },
      { uid: "u_harbour", customClaims: { tenant_id: "ten_harbour" } },
      { uid: "u_ana", customClaims: { tenant_id: "ten_tidewell" } },
    ],
    ended: [],
    fails: new Map(),
    listFails: null,
    onEnd: () => {},
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("Stop", () => {
  it("closes the brand, then signs out its own people and nobody else, and logs who did it once", async () => {
    // By the time anyone is signed out, the brand is closed and Stop has waited: nobody gets back in between.
    const seen: unknown[] = [];
    auth.onEnd = () => seen.push([brand().status, waits.length]);
    await expect(stop()).resolves.toMatchObject({ ok: true, changed: true, signedOut: 2, left: 0 });
    expect(seen).toEqual([["suspended", 1], ["suspended", 1]]);
    expect(waits).toEqual([SETTLE_MS]);
    expect(closedThen).toEqual(["suspended"]);
    expect(SETTLE_MS).toBeGreaterThan(1_000);
    expect(auth.ended).toEqual(["u_sam", "u_ana"]);
    expect(brand()).toMatchObject({ status: "suspended", stoppedAt: "2026-12-28T10:00:00.000Z", tenantName: "Tidewell Bike Repairs" });
    expect(brand("ten_harbour").status).toBe("active");
    expect(log()).toEqual([{ organisationId: "org_ten_quayside", kind: "brand.stopped", tenantId: "ten_tidewell", actor: "script:sam", at: "2026-12-28T10:00:00.000Z" }]);
  });

  it("asked again, signs people out again and changes nothing else", async () => {
    await stop();
    vi.setSystemTime(Date.parse("2026-12-29T10:00:00Z"));
    auth.ended.length = 0;
    await expect(stop()).resolves.toMatchObject({ ok: true, changed: false, signedOut: 2, left: 0 });
    expect(auth.ended).toEqual(["u_sam", "u_ana"]);
    expect(brand().stoppedAt).toBe("2026-12-28T10:00:00.000Z");
    expect(log()).toHaveLength(1);
  });

  it("says who is left when signing someone out fails, and a second run finishes it", async () => {
    auth.fails.set("u_sam", "auth/internal-error");
    await expect(stop()).resolves.toMatchObject({ ok: true, changed: true, signedOut: 1, left: 1, code: "auth/internal-error" });
    expect(auth.ended).toEqual(["u_ana"]);
    expect(brand().status).toBe("suspended");
    auth.fails.clear();
    const again = await stop();
    expect(again).toMatchObject({ ok: true, changed: false, signedOut: 2, left: 0 });
    expect(again).not.toHaveProperty("code");
    expect(log()).toHaveLength(1);
  });

  it("says it couldn't even look when Firebase can't list people, with the brand closed", async () => {
    auth.listFails = "auth/insufficient-permission";
    await expect(stop()).resolves.toMatchObject({ ok: true, changed: true, signedOut: 0, left: null, code: "auth/insufficient-permission" });
    expect(brand().status).toBe("suspended");
  });

  it("isn't put off by an account deleted since it was listed", async () => {
    auth.fails.set("u_sam", "auth/user-not-found");
    await expect(stop()).resolves.toMatchObject({ left: 0 });
  });

  it("refuses the main brand, every brand while the copy hasn't said which that is, and one that isn't there", async () => {
    const before = JSON.stringify([db.dump("tenants"), db.dump("organisation_changes")]);
    await expect(stop("ten_main")).resolves.toEqual({ ok: false, why: "main_brand" });
    await expect(stop("ten_nobody")).resolves.toEqual({ ok: false, why: "no_brand" });
    await expect(checkStop("ten_nobody")).resolves.toEqual({ ok: false, why: "no_brand" });
    for (const unset of ["", "  "]) {
      vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", unset);
      await expect(stop()).resolves.toEqual({ ok: false, why: "main_brand_unknown" });
    }
    // One letter out, and the real main brand would look like any other.
    vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_mian");
    for (const id of ["ten_main", "ten_tidewell"]) await expect(stop(id)).resolves.toEqual({ ok: false, why: "main_brand_missing" });
    expect(JSON.stringify([db.dump("tenants"), db.dump("organisation_changes")])).toBe(before);
    expect(auth.ended).toEqual([]);
    expect(waits).toEqual([]);
  });

  it("waits as long as this computer's clock is behind Google's too, since Firebase signs out by this one", async () => {
    // [Google's clock less this one's, how long it waits]
    const clocks: Array<[number, number]> = [[0, SETTLE_MS], [4_500, SETTLE_MS + 4_500], [30_000, SETTLE_MS + 30_000], [-4_500, SETTLE_MS], [-30_000, SETTLE_MS]];
    for (const [gap, wait] of clocks) {
      waits = [];
      db.readsAt = () => Date.now() + gap;
      await expect(stop(), String(gap)).resolves.toMatchObject({ ok: true, left: 0 });
      expect(waits, String(gap)).toEqual([wait]);
    }
    // A slow answer could have been read at any moment of it, so it allows for the most.
    waits = [];
    db.readsAt = () => {
      const at = Date.now() + 35_000;
      vi.setSystemTime(Date.now() + 40_000);
      return at;
    };
    await expect(stop()).resolves.toMatchObject({ ok: true });
    expect(waits).toEqual([SETTLE_MS + 35_000]);
  });

  it("does nothing by a clock that is far out, either way", async () => {
    const before = JSON.stringify([db.dump("tenants"), db.dump("organisation_changes")]);
    for (const gap of [30_001, 3_600_000, -30_001, -3_600_000]) {
      db.readsAt = () => Date.now() + gap;
      await expect(stop(), String(gap)).resolves.toEqual({ ok: false, why: "clock_off" });
      await expect(checkStop("ten_tidewell"), String(gap)).resolves.toEqual({ ok: false, why: "clock_off" });
    }
    expect(JSON.stringify([db.dump("tenants"), db.dump("organisation_changes")])).toBe(before);
    expect(auth.ended).toEqual([]);
    expect(waits).toEqual([]);
  });

  it("says who it reaches: the ones it signs out, and the rest of its team, who have a brand of their own", async () => {
    for (const uid of ["u_sam", "u_main", "u_harbour"]) db.seed("tenant_users", `ten_tidewell_${uid}`, { userId: uid, tenantId: "ten_tidewell", role: "admin", joinedAt: "2026-06-01T09:00:00.000Z" });
    await expect(whoIsIn({ id: "ten_tidewell", region: "us" })).resolves.toEqual({ own: 2, visiting: 2 });
    await stop();
    expect(auth.ended).toEqual(["u_sam", "u_ana"]);
    await expect(whoIsIn({ id: "ten_harbour", region: "us" })).resolves.toEqual({ own: 1, visiting: 0 });
  });

  it("signs a founder out who left before their sign-in was done, and counts the brand as their own", async () => {
    Object.assign(brand(), { ownerId: "u_fern", signupLink: { id: "sul_1" } });
    auth.users.push({ uid: "u_fern", customClaims: { google_id: "1001" } }, { uid: "u_else" });
    db.seed("tenant_users", "ten_tidewell_u_fern", { userId: "u_fern", tenantId: "ten_tidewell", role: "admin", joinedAt: "2026-06-01T09:00:00.000Z" });
    const check = await checkStop("ten_tidewell");
    await expect(whoIsIn(check.ok ? check.brand : FERN_BRAND)).resolves.toEqual({ own: 3, visiting: 0 });
    await stop();
    expect(auth.ended).toEqual(["u_sam", "u_ana", "u_fern"]);
  });

  it("a look first writes nothing", async () => {
    const before = JSON.stringify([db.dump("tenants"), db.dump("organisation_changes")]);
    await expect(checkStop("ten_tidewell")).resolves.toMatchObject({ ok: true, brand: { id: "ten_tidewell", status: "active" } });
    expect(JSON.stringify([db.dump("tenants"), db.dump("organisation_changes")])).toBe(before);
    expect(auth.ended).toEqual([]);
  });

  it("dates a brand somebody marked stopped by hand, so it can be deleted a day later", async () => {
    seedBrand(db, "ten_harbour", { status: "suspended" });
    await expect(stop("ten_harbour")).resolves.toMatchObject({ ok: true, changed: true });
    expect(brand("ten_harbour").stoppedAt).toBe("2026-12-28T10:00:00.000Z");
    // With no organisation, its row is under the id it would start in.
    expect(log()).toEqual([expect.objectContaining({ kind: "brand.stopped", organisationId: "org_ten_harbour", tenantId: "ten_harbour" })]);
    // Nobody knows since when it had been, so that is kept as since its first day, started again or not.
    const byHand = { from: brand("ten_harbour").createdAt, to: "2026-12-28T10:00:00.000Z" };
    expect(brand("ten_harbour").stops).toEqual([byHand]);
    vi.setSystemTime(Date.parse("2026-12-29T10:00:00Z"));
    await startBrand("ten_harbour", BY);
    expect(brand("ten_harbour").stops).toEqual([byHand, { from: "2026-12-28T10:00:00.000Z", to: "2026-12-29T10:00:00.000Z" }]);
  });

  it("counts a stop that somebody ended by hand until it is stopped again, since nobody knows when that was", async () => {
    await stop();
    Object.assign(brand(), { status: "active" });
    vi.setSystemTime(Date.parse("2027-01-20T10:00:00Z"));
    await expect(stop()).resolves.toMatchObject({ ok: true, changed: true });
    expect(brand()).toMatchObject({ status: "suspended", stoppedAt: "2027-01-20T10:00:00.000Z", stops: [{ from: "2026-12-28T10:00:00.000Z", to: "2027-01-20T10:00:00.000Z" }] });
  });
});

describe("Start again", () => {
  it("opens the brand and logs it once", async () => {
    await stop();
    vi.setSystemTime(Date.parse("2026-12-30T08:00:00Z"));
    await expect(startBrand("ten_tidewell", { actor: "u_main" })).resolves.toMatchObject({ ok: true, brand: { id: "ten_tidewell" }, held: { posts: 0, journeys: 0 } });
    expect(brand().status).toBe("active");
    expect(brand()).not.toHaveProperty("stoppedAt");
    await expect(startBrand("ten_tidewell", { actor: "u_main" })).resolves.toEqual({ ok: false, why: "open" });
    expect(log().map((r) => [r.kind, r.actor, r.at])).toEqual([
      ["brand.stopped", "script:sam", "2026-12-28T10:00:00.000Z"],
      ["brand.started", "u_main", "2026-12-30T08:00:00.000Z"],
    ]);
    await expect(startBrand("ten_nobody", BY)).resolves.toEqual({ ok: false, why: "no_brand" });
  });

  it("keeps when the brand was stopped and started again for half a year, one line for each time", async () => {
    const at = (t: string) => vi.setSystemTime(Date.parse(t));
    await stop();
    // While it is stopped there is nothing to keep yet: `stoppedAt` says since when.
    expect(brand()).not.toHaveProperty("stops");
    at("2026-12-30T08:00:00Z");
    await startBrand("ten_tidewell", BY);
    const first = { from: "2026-12-28T10:00:00.000Z", to: "2026-12-30T08:00:00.000Z" };
    expect(brand().stops).toEqual([first]);
    // Asked again, it was open already: no second line.
    await startBrand("ten_tidewell", BY);
    expect(brand().stops).toEqual([first]);

    at("2027-01-10T08:00:00Z");
    await stop();
    at("2027-01-11T08:00:00Z");
    await startBrand("ten_tidewell", BY);
    const second = { from: "2027-01-10T08:00:00.000Z", to: "2027-01-11T08:00:00.000Z" };
    expect(brand().stops).toEqual([first, second]);

    // 180 days after the first ended it goes, and the second stays.
    at("2027-06-28T07:00:00Z");
    await stop();
    at("2027-06-28T08:00:00Z");
    await startBrand("ten_tidewell", BY);
    expect(brand().stops).toEqual([second, { from: "2027-06-28T07:00:00.000Z", to: "2027-06-28T08:00:00.000Z" }]);
  });

  it("counts a brand marked stopped by hand from its first day, since nobody knows when it was", async () => {
    seedBrand(db, "ten_harbour", { status: "suspended", createdAt: "2026-03-01T00:00:00.000Z" });
    await expect(startBrand("ten_harbour", BY)).resolves.toMatchObject({ ok: true });
    expect(brand("ten_harbour")).toMatchObject({ status: "active", stops: [{ from: "2026-03-01T00:00:00.000Z", to: "2026-12-28T10:00:00.000Z" }] });
  });

  it("is refused once the brand's deletion has begun, even in the moment it is being opened", async () => {
    await stop();
    // It begins after Start again has looked, while that is holding back what is overdue.
    db.onBeforeCommit = async () => void (await beginBrandDeletion("ten_tidewell", { stoppedBy: "2026-12-28T10:00:00.000Z" }));
    await expect(startBrand("ten_tidewell", { actor: "u_main" })).resolves.toEqual({ ok: false, why: "deleting" });
    expect(brand()).toMatchObject({ status: "suspended", deletingAt: "2026-12-28T10:00:00.000Z" });
    await expect(checkStart("ten_tidewell")).resolves.toEqual({ ok: false, why: "deleting" });
    await expect(startBrand("ten_tidewell", { actor: "u_main" })).resolves.toEqual({ ok: false, why: "deleting" });
    expect(log().map((r) => r.kind)).toEqual(["brand.stopped"]);
  });

  it("is the only way back: saving a brand's settings never opens or stops it", async () => {
    await stop();
    await updateTenantConfig("ten_tidewell", { tenantName: "Tidewell", ...({ status: "active", stoppedAt: "2020-01-01T00:00:00.000Z", stops: [], deletingAt: "2020-01-01T00:00:00.000Z" } as object) });
    expect(brand()).toMatchObject({ tenantName: "Tidewell", status: "suspended", stoppedAt: "2026-12-28T10:00:00.000Z" });
    for (const field of ["stops", "deletingAt"]) expect(brand()).not.toHaveProperty(field);
    await updateTenantConfig("ten_harbour", { ...({ status: "suspended" } as object) });
    expect(brand("ten_harbour").status).toBe("active");
  });
});

describe("the pages at a brand's own address", () => {
  let w: World;
  const stopFern = () => stopBrand("ten_fernhill", { ...BY, sleep, livePages: w.livePages });
  const startFern = () => startBrand("ten_fernhill", { ...BY, livePages: w.livePages });
  const page = () => w.livePages.text("fernhill", "spring");
  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    w = new World();
    store.db = w.db;
    db = w.db;
    seedBrand(db, "ten_main");
    auth.users = [{ uid: "u_nina", customClaims: { tenant_id: "ten_fernhill" } }];
    // The first page made loads everything that draws one, which is slow on a busy machine.
    await w.live(FERN, "spring", "Spring");
    await w.live(LUMEN, "ride", "Rides");
  }, 60_000);

  it("close with it, and are back when it starts again", async () => {
    await expect(stopFern()).resolves.toMatchObject({ ok: true, changed: true, pages: "done", signedOut: 1, left: 0 });
    expect(page()).toBeNull();
    expect(w.livePages.text("lumen", "ride")).toContain("Rides");
    await expect(startFern()).resolves.toMatchObject({ ok: true, pages: "done" });
    expect(page()).toContain("Spring");
  });

  it("hold nothing else up when storage isn't set here or fails, and asking again closes them", async () => {
    w.livePages.isReady = false;
    await expect(stopFern()).resolves.toMatchObject({ ok: true, pages: "later", signedOut: 1, left: 0 });
    expect(brand("ten_fernhill").status).toBe("suspended");
    w.livePages.isReady = true;
    w.livePages.failing.add("writeHost");
    await expect(stopFern()).resolves.toMatchObject({ ok: true, changed: false, pages: "later", signedOut: 1 });
    // Told of it even when nobody could be signed out.
    auth.listFails = "auth/internal-error";
    await expect(stopFern()).resolves.toMatchObject({ ok: true, pages: "later", left: null });
    expect(page()).toContain("Spring");
    w.livePages.failing.clear();
    await expect(stopFern()).resolves.toMatchObject({ ok: true, changed: false, pages: "done" });
    expect(page()).toBeNull();
    w.livePages.failing.add("writeHost");
    await expect(startFern()).resolves.toMatchObject({ ok: true, pages: "later" });
    expect(brand("ten_fernhill").status).toBe("active");
    w.livePages.failing.clear();
    await expect(followPages(FERN_BRAND, { livePages: w.livePages })).resolves.toBe("done");
    expect(page()).toContain("Spring");
  });

  it("never keep anyone signed in while storage is slow", async () => {
    let answer = () => {};
    w.livePages.listFiles = () => new Promise((done) => (answer = () => done([])));
    const stopping = stopFern();
    await vi.waitFor(() => expect(auth.ended).toEqual(["u_nina"]));
    expect(page()).toContain("Spring");
    answer();
    await expect(stopping).resolves.toMatchObject({ pages: "done", signedOut: 1 });
    expect(page()).toBeNull();
  });

  it("are no matter for a brand that never published any, on a copy with nowhere to publish to", async () => {
    w.livePages.isReady = false;
    w.db.cols.get("built_pages")!.clear();
    await expect(stopFern()).resolves.toMatchObject({ ok: true, pages: "none" });
    await expect(startFern()).resolves.toMatchObject({ ok: true, pages: "none" });
  });
});

describe("the words", () => {
  it("name the main brand, so whoever runs this sees it is the one they mean", async () => {
    seedBrand(db, "ten_main", { tenantName: "Mainstay Tools" });
    await expect(mainBrandWords()).resolves.toBe('This copy\'s main brand is ten_main "Mainstay Tools".');
    for (const none of ["", "ten_mian"]) {
      vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", none);
      await expect(mainBrandWords()).resolves.toBe("");
    }
  });

  it("keep the house rules", () => {
    for (const words of Object.values(STOP_REFUSAL_WORDS)) {
      expect(dashesIn(words)).toEqual([]);
      expect(aiTellsIn(words)).toEqual([]);
    }
  });
});
