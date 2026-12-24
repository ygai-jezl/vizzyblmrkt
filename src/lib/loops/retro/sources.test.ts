import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendWorkLog, createWorkTask, proposeAgentAction, WORK_LOG, WORK_SESSIONS, WORK_SHIP_PATHS, writeWorkShipPath, type WorkStores } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { AgentActionId } from "@/lib/types/agentAction";
import type { Region } from "@/lib/types/tenant";
import { aTask, aWrite, LUMEN_EU, LUMEN_US, NINA, ORG, PERSON, taskId } from "@/lib/work/testing/fixtures";
import { SHIP_REPO, storedPath } from "@/lib/work/testing/shipPath";
import { retroEntry } from "./testing/entry";
import { readChecks, readHomeBrands, readRetroActions, readSessions, readShips, readTasks, readTaskSuggestions, readVizzyHome, readWaitingDrafts, readWorkWeek } from "./sources";

/**
 * The weekly retro's soft readers (learning loops step 6) against fake databases. Made up: Lumen's
 * Work, its brands Lumen (US, the home) and Lumen Europe, and Hearth Bakery in another
 * organisation.
 */

const WEEK = { from: "2026-11-16T00:00:00.000Z", to: "2026-11-23T00:00:00.000Z" };
const T_CREATE = "2026-01-01T00:00:00.000Z";
const HEARTH = "ten_hearth";

let control: FakeFirestore;
let dbs: Record<Region, FakeFirestore>;
let stores: WorkStores;

function tenant(id: string, region: Region, organisationId: string | null, name: string) {
  control.seed("tenants", id, {
    tenantName: name,
    rootDomain: `${id.replace("ten_", "")}.example`,
    ownerId: NINA,
    status: "active",
    region,
    allowedOrigins: [],
    createdAt: T_CREATE,
    updatedAt: T_CREATE,
    timeZone: "Europe/London",
    ...(organisationId ? { organisationId, orgPlan: "self_hosted" } : {}),
  });
}

beforeEach(() => {
  control = new FakeFirestore();
  dbs = { us: new FakeFirestore(), eu: new FakeFirestore(), asia: new FakeFirestore() };
  stores = { controlDb: control, regionDb: (r) => dbs[r] };
  tenant(LUMEN_US, "us", ORG, "Lumen");
  tenant(LUMEN_EU, "eu", ORG, "Lumen Europe");
  tenant(HEARTH, "asia", null, "Hearth Bakery");
  control.seed("organisations", ORG, { name: "Lumen", plan: "self_hosted", planSince: T_CREATE, brandIds: [LUMEN_EU, LUMEN_US, HEARTH], ownerIds: [NINA], createdBy: NINA, createdAt: T_CREATE, updatedAt: T_CREATE });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the home organisation's brands", () => {
  it("lists the brands whose Work is kept under it, the home brand first, never another organisation's", async () => {
    const r = await readHomeBrands({ organisationId: ORG, brandId: LUMEN_US }, stores);
    expect(r.state === "read" && r.value.map((b) => [b.id, b.name, b.region])).toEqual([
      [LUMEN_US, "Lumen", "us"],
      [LUMEN_EU, "Lumen Europe", "eu"],
    ]);
  });

  it("fails softly when the control plane doesn't answer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const down = { ...stores, controlDb: failingFirestore(control, { collections: ["organisations"] }) };
    expect(await readHomeBrands({ organisationId: ORG, brandId: LUMEN_US }, down)).toEqual({ state: "failed", why: "error" });
  });
});

describe("the home organisation's Work", () => {
  const entry = (region: Region, at: string) => ({ organisationId: ORG, brandId: region === "us" ? LUMEN_US : LUMEN_EU, region, day: at.slice(0, 10), at, source: PERSON, kind: "entry" as const, taskId: null, workstream: "Stock count", state: "doing" as const, note: "", links: [] });

  it("reads the closed week lean in every region, a retro row with no body", async () => {
    await appendWorkLog([entry("us", "2026-11-18T09:00:00.000Z"), entry("eu", "2026-11-19T09:00:00.000Z"), entry("us", "2026-11-24T09:00:00.000Z")], stores);
    dbs.us.seed(WORK_LOG, `wl_${"e".repeat(24)}`, { organisationId: ORG, brandId: null, region: "us", day: "2026-11-17", at: "2026-11-17T08:00:00.000Z", source: { who: { kind: "system", id: null }, tool: "loops_retro", session: null }, kind: "retro", retro: retroEntry() });
    const r = await readWorkWeek(ORG, WEEK, stores);
    expect(r.state).toBe("read");
    if (r.state !== "read") return;
    expect(r.value.rows.map((x) => [x.kind, x.region])).toEqual([
      ["entry", "eu"],
      ["entry", "us"],
      ["retro", "us"],
    ]);
    expect(r.value.rows[2]).not.toHaveProperty("retro");
  });

  it("reads in part when a region doesn't answer, naming it", async () => {
    await appendWorkLog([entry("us", "2026-11-18T09:00:00.000Z")], stores);
    const down = { ...stores, regionDb: (reg: Region) => (reg === "eu" ? failingFirestore(dbs.eu, { collections: [WORK_LOG] }) : dbs[reg]) };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await readWorkWeek(ORG, WEEK, down);
    expect(r.state === "partial" && [r.value.rows.length, r.unanswered]).toEqual([1, ["eu"]]);
  });

  it("reads tasks by id, in their region when known, a missing one as null", async () => {
    const us = (await createWorkTask(aTask({ ref: 1 }), aWrite(), stores)).task;
    const eu = (await createWorkTask(aTask({ ref: 2, region: "eu", brandId: LUMEN_EU, addedFrom: LUMEN_EU }), aWrite(), stores)).task;
    const missing = taskId();
    const r = await readTasks(ORG, [{ id: us.id, region: "us" }, { id: eu.id }, { id: missing, region: "us" }], stores);
    expect(r.state === "read" && [r.value.get(us.id)?.ref, r.value.get(eu.id)?.ref, r.value.get(missing)]).toEqual([1, 2, null]);
  });

  it("reads the first tasks asked for up to its cap, in the order asked, and says the read is in part when it cuts any", async () => {
    const wanted = Array.from({ length: 61 }, () => ({ id: taskId(), region: "us" as const }));
    const r = await readTasks(ORG, wanted, stores);
    expect(r.state).toBe("partial");
    if (r.state !== "partial") return;
    expect(r.cut).toBe(1);
    expect(r.unanswered).toEqual([]);
    expect(new Set(r.value.keys())).toEqual(new Set(wanted.slice(0, 60).map((x) => x.id)));
    expect(r.value.has(wanted[60]!.id)).toBe(false);
  });

  it("reads the organisation's tasks with a check", async () => {
    await createWorkTask(aTask({ ref: 1 }), aWrite(), stores);
    const r = await readChecks(ORG, stores);
    expect(r).toEqual({ state: "read", value: [], unanswered: [] });
  });

  it("counts coding sessions started in the week's days, and is off with Work keys off", async () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "false");
    expect(await readSessions(ORG, ["2026-11-16"], stores)).toEqual({ state: "off", why: "work_keys_off" });
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    dbs.us.seed(WORK_SESSIONS, "ws_1", { organisationId: ORG, startDay: "2026-11-16", linkedAny: false });
    dbs.eu.seed(WORK_SESSIONS, "ws_2", { organisationId: ORG, startDay: "2026-11-17", linkedAny: true });
    dbs.us.seed(WORK_SESSIONS, "ws_3", { organisationId: "org_other", startDay: "2026-11-17", linkedAny: false });
    // Started before the closed week and still unlinked: not this week's.
    dbs.us.seed(WORK_SESSIONS, "ws_4", { organisationId: ORG, startDay: "2026-11-09", linkedAny: false });
    const r = await readSessions(ORG, ["2026-11-16", "2026-11-17"], stores);
    // Counted, not listed: of the week's new sessions, those not linked to a task.
    expect(r).toEqual({ state: "read", value: { started: 2, unlinked: 1 }, unanswered: [] });
  });
});

describe("suggestions, the retro's own cards and Vizzy's week", () => {
  const ctx: TenantContext = { tenantId: LUMEN_US, region: "us", source: "idtoken", userId: NINA, role: "admin" };
  const suggest = (n: number, at: string) =>
    proposeAgentAction(
      ctx,
      {
        dedupeKey: `work_task.suggest|ten_lumen|t${n}|r0`,
        agent: "vizzy",
        action: "work_task.suggest",
        target: { type: "work_task", id: taskId() },
        personId: null,
        proposal: { task: { title: `Suggestion ${n}` } },
        basis: null,
        signals: [],
        review: { kind: "work_suggestion", href: "/admin/work/new" },
        requestedBy: { type: "member", id: NINA },
        expiresAt: "2026-12-20T09:00:00.000Z",
        clearDetailsOnClose: false,
        at,
      },
      { db: dbs.us },
    );

  it("reads task suggestions made since a day at the organisation's brands", async () => {
    await suggest(1, "2026-11-10T09:00:00.000Z");
    await suggest(2, "2026-11-18T09:00:00.000Z");
    const brands = await readHomeBrands({ organisationId: ORG, brandId: LUMEN_US }, stores);
    if (brands.state !== "read") throw new Error("brands");
    const r = await readTaskSuggestions(brands.value, "2026-11-15T00:00:00.000Z", (reg) => dbs[reg]);
    expect(r.state === "read" && r.value.map((a) => (a.proposal?.task as { title: string }).title)).toEqual(["Suggestion 2"]);
  });

  it("reads at most its 200 suggestions in all, a share per brand and state, and says when a share came back full", async () => {
    for (let n = 10; n < 80; n += 1) await suggest(n, `2026-11-18T09:${String(n % 60).padStart(2, "0")}:00.000Z`);
    const brands = await readHomeBrands({ organisationId: ORG, brandId: LUMEN_US }, stores);
    if (brands.state !== "read") throw new Error("brands");
    // Two brands and three states: 33 each, so 198 at most are read, and Lumen's proposed share is full.
    const r = await readTaskSuggestions(brands.value, "2026-11-15T00:00:00.000Z", (reg) => dbs[reg]);
    expect(r.state).toBe("partial");
    if (r.state !== "partial") return;
    expect(r.value).toHaveLength(33);
    expect(r.cut).toBe(1);
    expect(r.unanswered).toEqual([]);
  });

  it("reads the decisions coding agents drafted that wait, at every brand, with WORK_SIGNALS_ENABLED and Work keys on", async () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_SIGNALS_ENABLED", "true");
    const about = taskId();
    const draft = (agent: "vizzy" | "coding_agent", n: number) =>
      proposeAgentAction(
        ctx,
        {
          dedupeKey: `work_decision.draft|${about}|${n}`,
          agent,
          action: "work_decision.draft",
          target: { type: "work_log", id: `wl_${String(n).repeat(24)}` },
          personId: null,
          proposal: {
            decision: { taskId: about, ref: 55, question: `Which format ${n}?`, options: [{ id: "a", label: "Tables" }, { id: "b", label: "Lists" }], recommended: null },
            ...(agent === "coding_agent" ? { key: { id: `wk_${"a".repeat(20)}`, userId: NINA, app: "claude_code" } } : {}),
          },
          basis: null,
          signals: [],
          review: null,
          requestedBy: { type: "member", id: NINA },
          expiresAt: "2026-11-25T09:00:00.000Z",
          clearDetailsOnClose: false,
          at: "2026-11-18T09:00:00.000Z",
        },
        { db: dbs.us },
      );
    await draft("coding_agent", 1);
    await draft("vizzy", 2);
    const brands = await readHomeBrands({ organisationId: ORG, brandId: LUMEN_US }, stores);
    if (brands.state !== "read") throw new Error("brands");
    const at = (now: string) => readWaitingDrafts(brands.value, new Date(now), (reg) => dbs[reg]);
    expect(await at("2026-11-24T08:00:00.000Z")).toEqual({ state: "read", value: [{ taskId: about, ref: 55, at: "2026-11-18T09:00:00.000Z" }], unanswered: [] });
    // Past its 7 days it waits no more.
    expect(await at("2026-11-26T08:00:00.000Z")).toMatchObject({ value: [] });
    vi.stubEnv("WORK_SIGNALS_ENABLED", "");
    expect(await at("2026-11-24T08:00:00.000Z")).toEqual({ state: "off", why: "work_signals_off" });
  });

  it("reads how this copy's own repo ships only with WORK_SHIP_PATH_ENABLED on, naming a region that didn't answer", async () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
    const kept = storedPath();
    await writeWorkShipPath("us", ORG, SHIP_REPO, () => kept, stores);
    expect(await readShips(ORG, SHIP_REPO.repo.toLowerCase(), stores)).toEqual({ state: "read", value: kept.path, unanswered: [] });
    // Another organisation, another repo, or no repo named: none of it.
    expect(await readShips("org_hearth", SHIP_REPO.repo.toLowerCase(), stores)).toMatchObject({ state: "read", value: null });
    expect(await readShips(ORG, "lumen-example/site", stores)).toMatchObject({ state: "read", value: null });
    expect(await readShips(ORG, null, stores)).toMatchObject({ state: "read", value: null });
    const down = { ...stores, regionDb: (reg: Region) => (reg === "eu" ? failingFirestore(dbs.eu, { collections: [WORK_SHIP_PATHS] }) : dbs[reg]) };
    expect(await readShips(ORG, SHIP_REPO.repo.toLowerCase(), down)).toEqual({ state: "partial", value: kept.path, unanswered: ["eu"] });
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "");
    expect(await readShips(ORG, SHIP_REPO.repo.toLowerCase(), stores)).toEqual({ state: "off", why: "work_ship_path_off" });
  });

  it("reads the retro's own cards by id, a card gone as null", async () => {
    const { action } = await suggest(3, "2026-11-18T09:00:00.000Z");
    const gone = `aa_${"9".repeat(40)}` as AgentActionId;
    const r = await readRetroActions({ id: LUMEN_US, region: "us" }, [action.id, gone], dbs.us);
    expect(r.state === "read" && [r.value.get(action.id)?.id, r.value.get(gone)]).toEqual([action.id, null]);
  });

  it("reads the home brand's own Vizzy week only with VIZZY_TRACE_ENABLED on", async () => {
    vi.stubEnv("VIZZY_TRACE_ENABLED", "false");
    expect(await readVizzyHome({ id: LUMEN_US, region: "us" }, "2026-W47", dbs.us)).toEqual({ state: "off", why: "vizzy_trace_off" });
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    expect(await readVizzyHome({ id: LUMEN_US, region: "us" }, "2026-W47", dbs.us)).toEqual({ state: "read", value: null, unanswered: [] });
  });
});
