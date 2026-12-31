import { afterEach, describe, expect, it, vi } from "vitest";
import { setStopped } from "@/lib/tenant/testing/brand";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { logDay } from "./log";
import { brandForTask, brandOf, seenByWholeBrand, seesBrand, seesTask, workScopeFor, zoneForTask } from "./scope";
import { listTasks } from "./service";
import { FERNHILL, HEARTH, makeWorld, PEOPLE } from "./testing/world";
import { aStoredTask, LUMEN_EU, LUMEN_US, ORG, OTHER_ORG, PERSON, T0, taskId } from "./testing/fixtures";
import type { WorkLogRowOf } from "./types";

afterEach(() => vi.unstubAllEnvs());

describe("who sees what in Work", () => {
  it("shows an owner the whole organisation, every brand with its region, time zone and selected repos", async () => {
    const w = makeWorld();
    const s = await w.scope(PEOPLE.nina);
    expect(s).toMatchObject({ organisationId: ORG, organisationName: "Lumen", view: "organisation", owner: true, oneBrand: false, standalone: false, canDelete: true, canImport: true });
    expect(s.brands.map((b) => [b.id, b.region, b.timeZone])).toEqual([
      [LUMEN_US, "us", "America/New_York"],
      [LUMEN_EU, "eu", "Europe/Berlin"],
    ]);
    expect(s.brands[0]!.repos).toEqual([{ provider: "github", fullPath: "Lumen-Example/notes-app" }]);
    // The session brand comes first, whichever brand the owner is in.
    expect((await w.scope(PEOPLE.ninaEu)).brands.map((b) => b.id)).toEqual([LUMEN_EU, LUMEN_US]);
  });

  it("shows a member or an admin who isn't an owner only their own brand in a multi brand organisation", async () => {
    const w = makeWorld();
    const sam = await w.scope(PEOPLE.sam);
    expect(sam).toMatchObject({ view: "brand", owner: false, canDelete: false, canImport: false });
    expect(sam.brands.map((b) => b.id)).toEqual([LUMEN_US]);
    const leo = await w.scope(PEOPLE.leo);
    expect(leo).toMatchObject({ view: "brand", canDelete: true, canImport: true });
    expect(seesTask(sam, { organisationId: ORG, brandId: LUMEN_US })).toBe(true);
    expect(seesTask(sam, { organisationId: ORG, brandId: LUMEN_EU })).toBe(false);
    expect(seesTask(sam, { organisationId: ORG, brandId: null })).toBe(false);
    expect(seesTask(sam, { organisationId: OTHER_ORG, brandId: LUMEN_US })).toBe(false);
  });

  it("shows everyone in a one brand organisation all of its Work, admins deleting and importing", async () => {
    const w = makeWorld();
    const rosa = await w.scope(PEOPLE.rosa);
    expect(rosa).toMatchObject({ organisationId: OTHER_ORG, view: "organisation", owner: false, oneBrand: true, canDelete: false });
    expect(seesTask(rosa, { organisationId: OTHER_ORG, brandId: null })).toBe(true);
    // In a one brand organisation every task counts as the brand's.
    expect(brandForTask(rosa, { brandId: null })?.id).toBe(FERNHILL);
    expect((await w.scope(PEOPLE.priya)).canDelete).toBe(true);
  });

  it("treats a brand with no organisation yet as its own, under the id the backfill gives it", async () => {
    const w = makeWorld();
    const s = await w.scope(PEOPLE.hal);
    expect(s).toMatchObject({ organisationId: `org_${HEARTH}`, standalone: true, view: "organisation", oneBrand: true, organisationName: null });
    expect(zoneForTask(s, { brandId: null, addedFrom: HEARTH })).toBe("Asia/Singapore");
  });

  it("refuses instead of guessing when that id is someone's record already, or the organisation doesn't list the brand", async () => {
    const w = makeWorld();
    w.control.seed("organisations", `org_${HEARTH}`, { name: "Old", plan: "free", planSince: "x", brandIds: [], ownerIds: [], createdBy: "x", createdAt: "x", updatedAt: "x" });
    expect(await workScopeFor(PEOPLE.hal, w.deps)).toEqual({ ok: false, why: "no_organisation" });
    // A record there that doesn't read as an organisation counts too: taking the id up would erase Work kept under it.
    w.control.seed("organisations", `org_${HEARTH}`, { brandIds: [] });
    expect(await workScopeFor(PEOPLE.hal, w.deps)).toEqual({ ok: false, why: "no_organisation" });
    w.control.seed("organisations", ORG, { name: "Lumen", plan: "self_hosted", planSince: "x", brandIds: [LUMEN_EU], ownerIds: [], createdBy: "x", createdAt: "x", updatedAt: "x" });
    expect(await workScopeFor(PEOPLE.sam, w.deps)).toEqual({ ok: false, why: "no_organisation" });
  });

  it("refuses with no signed in person, or a suspended brand", async () => {
    const w = makeWorld();
    expect(await workScopeFor({ ...PEOPLE.sam, userId: undefined }, w.deps)).toEqual({ ok: false, why: "signed_out" });
    w.control.seed("tenants", FERNHILL, { ...w.control.raw("tenants", FERNHILL)!, status: "suspended" });
    expect(await workScopeFor(PEOPLE.rosa, w.deps)).toEqual({ ok: false, why: "no_brand" });
  });

  it("leaves out a brand somebody stopped, with what is for it, until it is started again", async () => {
    const w = makeWorld();
    const seen = async () => {
      const s = await w.scope(PEOPLE.nina);
      return { brands: s.brands.map((b) => b.id), stopped: s.stoppedBrandIds, sees: [LUMEN_US, LUMEN_EU, null].map((brandId) => seesTask(s, { organisationId: ORG, brandId })) };
    };
    const running = { brands: [LUMEN_US, LUMEN_EU], stopped: [], sees: [true, true, true] };
    expect(await seen()).toEqual(running);
    setStopped(w.control, LUMEN_EU, true);
    expect(await seen()).toEqual({ brands: [LUMEN_US], stopped: [LUMEN_EU], sees: [true, false, true] });
    // Whoever was in it has no Work to read.
    expect(await workScopeFor(PEOPLE.ninaEu, w.deps)).toEqual({ ok: false, why: "no_brand" });
    expect(await workScopeFor(PEOPLE.leo, w.deps)).toEqual({ ok: false, why: "no_brand" });
    setStopped(w.control, LUMEN_EU, false);
    expect(await seen()).toEqual(running);
  });

  it("asks one rule of everything it shows: for an owner the whole organisation but its stopped brands, for anybody else their own brand", async () => {
    const all = [LUMEN_US, LUMEN_EU, "ten_that_left", null];
    const sees = (scope: Partial<Parameters<typeof seesBrand>[0]>) => all.map((b) => seesBrand({ view: "organisation", oneBrand: false, owner: false, stoppedBrandIds: [], session: { id: LUMEN_US }, ...scope }, b));
    expect(sees({ owner: true })).toEqual([true, true, true, true]);
    expect(sees({ owner: true, stoppedBrandIds: [LUMEN_EU] })).toEqual([true, false, true, true]);
    expect(sees({ view: "brand" })).toEqual([true, false, false, false]);
    // In the organisation's only brand, its owner sees what one that left still has there, and nobody else does.
    expect(sees({ owner: true, oneBrand: true })).toEqual([true, true, true, true]);
    expect(sees({ oneBrand: true })).toEqual([true, false, false, true]);
  });

  it("never shows the members of the one brand left what a brand that has left still has there, by the task, the list or the Log", async () => {
    const w = makeWorld();
    let n = 0;
    const kept = (title: string, brandId: string | null, region: "us" | "eu") => {
      const id = taskId();
      w.dbOf(region).seed("work_tasks", id, aStoredTask({ id, title, organisationId: ORG, brandId, region }) as unknown as Record<string, unknown>);
      const row: WorkLogRowOf<"entry"> = { id: `wl_${String((n += 1)).padStart(24, "0")}`, organisationId: ORG, brandId, region, day: "2026-11-20", at: T0, source: PERSON, kind: "entry", taskId: id, workstream: title, state: "doing", note: "", links: [] };
      w.dbOf(region).seed("work_log", row.id, row);
    };
    kept("Ours", LUMEN_US, "us");
    kept("Everybody's", null, "us");
    kept("Theirs", LUMEN_EU, "eu");
    const shown = async (who: TenantContext) => {
      const scope = await w.scope(who);
      const listed = await listTasks(scope, { status: "all", stage: null, brand: null, mustHave: false, due: false, kind: null }, w.deps);
      const day = await logDay(scope, "2026-11-20", w.deps);
      if (!listed.ok || !day.ok) throw new Error("no list");
      return { tasks: listed.value.tasks.map((t) => t.task.title).sort(), log: day.value.entries.map((e) => e.workstream).sort(), named: Object.values(day.value.tasks).map((t) => t.title).sort() };
    };
    const as = (...titles: string[]) => ({ tasks: titles, log: titles, named: titles });
    expect(await shown(PEOPLE.sam)).toEqual(as("Ours"));
    expect(await shown(PEOPLE.nina)).toEqual(as("Everybody's", "Ours", "Theirs"));

    // Lumen Europe leaves. Until its Work has gone too, nobody but the owner, who saw it before, sees any of it.
    w.control.seed("organisations", ORG, { ...w.control.raw("organisations", ORG)!, brandIds: [LUMEN_US] });
    w.control.seed("tenants", LUMEN_EU, { ...w.control.raw("tenants", LUMEN_EU)!, organisationId: "org_ten_lumen-eu" });
    expect(await shown(PEOPLE.sam)).toEqual(as("Everybody's", "Ours"));
    expect(await shown(PEOPLE.nina)).toEqual(as("Everybody's", "Ours", "Theirs"));
  });

  it("leaves out a listed brand whose own record names another organisation", async () => {
    const w = makeWorld();
    w.control.seed("tenants", LUMEN_EU, { ...w.control.raw("tenants", LUMEN_EU)!, organisationId: "org_ten_elsewhere" });
    expect((await w.scope(PEOPLE.nina)).brands.map((b) => b.id)).toEqual([LUMEN_US]);
  });

  it("names operators by LOOPS_OPERATOR_EMAILS, ignoring case, and nobody while it is empty", async () => {
    const w = makeWorld();
    expect((await w.scope(PEOPLE.nina)).operator).toBe(false);
    vi.stubEnv("LOOPS_OPERATOR_EMAILS", "someone@example.com, NINA@Lumen.Example");
    expect((await w.scope(PEOPLE.nina)).operator).toBe(true);
    expect((await w.scope(PEOPLE.sam)).operator).toBe(false);
  });
});

describe("which tasks everyone in a brand sees", () => {
  const FOR = [LUMEN_US, LUMEN_EU, FERNHILL, HEARTH, null];
  const seen = async (tenantId: string, w = makeWorld()) => {
    const { sees } = await seenByWholeBrand({ tenantId }, w.deps);
    return FOR.filter((b) => sees(b));
  };

  it("are the brand's own, and whole business ones only where it is the organisation's one brand", async () => {
    // Lumen has two brands: a whole business task is for its owners.
    expect(await seen(LUMEN_US)).toEqual([LUMEN_US]);
    expect(await seen(LUMEN_EU)).toEqual([LUMEN_EU]);
    // Fernhill's organisation is the one brand, and Hearth has no organisation yet.
    expect(await seen(FERNHILL)).toEqual([FERNHILL, null]);
    expect(await seen(HEARTH)).toEqual([HEARTH, null]);
  });

  it("are never more than each member sees", async () => {
    const w = makeWorld();
    for (const person of Object.values(PEOPLE)) {
      const scope = await w.scope(person);
      for (const brandId of await seen(person.tenantId, w)) expect(seesTask(scope, { organisationId: scope.organisationId, brandId }), `${person.userId} ${brandId}`).toBe(true);
    }
    // Owners see more: what they alone see isn't for everyone.
    expect(seesTask(await w.scope(PEOPLE.nina), { organisationId: ORG, brandId: null })).toBe(true);
  });

  it("are the brand's own alone when its organisation is gone, or lists another brand", async () => {
    const w = makeWorld();
    const org = { name: "Fernhill", plan: "self_hosted", planSince: "x", ownerIds: [], createdBy: "x", createdAt: "x", updatedAt: "x" };
    w.control.seed("organisations", OTHER_ORG, { ...org, brandIds: [HEARTH] });
    expect(await seen(FERNHILL, w)).toEqual([FERNHILL]);
    w.control.seed("organisations", OTHER_ORG, {});
    expect(await seen(FERNHILL, w)).toEqual([FERNHILL]);
    expect(await seen("ten_gone", w)).toEqual([]);
  });

  it("aren't guessed at when a read fails", async () => {
    const w = makeWorld();
    const real = w.control.collection.bind(w.control);
    vi.spyOn(w.control, "collection").mockImplementation((name: string) => {
      if (name === "organisations") throw new Error("control plane down");
      return real(name);
    });
    await expect(seenByWholeBrand({ tenantId: LUMEN_US }, w.deps)).rejects.toThrow("control plane down");
  });

  it("are read by id wherever they are kept, with the Log's lines by the same rule", async () => {
    const w = makeWorld();
    let n = 0;
    const kept = (organisationId: string, brandId: string | null, region: "us" | "eu") => {
      const id = taskId();
      w.dbOf(region).seed("work_tasks", id, aStoredTask({ id, organisationId, brandId, region }) as unknown as Record<string, unknown>);
      const row: WorkLogRowOf<"entry"> = { id: `wl_${String((n += 1)).padStart(24, "0")}`, organisationId, brandId, region, day: "2026-11-20", at: T0, source: PERSON, kind: "entry", taskId: id, workstream: "Page", state: "doing", note: "", links: [] };
      w.dbOf(region).seed("work_log", row.id, row);
      return { task: id, row: row.id };
    };
    const mine = kept(ORG, LUMEN_US, "us");
    const whole = kept(ORG, null, "eu");
    const hidden = [whole, kept(ORG, LUMEN_EU, "eu"), kept(OTHER_ORG, LUMEN_US, "us")];
    const read = async (tenantId: string, which: { task: string; row: string }) => {
      const view = await seenByWholeBrand({ tenantId }, w.deps);
      return [(await view.task(which.task))?.id ?? null, (await view.logRow(which.row))?.id ?? null];
    };
    // The brand's own region is read first, so one kept there asks no other.
    const euReads = () => w.eu.collectionCalls("work_tasks") + w.eu.collectionCalls("work_log");
    const before = euReads();
    expect(await read(LUMEN_US, mine)).toEqual([mine.task, mine.row]);
    expect(euReads()).toBe(before);
    for (const h of hidden) expect(await read(LUMEN_US, h)).toEqual([null, null]);
    expect(await read(LUMEN_US, { task: taskId(), row: "wl_000000000000000000000abc" })).toEqual([null, null]);
    // Fernhill is its organisation's one brand, so its whole business task shows, in whatever region it is kept.
    const theirs = kept(OTHER_ORG, null, "us");
    expect(await read(FERNHILL, theirs)).toEqual([theirs.task, theirs.row]);

    // One this build can't read, such as a newer one's: it can't be judged, so it isn't one of them.
    const odd = kept(ORG, LUMEN_US, "us");
    w.us.seed("work_tasks", odd.task, { ...w.us.raw("work_tasks", odd.task), status: "a_status_from_a_newer_build" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await read(LUMEN_US, odd)).toEqual([null, odd.row]);

    // A region that doesn't answer: one found elsewhere is still found, and one that isn't may be there.
    w.eu.collection = () => {
      throw new Error("eu down");
    };
    expect(await read(LUMEN_US, mine)).toEqual([mine.task, mine.row]);
    expect(await read(FERNHILL, theirs)).toEqual([theirs.task, theirs.row]);
    const view = await seenByWholeBrand({ tenantId: LUMEN_US }, w.deps);
    await expect(view.task(whole.task)).rejects.toThrow("work_unread");
    await expect(view.logRow(whole.row)).rejects.toThrow("work_unread");
    vi.restoreAllMocks();
  });
});

describe("a brand's repositories", () => {
  // Made up Hearth Bakery: only the fields brandOf reads.
  const bakery = (gitConnections: Tenant["gitConnections"]) =>
    ({ id: "ten_hearth", tenantName: "Hearth Bakery", region: "eu", timeZone: "Europe/London", gitConnections }) as unknown as Tenant;
  const at = "2026-12-01T09:00:00.000Z";

  it("reads a GitHub App connection's linked repositories, which is the only list it keeps", () => {
    const b = brandOf(bakery({ github: { provider: "github", kind: "app", installationId: 7, connectedAt: at, seenRepos: { repos: [{ id: 11, fullPath: "hearth-example/orders-site" }, { id: 12, fullPath: "hearth-example/recipes" }], takenAt: at } } }));
    expect(b.repos).toEqual([
      { provider: "github", fullPath: "hearth-example/orders-site" },
      { provider: "github", fullPath: "hearth-example/recipes" },
    ]);
  });

  it("keeps a token connection's selection, lists each repository once, and guesses nothing without a list", () => {
    const both = brandOf(
      bakery({
        github: { provider: "github", kind: "app", installationId: 7, connectedAt: at, repos: [{ fullPath: "Hearth-Example/Orders-Site" } as never], seenRepos: { repos: [{ id: 11, fullPath: "hearth-example/orders-site" }], takenAt: at } },
        gitlab: { provider: "gitlab", kind: "oauth", connectedAt: at, repos: [{ fullPath: "hearth/menu" } as never] },
      }),
    );
    expect(both.repos).toEqual([
      { provider: "github", fullPath: "Hearth-Example/Orders-Site" },
      { provider: "gitlab", fullPath: "hearth/menu" },
    ]);
    expect(brandOf(bakery({ github: { provider: "github", kind: "app", installationId: 7, connectedAt: at } })).repos).toEqual([]);
    expect(brandOf(bakery({ github: { provider: "github", kind: "oauth", connectedAt: at } })).repos).toEqual([]);
    // A token connection never reads seenRepos, which only an App link writes.
    expect(brandOf(bakery({ github: { provider: "github", kind: "oauth", connectedAt: at, seenRepos: { repos: [{ id: 11, fullPath: "hearth-example/orders-site" }], takenAt: at } } })).repos).toEqual([]);
  });
});
