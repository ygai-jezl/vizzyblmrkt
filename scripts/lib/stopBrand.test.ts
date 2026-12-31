import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand } from "@/lib/tenant/testing/brand";
import { FakeLivePageStore } from "@/lib/tenant/testing/fakeLivePageStore";

// scripts/stop-brand.ts, as an operator runs it, on made up brands. Nothing reaches a project: the
// database and Firebase Auth are the test's own.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
/** Where the copy's published pages are, once a test says this machine can reach it. */
const pages = vi.hoisted(() => ({ store: null as unknown }));
vi.mock("@/lib/tenant/livePageStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/tenant/livePageStore")>();
  return { ...real, livePageStoreOf: () => (pages.store as ReturnType<typeof real.livePageStoreOf> | null) ?? real.livePageStoreOf() };
});
const auth = vi.hoisted(() => ({ ended: [] as string[], fails: false }));
vi.mock("@/lib/auth/adminAuth", () => ({
  adminAuth: () => ({
    listUsers: async () => ({ users: [{ uid: "u_sam", customClaims: { tenant_id: "ten_tidewell" } }, { uid: "u_main", customClaims: { tenant_id: "ten_main" } }] }),
    revokeRefreshTokens: async (uid: string) => {
      if (auth.fails) throw Object.assign(new Error("no"), { code: "auth/internal-error" });
      auth.ended.push(uid);
    },
  }),
}));

class Exit extends Error {}
let db: FakeFirestore;
const argv = process.argv;

/** Run the script with these words after its name: what it said, and whether it failed. */
async function run(...words: string[]) {
  const said: string[] = [];
  let failed = false;
  const line = (text: unknown) => void said.push(String(text));
  vi.spyOn(console, "log").mockImplementation(line);
  vi.spyOn(console, "error").mockImplementation(line);
  vi.spyOn(process, "exit").mockImplementation(() => {
    failed = true;
    throw new Exit();
  });
  process.argv = ["node", "stop-brand.ts", ...words];
  vi.resetModules();
  let running = true;
  const settled = (await import("../stop-brand")).ran
    .catch((err) => {
      if (!(err instanceof Exit)) throw err;
    })
    .finally(() => (running = false));
  // Stop's own wait, without waiting: the clock moves on until the script is done.
  while (running) {
    await vi.advanceTimersByTimeAsync(1_000);
    await new Promise((r) => setImmediate(r));
  }
  await settled;
  return { said: said.join("\n"), failed };
}
const TENANT = ["--tenant", "ten_tidewell"];
const APPLY = ["--apply", "--by", "sam"];
const all = () => JSON.stringify([db.dump("tenants"), db.dump("organisation_changes")]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "example-project");
  vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_main");
  db = new FakeFirestore();
  store.db = db;
  auth.ended = [];
  auth.fails = false;
  pages.store = null;
  vi.stubEnv("SITES_LIVE_BUCKET", "");
  seedBrand(db, "ten_main");
  seedBrand(db, "ten_tidewell", { tenantName: "Tidewell Bike Repairs", allowedOrigins: ["https://tidewell.test"] });
});
afterEach(() => {
  process.argv = argv;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// Each run loads the script afresh, which is slow on a busy machine.
describe("stop-brand", { timeout: 30_000 }, () => {
  it("shows what would happen and changes nothing without --apply", async () => {
    const before = all();
    const stop = await run(...TENANT);
    expect(stop.failed).toBe(false);
    expect(stop.said).toContain('Brand ten_tidewell "Tidewell Bike Repairs" is open.');
    expect(stop.said).toContain("signs out 1 person whose own brand it is");
    expect(stop.said).toContain('This copy\'s main brand is ten_main "ten_main".');
    expect(stop.said).not.toContain("brand of their own");
    expect(stop.said).toContain("https://tidewell.test");
    expect(stop.said).toContain("Dry run: nothing was changed.");
    expect((await run(...TENANT, "--start")).said).toContain("There is nothing to start again.");
    expect(all()).toBe(before);
    expect(auth.ended).toEqual([]);
  });

  it("stops the brand, then starts it again, with who did it", async () => {
    const stop = await run(...TENANT, ...APPLY);
    expect(stop).toMatchObject({ failed: false, said: expect.stringContaining("Stopped.") });
    expect(stop.said).toContain("1 person signed out.");
    // It never published a page here, so nothing is said of any.
    expect(stop.said).not.toContain("own address");
    expect(auth.ended).toEqual(["u_sam"]);
    expect(db.raw("tenants", "ten_tidewell")?.status).toBe("suspended");
    const look = await run(...TENANT, "--start");
    expect(look.said).toContain("is stopped, since ");
    expect(look.said).toContain("Nothing is waiting that came due while it was stopped.");
    expect(look.said).toContain("Dry run: nothing was changed.");
    expect(db.raw("tenants", "ten_tidewell")?.status).toBe("suspended");
    expect((await run(...TENANT, "--start", ...APPLY)).said).toContain("Started again.");
    expect(db.raw("tenants", "ten_tidewell")?.status).toBe("active");
    expect(Object.values(db.dump("organisation_changes")).map((r) => [r.kind, r.actor])).toEqual([["brand.stopped", "script:sam"], ["brand.started", "script:sam"]]);
  });

  it("says who works in it from a brand of their own, before and after, and leaves them signed in", async () => {
    db.seed("tenant_users", "ten_tidewell_u_main", { userId: "u_main", tenantId: "ten_tidewell", role: "admin", joinedAt: "2026-06-01T09:00:00.000Z" });
    const words = "1 more person works in it from a brand of their own. They stay signed in there, and this one tells them it is stopped.";
    expect((await run(...TENANT)).said).toContain(words);
    expect((await run(...TENANT, ...APPLY)).said).toContain(words);
    expect(auth.ended).toEqual(["u_sam"]);
  });

  it("starting again says what it holds back, before and after, and that it's still stopped when that fails", async () => {
    await run(...TENANT, ...APPLY);
    const due = "2026-01-10T09:00:00.000Z";
    db.seed("campaign_scheduled_posts", "p_due", { tenantId: "ten_tidewell", workspaceId: "ws_1", contentPlanId: "plan_1", nodeId: "n1", channel: "linkedin", jobKind: "publish", status: "pending", scheduledAt: due, attempts: 0, claimedAt: null, publishedRef: null, body: "x", createdAt: due });
    const words = "Due while it was stopped, so marked not sent: 1 post.";
    const look = await run(...TENANT, "--start");
    expect(look.said).toContain(words);
    expect(db.raw("campaign_scheduled_posts", "p_due")?.status).toBe("pending");
    db.onBeforeCommit = () => {
      throw new Error("the database went away");
    };
    const cut = await run(...TENANT, "--start", ...APPLY);
    expect(cut).toMatchObject({ failed: true, said: expect.stringContaining("the database went away. It is still stopped and nothing went out. Run this again to carry on.") });
    expect(cut.said).not.toContain("done before it failed");
    expect(db.raw("tenants", "ten_tidewell")?.status).toBe("suspended");
    const done = await run(...TENANT, "--start", ...APPLY);
    expect(done).toMatchObject({ failed: false, said: expect.stringContaining(words) });
    expect(done.said).toContain("Started again.");
    expect(db.raw("campaign_scheduled_posts", "p_due")).toMatchObject({ status: "failed", lastError: "brand_stopped" });
  });

  it("says what a Start that failed had held back, which the next one can't", async () => {
    await run(...TENANT, ...APPLY);
    const due = "2026-01-10T09:00:00.000Z";
    const queued = { tenantId: "ten_tidewell", campaignId: "lau_1", status: "pending", scheduledAt: due, attempts: 0, claimedAt: null, createdAt: due };
    db.seed("email_jobs", "off_due", { ...queued, type: "lifecycle", dedupeKey: "off_due", payload: { signupId: "su_dee" } });
    db.seed("invite_waves", "wave_1", { tenantId: "ten_tidewell", campaignId: "lau_1", status: "sent" });
    db.seed("invites", "i_due", { tenantId: "ten_tidewell", campaignId: "lau_1", waveId: "wave_1", signupId: "su_dee", status: "queued", createdAt: due, updatedAt: due });
    db.seed("email_jobs", "invite:i_due", { ...queued, status: "processing", claimedAt: due, type: "invite", dedupeKey: "invite:i_due", payload: { inviteId: "i_due" } });
    db.seed("lifecycle_journeys", "lj_1", { tenantId: "ten_tidewell", name: "Welcome", status: "active", createdAt: due, updatedAt: due });
    db.seed("product_connections", "pcn_1", { tenantId: "ten_tidewell", name: "Tidewell app", kind: "custom", status: "active" });
    // Everything is held back, and then the brand can't be opened.
    db.writeFails = () => db.raw("lifecycle_journeys", "lj_1")?.status === "paused";
    const cut = await run(...TENANT, "--start", ...APPLY);
    db.writeFails = undefined;
    expect(cut.failed).toBe(true);
    const lines = cut.said.split("\n").map((line) => line.replace("[stop-brand] ", "")).filter(Boolean);
    expect(lines.slice(lines.indexOf("This much was done before it failed. The next run leaves it out:"))).toEqual([
      "This much was done before it failed. The next run leaves it out:",
      "Due while it was stopped, so marked not sent: 1 invite. Someone in the brand can send it again if it's still wanted. It was on its way as the brand stopped, so check whether it went first.",
      "Too late now, so dropped: 1 offboarding email. Nothing can send it again.",
      "1 journey comes back paused, with everyone's place kept. Someone in the brand turns it on again. Whoever has waited too long by then leaves it instead.",
      expect.stringMatching(/^It couldn't be started: UNAVAILABLE.*\. It is still stopped and nothing went out\. Run this again to carry on\.$/),
    ]);
    const done = await run(...TENANT, "--start", ...APPLY);
    expect(done.failed).toBe(false);
    expect(done.said).toContain("Nothing is waiting that came due while it was stopped.");
    expect(done.said).toContain("It has no running journeys to pause.");
    // What its app has to do is said by the run that opens it.
    expect(done.said).toContain("What its app sent while it was stopped was refused");
    expect(done.said).toContain("Started again.");
  });

  it("fails, and says to run it again, when people are still signed in", async () => {
    auth.fails = true;
    const first = await run(...TENANT, ...APPLY);
    expect(first.failed).toBe(true);
    expect(first.said).toContain("1 person couldn't be signed out (auth/internal-error)");
    expect(first.said).toContain("run this again");
    auth.fails = false;
    const second = await run(...TENANT, ...APPLY);
    expect(second.failed).toBe(false);
    expect(second.said).toContain("It was stopped already.");
    expect(second.said).toContain("1 person signed out.");
  });

  it("won't start one whose deletion has begun, and says how to finish that", async () => {
    await run(...TENANT, ...APPLY);
    Object.assign(db.raw("tenants", "ten_tidewell")!, { deletingAt: "2026-12-28T10:00:00.000Z" });
    const before = all();
    for (const words of [["--start"], ["--start", ...APPLY]]) {
      expect(await run(...TENANT, ...words)).toMatchObject({ failed: true, said: expect.stringContaining("Run scripts/delete-brand.ts to finish deleting it.") });
    }
    expect(all()).toBe(before);
  });

  describe("with pages at the brand's own address", () => {
    const LIVE = `lp_${"a".repeat(36)}`;
    const live = new FakeLivePageStore();
    const up = () => Object.keys(live.hosts.get("tidewell")!.host.pages);
    beforeEach(() => {
      Object.assign(db.raw("tenants", "ten_tidewell")!, { siteAddress: { name: "tidewell", old: [], since: "2026-06-01T10:00:00.000Z" } });
      db.seed("built_pages", "repairs", { tenantId: "ten_tidewell", campaignId: "repairs", live: { liveId: LIVE, number: 1 }, isLive: true });
      live.hosts.set("tidewell", { host: { v: 1, tenant: "ten_tidewell", pages: { repairs: { live: LIVE } } }, generation: 1 });
    });

    it("closes them, brings them back, and says so before and after", async () => {
      pages.store = live;
      expect((await run(...TENANT)).said).toContain("The pages at its own address here close too.");
      expect(up()).toEqual(["repairs"]);
      const stop = await run(...TENANT, ...APPLY);
      expect(stop).toMatchObject({ failed: false, said: expect.stringContaining("The pages at its own address are closed. One that is open can show for a minute.") });
      expect(up()).toEqual([]);
      expect((await run(...TENANT, "--start")).said).toContain("The pages at its own address here come back too.");
      expect(await run(...TENANT, "--start", ...APPLY)).toMatchObject({ failed: false, said: expect.stringContaining("The pages at its own address are back.") });
      expect(up()).toEqual(["repairs"]);
    });

    it("says how to reach them when this machine can't, and running it again does it", async () => {
      expect((await run(...TENANT)).said).toContain("SITES_LIVE_BUCKET isn't set, so this can't reach them. Set it as the copy has it, or it takes the app up to a day.");
      const stop = await run(...TENANT, ...APPLY);
      expect(stop.failed).toBe(true);
      expect(stop.said).toContain("1 person signed out.");
      expect(stop.said).not.toContain("are closed");
      expect(stop.said).toContain("The pages at its own address can still be seen. Run this again with SITES_LIVE_BUCKET set as the copy has it. Otherwise the app closes them within a day, as long as page hosting is on there.");
      expect(up()).toEqual(["repairs"]);
      pages.store = live;
      expect(await run(...TENANT, ...APPLY)).toMatchObject({ failed: false, said: expect.stringContaining("are closed") });
      expect(up()).toEqual([]);
      pages.store = null;
      const start = await run(...TENANT, "--start", ...APPLY);
      expect(start).toMatchObject({ failed: true, said: expect.stringContaining("Started again.") });
      expect(start.said).toContain("The pages at its own address aren't back yet. Run this again with SITES_LIVE_BUCKET set as the copy has it.");
      expect((await run(...TENANT, "--start")).said).toContain("There is nothing to start again.");
      expect(up()).toEqual([]);
      expect(await run(...TENANT, "--start", ...APPLY)).toMatchObject({ failed: true, said: expect.stringContaining("aren't back yet") });
      pages.store = live;
      expect(await run(...TENANT, "--start", ...APPLY)).toMatchObject({ failed: false, said: expect.stringContaining("are back.") });
      expect(up()).toEqual(["repairs"]);
    });

    it("doesn't blame the setting when storage only failed", async () => {
      pages.store = live;
      live.failing.add("writeHost");
      const stop = await run(...TENANT, ...APPLY);
      live.failing.clear();
      expect(stop.failed).toBe(true);
      expect(stop.said).toContain("can still be seen. Run this again. Otherwise the app closes them within a day");
    });
  });

  it("refuses the main brand, a copy that hasn't said which that is, no label, and a brand that isn't there", async () => {
    const before = all();
    expect(await run("--tenant", "ten_main", ...APPLY)).toMatchObject({ failed: true, said: expect.stringContaining("main brand") });
    expect(await run(...TENANT, "--apply")).toMatchObject({ failed: true, said: expect.stringContaining("--apply needs --by <label>") });
    expect(await run("--tenant", "ten_nobody", ...APPLY)).toMatchObject({ failed: true, said: expect.stringContaining('No brand "ten_nobody"') });
    // People are signed out by this computer's clock, so one that is an hour behind would leave some in.
    db.readsAt = () => Date.now() + 3_600_000;
    for (const words of [[], APPLY]) {
      expect(await run(...TENANT, ...words)).toMatchObject({ failed: true, said: expect.stringContaining("This computer's clock is more than 30 seconds off") });
    }
    db.readsAt = undefined;
    vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "");
    expect(await run(...TENANT, ...APPLY)).toMatchObject({ failed: true, said: expect.stringContaining("ADMIN_BOOTSTRAP_TENANT_ID isn't set") });
    expect(all()).toBe(before);
    expect(auth.ended).toEqual([]);
  });
});
