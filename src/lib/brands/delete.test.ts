import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyTag, organisationShareDescription, shareDescription } from "@/lib/connectors/shareAccess";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { DocRefLike, TransactionLike } from "@/lib/tenant/types";
import type { Region } from "@/lib/types/tenant";
import { DELETE_PLAN } from "./deletePlan";
import { ENGINE, HARBOUR, IDENTITIES_PROJECT, MadeUpCopy, MAIN, orgOf, QUAYSIDE, TIDEWELL, type MadeUpBrand } from "./testing/copy";

// Delete a brand (Work task 81), on a made-up copy (./testing/copy.ts) with one of everything a brand
// can have. Tidewell is the one deleted. Harbour and Quayside have one of everything too, and must
// come through every test without losing any of it.
const at = vi.hoisted(() => ({ copy: null as unknown as import("./testing/copy").MadeUpCopy }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id?: string) => at.copy.db(id),
}));
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => at.copy.auth }));
vi.mock("@/lib/tenant/searchIndex", () => ({ searchStoreFor: (ctx: { tenantId: string }) => at.copy.searchFor(ctx) }));

const { deleteBrand, DeletionStoppedError, lookAtBrand, STORE_SETTINGS } = await import("./delete");
const { ACCOUNTS, ADDRESSES, STEPS } = await import("./deleteSteps");
const { startBrand } = await import("./stop");
const { workScopeFor } = await import("@/lib/work/scope");
const { listTasks } = await import("@/lib/work/service");
const { addTenantMember, attachBrandToOrganisation, createOrganisationConnection, createTenant, deleteLaunch, givePart, moveBrandToNewOrganisation, newLiveId, repointBrandWork, workShipPathId } = await import("@/lib/tenant");

const WHEN = "2026-06-01T09:00:00.000Z";
const enc = { ct: "Y3Q=", iv: "aXY=", tag: "dGFn" };
const STOPPED = { status: "suspended", stoppedAt: "2026-12-29T09:00:00.000Z" };
const IDENTITIES = "CONNECTORS_IDENTITIES_PROJECT";
let copy: MadeUpCopy;
const opts = () => ({ by: "sam", stores: copy.stores });
const look = async (over: object = {}) => {
  const seen = await lookAtBrand(TIDEWELL.id, { ...opts(), ...over });
  if (!seen.ok) throw new Error(seen.why);
  return seen;
};
const remove = (over: object = {}) => deleteBrand(TIDEWELL.id, { ...opts(), ...over });

/** A new copy: Tidewell stopped yesterday, in an organisation of its own or in Quayside's. */
async function madeUp({ shared = false } = {}): Promise<MadeUpCopy> {
  copy = new MadeUpCopy();
  at.copy = copy;
  for (const brand of [MAIN, HARBOUR, QUAYSIDE]) copy.brand(brand);
  copy.brand(TIDEWELL, STOPPED);
  // Kit is only on Tidewell's list. Sam is in no other brand. Ana is in Harbour too.
  copy.person("kit", HARBOUR, [[TIDEWELL, "member"]]);
  copy.person("sam", TIDEWELL);
  copy.person("ana", TIDEWELL, [[HARBOUR, "member"]]);
  copy.person("quinn", QUAYSIDE);
  for (const brand of [HARBOUR, QUAYSIDE]) await copy.fill(brand);
  await copy.fill(TIDEWELL, orgOf(shared ? QUAYSIDE : TIDEWELL));
  if (shared) await joinQuayside();
  copy.writes = 0;
  return copy;
}

/** Tidewell is in Quayside's organisation, which gave it part of a connection. Its own first one is empty. */
async function joinQuayside(): Promise<void> {
  // So that leaving writes its name down there, for this month's AI credits.
  for (const name of ["PLANS_ENABLED", "USAGE_METER_ENABLED", "AI_CREDITS_ENABLED"]) vi.stubEnv(name, "true");
  const organisationId = orgOf(QUAYSIDE);
  Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, { organisationId });
  Object.assign(copy.control.raw("organisations", organisationId)!, { brandIds: [QUAYSIDE.id, TIDEWELL.id] });
  Object.assign(copy.control.raw("organisations", orgOf(TIDEWELL))!, { brandIds: [] });
  await partFrom(organisationId, { tenantId: TIDEWELL.id, region: "eu" });
}

/** The connection an organisation in Europe has, by id. */
const connectionOf = (organisationId: string) => [...copy.eu.cols.get("organisation_connections")!].find(([, row]) => row.organisationId === organisationId)!;

/** Give a brand part of what an organisation connected. */
async function partFrom(organisationId: string, brand: { tenantId: string; region: Region }): Promise<void> {
  const [connectionId, { connectorId }] = connectionOf(organisationId);
  const part = await givePart(
    {
      source: { organisationId, connectionId, region: "eu" },
      brand,
      record: { id: `dcn_${"p".repeat(20)}`, connectorId: String(connectorId), method: "token_fields", label: "Shared", account: "part-of-it", ownerUid: "u-quinn", grants: [{ to: "members", can: "read" }], secrets: {}, health: { state: "ok", lastOkAt: WHEN, lastCheckedAt: WHEN, lastErrorCode: null, failures: 0, pausedUntil: null }, pausedAt: null, pausedBy: null, status: "connected", createdAt: WHEN, updatedAt: WHEN, disconnectedAt: null },
      recordActivity: [{ kind: "connected", by: "u-quinn", at: WHEN, code: "part_given" }],
      by: "u-quinn",
      at: WHEN,
    },
    { regionDb: (region) => copy.dbOf(region) },
  );
  expect(part).toMatchObject({ ok: true });
}

const kept = Object.entries(DELETE_PLAN).flatMap(([place, line]) => ("stays" in line ? [place] : []));
/** Where Tidewell is still named, but for the places that are kept on purpose. */
const left = () => copy.naming(TIDEWELL).filter((where) => !kept.includes(where.slice(0, where.indexOf("/"))));

/** Nothing of Tidewell's is left. An organisation it shared may say, by its id alone, that it had part of a connection. */
function allGone(when = ""): void {
  const all = copy.all();
  const isTheirs = (where: string) => /^(eu|asia):organisation_connection(s|_activity)\//.test(where) && !all.get(where)!.replaceAll(TIDEWELL.id, "").includes(TIDEWELL.word);
  expect(left().filter((where) => !isTheirs(where)), when).toEqual([]);
}

/** All that was somebody else's before is exactly as it was, and nothing was put with them. */
function nobodyElseLost(before: Map<string, string>): void {
  const names = (text: string) => text.includes(TIDEWELL.id) || text.includes(TIDEWELL.word);
  const others = [...before].filter(([where, text]) => !names(where) && !names(text));
  expect(others.length).toBeGreaterThan(300);
  const after = copy.all();
  expect(others.flatMap(([where, text]) => (after.get(where) === text ? [] : [where]))).toEqual([]);
  expect([...after].flatMap(([where, text]) => (before.has(where) || names(where) || names(text) ? [] : [where]))).toEqual([]);
}

const WORK = ["work_tasks", "work_log", "work_plans", "work_sessions", "work_session_notes"] as const;
/** What is on any team's list for a brand, whoever's list that is, by where it is. */
const workOf = (brand: MadeUpBrand) => new Map<string, Record<string, unknown>>(WORK.flatMap((c) => [...copy.eu.cols.get(c)!].filter(([, row]) => row.brandId === brand.id || row.about === brand.word).map(([id, row]) => [`${c}/${id}`, structuredClone(row)] as const)));

/** Harbour was in Tidewell's organisation, and its move out stopped part way: what it has there still, of every kind or of these. */
function harbourLeft(...kinds: Array<(typeof WORK)[number] | "early">): Map<string, Record<string, unknown>> {
  const all: readonly string[] = kinds.length ? kinds : [...WORK, "early"];
  for (const where of workOf(HARBOUR).keys()) {
    const [c, id] = where.split("/") as [string, string];
    if (all.includes(id.endsWith("-early") ? "early" : c)) copy.eu.raw(c, id)!.organisationId = orgOf(TIDEWELL);
  }
  return workOf(HARBOUR);
}

/** All of it is still there, word for word, in Harbour's own organisation or the one it is in. */
function backHome(theirs: Map<string, Record<string, unknown>>, when = "", home = orgOf(HARBOUR)): void {
  // What a move writes on a task and a row: a new number, and that it moved.
  const words = ({ ref: _, recent: _r, shown: _s, updatedAt: _u, ...row }: Record<string, unknown>) => ({ ...row, organisationId: home });
  const now = workOf(HARBOUR);
  for (const [where, row] of theirs) expect(now.get(where) && [now.get(where)!.organisationId, words(now.get(where)!)], `${when}: ${where}`).toEqual([home, words(row)]);
}

/** As somebody with the script moves a brand, and takes its Work along. */
async function moveInto(brand: MadeUpBrand, to: string): Promise<string> {
  const from = String(copy.control.raw("tenants", brand.id)?.organisationId);
  const moved = await attachBrandToOrganisation(brand.id, to, { actor: "script:alex", maxBrands: null });
  if (moved === "moved") await repointBrandWork({ tenantId: brand.id, region: brand.region }, from, to, "script:alex", copy.stores);
  return moved;
}

/** Something that happens the moment one of its steps is done. */
function after(step: keyof typeof STEPS, what: () => Promise<unknown>): void {
  const real = STEPS[step].remove;
  vi.spyOn(STEPS[step], "remove").mockImplementationOnce(async (run) => {
    await real(run);
    await what();
  });
}

/** Every word shown to whoever runs this. */
const said: string[] = [];
const words = (...lines: string[]) => void said.push(...lines);

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-30T10:00:00Z"), toFake: ["Date"] });
  vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", MAIN.id);
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "example-project");
  for (const name of STORE_SETTINGS) vi.stubEnv(name, "");
  for (const name of ["VIZZY_MEMORY_BANK_ID", "ROOT_AGENT_RESOURCE_ID"]) vi.stubEnv(name, "4242");
  vi.stubEnv(IDENTITIES, IDENTITIES_PROJECT);
  for (const how of ["log", "warn", "error"] as const) vi.spyOn(console, how).mockImplementation(() => {});
  await madeUp();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Delete a brand", () => {
  it("takes one of everything from every place, and nothing of anybody else's", async () => {
    // More of one kind of history than of the other, so each is seen to be counted as itself.
    for (const n of [1, 2, 3]) copy.eu.seed("ontology_events", `tidewell-more-${n}`, { tenantId: TIDEWELL.id });
    const before = copy.all();
    const seen = await look();
    // The made-up brand has something in every place that is counted, so none is passed over unseen.
    expect(seen).toMatchObject({ inTheWay: [], empty: 0, shared: null });
    expect(copy.all()).toEqual(before);
    expect(copy.writes).toBe(0);

    const done = await remove();
    if (!done.ok) throw new Error(done.why);
    expect(left()).toEqual([]);
    nobodyElseLost(before);
    // What it says beforehand is what goes, but for these: an account, only when it is known nobody else has it, and marks.
    const { "control:loop_lane": marks, [ACCOUNTS]: accounts, ...rest } = done.deleted;
    expect([marks, accounts, done.audited]).toEqual([2, 1, true]);
    expect(rest).toEqual(Object.fromEntries(seen.there.map(({ place, n }) => [place, n])));
    expect(rest).toMatchObject({ [ADDRESSES]: 2, "regional:data_connection_activity": 3 });
    // What stays has its id and its addresses, never what it was called.
    expect([...copy.all()].flatMap(([where, text]) => (text.includes("tidewell bikes") ? [where] : []))).toEqual([]);
    expect(new Set(copy.naming(TIDEWELL).map((where) => where.slice(0, where.indexOf("/"))))).toEqual(new Set(["control:site_addresses", "control:organisation_changes", "control:domain_grants", "control:audit_events"]));
  });

  it("deletes the accounts of people in no other brand, and gives the others the next one they are in", async () => {
    expect((await look()).people).toEqual({ deleted: 1, moved: 1, leaving: 1, ownerless: [] });
    await expect(remove()).resolves.toMatchObject({ deleted: { [ACCOUNTS]: 1, "control:tenant_users": 3 } });
    expect([...copy.accounts]).toEqual([
      ["u-kit", { email: "kit@people.test", claims: { tenant_id: HARBOUR.id, region: "eu", role: "admin" } }],
      // Ana was an admin here and is a member there.
      ["u-ana", { email: "ana@people.test", claims: { tenant_id: HARBOUR.id, region: "eu", role: "member" } }],
      ["u-quinn", { email: "quinn@people.test", claims: { tenant_id: QUAYSIDE.id, region: "eu", role: "admin" } }],
    ]);
    expect([...copy.control.cols.get("tenant_users")!.keys()].sort()).toEqual([`${HARBOUR.id}_u-ana`, `${HARBOUR.id}_u-kit`, `${QUAYSIDE.id}_u-quinn`]);
  });

  it("takes a founder's account and their place, also when they left before their sign-in was done", async () => {
    // As making a brand with a sign-up link leaves it, before the door has put the brand on the account.
    Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, { ownerId: "u-fern", signupLink: { id: "sul_1" } });
    copy.accounts.set("u-fern", { email: "fern@people.test", claims: { google_id: "1001" } });
    copy.control.seed("tenant_users", `${TIDEWELL.id}_u-fern`, { userId: "u-fern", tenantId: TIDEWELL.id, role: "admin", joinedAt: WHEN });
    copy.control.seed("signup_places", "u-fern", { tenantId: TIDEWELL.id, at: WHEN });
    // Sam and Fern go, Ana moves, and Kit only leaves.
    expect((await look()).people).toEqual({ deleted: 2, moved: 1, leaving: 1, ownerless: [] });
    await expect(remove()).resolves.toMatchObject({ ok: true, deleted: { [ACCOUNTS]: 2 } });
    expect([...copy.accounts.keys()]).toEqual(["u-kit", "u-ana", "u-quinn"]);
    expect(copy.control.raw("signup_places", "u-fern")).toBeUndefined();
    expect(left()).toEqual([]);
  });

  it("picks an open brand before a stopped one, the one joined first, and never one that is going too", async () => {
    copy.person("bo", TIDEWELL, [[HARBOUR, "member"], [QUAYSIDE, "admin"]]);
    copy.person("cy", TIDEWELL, [[MAIN, "member"], [HARBOUR, "member"]]);
    copy.person("di", TIDEWELL, [[MAIN, "member"]]);
    copy.person("ed", TIDEWELL, [[HARBOUR, "admin"]]);
    Object.assign(copy.control.raw("tenants", HARBOUR.id)!, STOPPED);
    Object.assign(copy.control.raw("tenants", MAIN.id)!, { ...STOPPED, deletingAt: "2026-12-30T09:00:00.000Z" });
    expect((await look()).people).toEqual({ deleted: 2, moved: 4, leaving: 1, ownerless: [] });
    await remove();
    const home = (name: string) => copy.accounts.get(`u-${name}`)?.claims?.tenant_id;
    expect(["bo", "cy", "di", "ed", "ana", "sam"].map(home)).toEqual([QUAYSIDE.id, HARBOUR.id, undefined, HARBOUR.id, HARBOUR.id, undefined]);

    // Of two open ones, the one joined first, whatever order they are read in.
    await madeUp();
    copy.person("flo", TIDEWELL, [[HARBOUR, "member"], [QUAYSIDE, "member"]]);
    copy.person("gus", TIDEWELL, [[HARBOUR, "member"], [QUAYSIDE, "member"]]);
    Object.assign(copy.control.raw("tenant_users", `${HARBOUR.id}_u-flo`)!, { joinedAt: "2026-12-01T09:00:00.000Z" });
    await remove();
    expect(["flo", "gus"].map(home)).toEqual([QUAYSIDE.id, HARBOUR.id]);
  });

  it("leaves an organisation it shares first, with its own Work, and the rest is as it was there", async () => {
    await madeUp({ shared: true });
    const before = copy.all();
    const organisation = orgOf(QUAYSIDE);
    expect(await look()).toMatchObject({ shared: { organisationId: organisation, tasks: 1 }, inTheWay: [] });
    await expect(remove()).resolves.toMatchObject({ ok: true, deleted: { "regional:work_tasks": 1, "regional:work_sessions": 1 } });
    allGone();
    // The connection's own history says that brand had part of it, by id, for the ones still there.
    expect(left().length).toBeGreaterThan(0);
    nobodyElseLost(before);
    expect(copy.control.raw("organisations", organisation)).toMatchObject({ brandIds: [QUAYSIDE.id], plan: "pro", formerBrands: [] });
    expect(copy.control.raw("organisations", orgOf(TIDEWELL))).toBeUndefined();
    const inIt = (collection: string) => copy.eu.dump(collection).filter((row) => row.organisationId === organisation);
    expect(inIt("work_tasks").map((task) => task.title)).toEqual(["Fix the quayside page"]);
    // The part it had of a shared connection is over, and the connection isn't.
    expect(inIt("organisation_connections")).toEqual([expect.objectContaining({ status: "connected", parts: [] })]);
  });

  it("takes both of its organisations when it has had two, and counts what is in each", async () => {
    const second = `${orgOf(TIDEWELL)}_x7k2p9`;
    copy.control.seed("organisations", second, { ...copy.control.raw("organisations", orgOf(TIDEWELL))! });
    Object.assign(copy.control.raw("organisations", orgOf(TIDEWELL))!, { brandIds: [] });
    Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, { organisationId: second });
    await copy.work(TIDEWELL, second);
    // One is about a whole business task in the other. Both go, so that is nobody else's.
    copy.eu.seed("work_tasks", "wt_whole", { organisationId: second, brandId: null, title: "Renew the tidewell lease" });
    copy.eu.seed("work_log", "about-it", { organisationId: orgOf(TIDEWELL), brandId: null, taskId: "wt_whole", about: "tidewell" });
    expect(await look()).toMatchObject({ there: expect.arrayContaining([{ place: "regional:work_tasks", n: 3 }]), leftBehind: [] });
    await expect(remove()).resolves.toMatchObject({ ok: true, deleted: { "regional:work_tasks": 3 } });
    expect(left()).toEqual([]);
  });

  it("never leaves its Work with another brand that has its first organisation now", async () => {
    await madeUp({ shared: true });
    Object.assign(copy.control.raw("tenants", HARBOUR.id)!, { organisationId: orgOf(TIDEWELL) });
    Object.assign(copy.control.raw("organisations", orgOf(TIDEWELL))!, { brandIds: [HARBOUR.id] });
    copy.eu.seed("work_tasks", "theirs", { organisationId: orgOf(TIDEWELL), brandId: HARBOUR.id, title: "Ours now" });
    await expect(remove()).resolves.toMatchObject({ ok: true, deleted: { "regional:work_tasks": 1 } });
    expect(copy.control.raw("organisations", orgOf(TIDEWELL))).toMatchObject({ brandIds: [HARBOUR.id] });
    expect(copy.eu.dump("work_tasks").filter((task) => task.organisationId === orgOf(TIDEWELL)).map((task) => task.title)).toEqual(["Ours now"]);
    expect(copy.eu.dump("work_tasks").filter((task) => task.brandId === TIDEWELL.id)).toEqual([]);
  });

  it("gives up its domains on the log of who has them, once for each way it had one", async () => {
    Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, {
      emailSenderConfig: { domains: [{ domain: "Tidewell.test", status: "verified", addedAt: WHEN }] },
      allowedOrigins: ["https://tidewell.test", "https://www.tidewell.test", "https://tidewell.test:8443"],
      pageTagOrigins: ["https://tidewell.test"],
    });
    await remove();
    const rows = copy.control.dump("domain_grants").filter((row) => row.action);
    expect(rows.map(({ tenantId, host, action, use, method }) => [tenantId, host, action, use ?? method ?? "web"])).toEqual([
      [TIDEWELL.id, "tidewell.test", "revoke", "sending"],
      [TIDEWELL.id, "tidewell.test", "revoke", "web"],
      [TIDEWELL.id, "www.tidewell.test", "revoke", "web"],
      [TIDEWELL.id, "tidewell.test", "revoke", "page_tag"],
    ]);
  });
});

describe("a run that stops half way", () => {
  // Each write in turn is turned down once: in any database, a bucket, BigQuery, Firebase Auth, the
  // search index, or at Google.
  it.each([
    ["in an organisation of its own", { shared: false }],
    ["in one it shares", { shared: true }],
  ])("is carried on by the next, wherever it stopped: %s", { timeout: 60_000 }, async (_, world) => {
    /** What the audit log's lines add up to, but for what a run again writes more of: that it ended a connection. */
    const inAll = () => {
      const sums: Record<string, number> = {};
      for (const { entry } of copy.audit) for (const [place, k] of Object.entries(entry.deleted as Record<string, number>)) if (!place.endsWith("connection_activity")) sums[place] = (sums[place] ?? 0) + k;
      return sums;
    };
    await madeUp(world);
    await remove();
    const [writes, whole] = [copy.writes, inAll()];
    expect(writes).toBeGreaterThan(180);
    expect(Object.keys(whole).length).toBeGreaterThan(130);
    const stoppedAt = new Set<string>();
    const codes = new Set<string>();
    for (let n = 1; n <= writes; n++) {
      await madeUp(world);
      const before = copy.all();
      copy.failAt = n;
      const first = await remove().catch((err: unknown) => err);
      const [began, ended] = copy.audit.map(({ entry }) => entry);
      expect(began, `write ${n}`).toMatchObject({ status: "initiated", deleted: {} });
      if (first instanceof Error) {
        expect(ended, `write ${n}`).toMatchObject({ status: "failed", step: expect.any(String), error: expect.stringMatching(/^[\w/-]{1,80}$/) });
        stoppedAt.add(String(ended!.step));
        codes.add(String(ended!.error));
        // Nothing had gone when it couldn't even begin, and only then.
        expect([first instanceof DeletionStoppedError, copy.control.raw("tenants", TIDEWELL.id)?.deletingAt !== undefined || !copy.control.raw("tenants", TIDEWELL.id)], `write ${n}`).toEqual(ended!.step === "begin" ? [false, false] : [true, true]);
        if (first instanceof DeletionStoppedError) words(first.what);
        // Work hides what is for a stopped brand only while that is on the organisation's list.
        for (const [where, row] of workOf(TIDEWELL)) expect(copy.control.raw("organisations", String(row.organisationId))?.brandIds ?? [], `write ${n}: ${where}`).toEqual(row.organisationId === orgOf(QUAYSIDE) ? expect.arrayContaining([TIDEWELL.id]) : expect.not.arrayContaining([QUAYSIDE.id]));
        copy.failAt = null;
        vi.setSystemTime(Date.now() + 60_000);
        await expect(remove(), `after write ${n}`).resolves.toMatchObject({ ok: true, audited: true });
        expect(inAll(), `write ${n}`).toEqual(whole);
      } else {
        expect(first, `write ${n}`).toMatchObject({ ok: true });
      }
      allGone(`write ${n}`);
      nobodyElseLost(before);
      expect([copy.accounts.has("u-sam"), copy.accounts.get("u-ana")?.claims?.tenant_id], `write ${n}`).toEqual([false, HARBOUR.id]);
    }
    // Every kind of step that writes was stopped at least once. Ending what it connected leaves this one nothing.
    const all = ["begin", ...Object.keys(STEPS)].filter((step) => step !== "addresses");
    expect([...stoppedAt].sort()).toEqual(all.sort());
    // The audit log has the database's own number for it, never its words.
    expect([...codes]).toContain("14");
  });

  it("can't be started again from the first thing that goes, and says so", async () => {
    copy.failAt = 3;
    await expect(remove()).rejects.toThrow(DeletionStoppedError);
    copy.failAt = null;
    expect(copy.control.raw("tenants", TIDEWELL.id)).toMatchObject({ status: "suspended", deletingAt: "2026-12-30T10:00:00.000Z" });
    await expect(startBrand(TIDEWELL.id, { actor: "script:sam" })).resolves.toEqual({ ok: false, why: "deleting" });
    // The day's wait isn't asked for again.
    expect(await look()).toMatchObject({ inTheWay: [], brand: { deletingAt: "2026-12-30T10:00:00.000Z" } });
  });

  it("carries on when only its record was left, and never asks for a day since that began", async () => {
    copy.failAt = null;
    await remove();
    const again = await lookAtBrand(TIDEWELL.id, opts());
    expect(again).toMatchObject({ ok: true, brand: null, deletedAt: "2026-12-30T10:00:00.000Z", there: [], inTheWay: [], byHand: [], people: { deleted: 0, moved: 0, leaving: 0 } });
    // An answer to one of its last emails came in since.
    copy.eu.seed("email_events", "late", { tenantId: TIDEWELL.id, email: "sam@people.test" });
    copy.eu.seed("campaigns/tidewell-1/knowledge_pages", "late", { tenantId: TIDEWELL.id });
    expect(await look()).toMatchObject({ there: [{ place: "regional:campaigns/{campaignId}/knowledge_pages", n: 1 }, { place: "regional:email_events", n: 1 }] });
    await expect(remove()).resolves.toMatchObject({ ok: true, deleted: { "regional:email_events": 1, "regional:campaigns/{campaignId}/knowledge_pages": 1 } });
    expect(left()).toEqual([]);
  });

  it("looks once more when its record has gone, for what came in meanwhile", async () => {
    // Something arrives the moment before the record goes, after its place was emptied.
    copy.stores.audit.put = async (path, body) => {
      copy.audit.push({ path, entry: JSON.parse(body) });
    };
    const organisation = STEPS.organisation.remove;
    vi.spyOn(STEPS.organisation, "remove").mockImplementation(async (run) => {
      await organisation(run);
      copy.eu.seed("email_events", "late", { tenantId: TIDEWELL.id });
      copy.eu.seed("ontology_events", "late", { tenantId: TIDEWELL.id });
      await copy.live.putFiles(newLiveId(TIDEWELL.id), new Map([["index.html", { data: new TextEncoder().encode("tidewell"), type: "text/html" }]]));
      copy.eu.seed("campaigns/tidewell-new/knowledge_pages", "late", { tenantId: TIDEWELL.id });
      copy.control.seed("work_keys", "late", { brandId: TIDEWELL.id });
      await copy.search.storeFor({ tenantId: TIDEWELL.id }).putSource({ sourceKey: "late", kind: "article", ref: "late", hash: "h", chunks: 0, embedded: false, indexedAt: WHEN }, [], 0);
      await addTenantMember("u-ana", TIDEWELL.id, "admin");
    });
    await remove();
    expect(left()).toEqual([]);
  });

  it("takes along an organisation that only became its own as it was about to go", async () => {
    // Harbour shares Tidewell's, and is the last other brand there. It moves out after everything has gone but the record.
    await moveInto(HARBOUR, orgOf(TIDEWELL));
    copy.eu.seed("work_tasks", "wt_whole", { organisationId: orgOf(TIDEWELL), brandId: null, title: "Renew the tidewell lease" });
    after("organisation", () => moveInto(HARBOUR, orgOf(HARBOUR)));
    const theirs = workOf(HARBOUR);
    await expect(remove()).rejects.toThrow("Run this again to take it along.");
    expect(copy.control.raw("tenants", TIDEWELL.id)).toMatchObject({ deletingAt: expect.any(String) });
    expect(copy.audit.at(-1)?.entry).toMatchObject({ status: "failed", step: "record", error: "organisation_emptied" });
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect([copy.eu.raw("work_tasks", "wt_whole"), copy.control.raw("organisations", orgOf(TIDEWELL)), copy.control.raw("tenants", TIDEWELL.id)]).toEqual([undefined, undefined, undefined]);
    backHome(theirs);
  });

  it("run twice at once, it all goes once", async () => {
    const before = copy.all();
    const [one, two] = await Promise.all([remove(), remove()]);
    if (!one.ok || !two.ok) throw new Error("one of them was refused");
    allGone();
    nobodyElseLost(before);
    const total = (place: string) => (one.deleted[place] ?? 0) + (two.deleted[place] ?? 0);
    expect(["control:tenants", ACCOUNTS].map(total)).toEqual([1, 1]);
  });
});

describe("an organisation that isn't only its own", () => {
  const BY_HAND = `Put that record right first, by hand: organisations/${orgOf(QUAYSIDE)} of the control database, with every brand that is in it in brandIds.`;
  const putRightByHand = async () => void Object.assign(copy.control.raw("organisations", orgOf(QUAYSIDE))!, { brandIds: [QUAYSIDE.id, TIDEWELL.id] });
  const refused = async () => {
    const before = copy.all();
    const done = await remove();
    expect(copy.all()).toEqual(before);
    if (done.ok) throw new Error("it was deleted");
    expect(await look()).toMatchObject({ inTheWay: [done.why] });
    words(done.why);
    return done.why;
  };

  /** What is wrong, what it says, and what it says to do about it. */
  const wrong: Array<[string, (o: Record<string, unknown>) => void, string, () => Promise<void>]> = [
    [
      "leaves out a brand that is in it",
      (o) => void (o.brandIds = [TIDEWELL.id]),
      `Its organisation, ${orgOf(QUAYSIDE)}, isn't in order: ${QUAYSIDE.id} is in it by its own record, and not on its list, so what is theirs would go too. Put it back on the list first, with scripts/move-brand.ts --tenant ${QUAYSIDE.id} --to ${orgOf(QUAYSIDE)}.`,
      async () => void expect(await attachBrandToOrganisation(QUAYSIDE.id, orgOf(QUAYSIDE), { actor: "script:alex", maxBrands: null })).toBe("moved"),
    ],
    ["is missing", (o) => void delete o.brandIds, `Its organisation, ${orgOf(QUAYSIDE)}, has no record that can be read, and ${QUAYSIDE.id} is in it by its own record, so what is theirs would go too. ${BY_HAND}`, putRightByHand],
    ["isn't one", (o) => void (o.brandIds = { 0: QUAYSIDE.id }), `Its organisation, ${orgOf(QUAYSIDE)}, has no record that can be read, and ${QUAYSIDE.id} is in it by its own record, so what is theirs would go too. ${BY_HAND}`, putRightByHand],
  ];
  it.each(wrong)("stops it before anything goes when its list of brands %s, until that is put right", async (_, damage, says, putRight) => {
    await madeUp({ shared: true });
    damage(copy.control.raw("organisations", orgOf(QUAYSIDE))!);
    expect(await refused()).toBe(says);
    await putRight();
    const before = copy.all();
    await expect(remove()).resolves.toMatchObject({ ok: true });
    allGone();
    nobodyElseLost(before);
  });

  it("stops it when that has no record, or another brand says it is in its first one", async () => {
    await madeUp({ shared: true });
    copy.control.cols.get("organisations")!.delete(orgOf(QUAYSIDE));
    expect(await refused()).toContain(`has no record that can be read, and ${QUAYSIDE.id} is in it by its own record`);
    await madeUp();
    for (const { id } of [HARBOUR, QUAYSIDE]) Object.assign(copy.control.raw("tenants", id)!, { organisationId: orgOf(TIDEWELL) });
    expect(await refused()).toContain(`${HARBOUR.id}, ${QUAYSIDE.id} are in it by their own records, and not on its list, so what is theirs would go too. Put each back on the list first`);
    // Nobody else points at one whose list can't be read.
    await madeUp();
    delete copy.control.raw("organisations", orgOf(TIDEWELL))!.brandIds;
    expect(await refused()).toContain("has no list of brands that can be read, so this can't tell who else is in it");
  });

  it("stops when that comes to light part way, and takes nothing more", async () => {
    after("connections", async () => void Object.assign(copy.control.raw("tenants", HARBOUR.id)!, { organisationId: orgOf(TIDEWELL) }));
    const theirs = workOf(HARBOUR);
    const cut = await remove().catch((err: unknown) => err);
    expect((cut as Error).message).toContain(`${HARBOUR.id} is in it by its own record`);
    expect(copy.audit.at(-1)?.entry).toMatchObject({ status: "failed", step: "leave", error: "organisation_tangled" });
    expect([copy.control.raw("tenants", TIDEWELL.id) !== undefined, workOf(TIDEWELL).size]).toEqual([true, 6]);
    Object.assign(copy.control.raw("tenants", HARBOUR.id)!, { organisationId: orgOf(HARBOUR) });
    await expect(remove()).resolves.toMatchObject({ ok: true });
    allGone();
    backHome(theirs);
  });

  it.each([
    ["all of it", [], 6],
    ["only its tasks, not what is kept about them", ["work_tasks"], 1],
    ["only what is kept about its tasks", ["work_log", "work_plans"], 2],
    ["only its plans", ["work_plans"], 1],
    ["only a row from before the task named it", ["early"], 1],
    ["only its coding sessions", ["work_sessions"], 1],
    ["only their closing notes", ["work_session_notes"], 1],
  ] as const)("gives back the Work another brand left there when it moved out, before it goes: %s", async (_, kinds, n) => {
    const theirs = harbourLeft(...kinds);
    const seen = await look();
    expect(seen).toMatchObject({ inTheWay: [], leftBehind: [{ organisationId: orgOf(TIDEWELL), brand: { id: HARBOUR.id }, to: orgOf(HARBOUR), n }] });
    await expect(remove()).resolves.toMatchObject({ ok: true });
    backHome(theirs);
    expect(workOf(TIDEWELL).size).toBe(0);
    expect(copy.control.raw("tenants", TIDEWELL.id)).toBeUndefined();
  });

  it("loses none of that, whichever write is turned down while it goes back", { timeout: 60_000 }, async () => {
    const real = STEPS.leave.remove;
    const world = async () => {
      await madeUp();
      harbourLeft();
      for (const n of [2, 3]) copy.eu.seed("work_plans", `harbour-plan-${n}`, { ...copy.eu.raw("work_plans", "harbour-work_plans")!, version: n });
      return workOf(HARBOUR);
    };
    await world();
    let last = 0;
    vi.spyOn(STEPS.leave, "remove").mockImplementationOnce(async (run) => {
      await real(run);
      last = copy.writes;
    });
    await remove();
    expect(last).toBeGreaterThan(12);
    let stopped = 0;
    for (let n = 1; n <= last; n++) {
      const theirs = await world();
      copy.failAt = n;
      if (await remove().then(() => false, () => true)) {
        stopped += 1;
        copy.failAt = null;
        vi.setSystemTime(Date.now() + 60_000);
        await expect(remove(), `after write ${n}`).resolves.toMatchObject({ ok: true });
      }
      backHome(theirs, `write ${n}`);
      expect([workOf(TIDEWELL).size, copy.control.raw("tenants", TIDEWELL.id)], `write ${n}`).toEqual([0, undefined]);
    }
    expect(stopped).toBeGreaterThan(12);
  });

  it("sends what is about a whole business task to the organisation that has the task", async () => {
    copy.eu.seed("work_tasks", "wt_whole", { organisationId: orgOf(QUAYSIDE), brandId: null, title: "Renew the lease" });
    for (const c of ["work_log", "work_plans"]) copy.eu.seed(c, "whole", { organisationId: orgOf(TIDEWELL), brandId: null, taskId: "wt_whole" });
    // Tidewell's own whole business task stays with its organisation, and goes with it.
    copy.eu.seed("work_tasks", "wt_own", { organisationId: orgOf(TIDEWELL), brandId: null, title: "Paint the shed" });
    copy.eu.seed("work_log", "own", { organisationId: orgOf(TIDEWELL), brandId: HARBOUR.id, taskId: "wt_own" });
    expect((await look()).leftBehind).toEqual([{ organisationId: orgOf(TIDEWELL), brand: null, to: orgOf(QUAYSIDE), n: 2 }]);
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(["work_log", "work_plans"].map((c) => copy.eu.raw(c, "whole"))).toMatchObject([{ organisationId: orgOf(QUAYSIDE) }, { organisationId: orgOf(QUAYSIDE) }]);
    expect([copy.eu.raw("work_tasks", "wt_own"), copy.eu.raw("work_log", "own")]).toEqual([undefined, undefined]);
  });

  it("goes by whose a task is, not by the brand a row about it names", async () => {
    // Harbour wrote these about a task that is Tidewell's now, and one that was deleted. The first go with the task.
    const [task] = [...copy.eu.cols.get("work_tasks")!].find(([, row]) => row.brandId === TIDEWELL.id)!;
    copy.eu.seed("work_log", "was-theirs", { organisationId: orgOf(TIDEWELL), brandId: HARBOUR.id, taskId: task });
    copy.eu.seed("work_log", "still-theirs", { organisationId: orgOf(TIDEWELL), brandId: HARBOUR.id, taskId: "wt_deleted" });
    copy.eu.seed("work_log", "about-none", { organisationId: orgOf(TIDEWELL), brandId: HARBOUR.id, taskId: null });
    expect((await look()).leftBehind).toMatchObject([{ brand: { id: HARBOUR.id }, n: 2 }]);
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(["was-theirs", "still-theirs", "about-none"].map((id) => copy.eu.raw("work_log", id)?.organisationId)).toEqual([undefined, orgOf(HARBOUR), orgOf(HARBOUR)]);
  });

  it("stops while Work of another brand can't be read here, before anything of its goes", async () => {
    const theirs = harbourLeft();
    const newer = `wt_${"n".repeat(20)}`;
    copy.eu.seed("work_tasks", newer, { organisationId: orgOf(TIDEWELL), brandId: HARBOUR.id, title: "From a newer build", status: "a status this build doesn't know" });
    const cut = await remove().catch((err: unknown) => err);
    expect(cut).toBeInstanceOf(DeletionStoppedError);
    expect((cut as Error).message).toContain(`Work of ${HARBOUR.id} is still in its organisation, and couldn't be taken to where it belongs.`);
    words((cut as Error).message);
    expect(copy.audit.at(-1)?.entry).toMatchObject({ status: "failed", step: "leave", error: "others_work_left" });
    expect([copy.eu.raw("work_tasks", newer) !== undefined, workOf(TIDEWELL).size]).toEqual([true, 6]);
    // The version the copy itself runs can read it.
    Object.assign(copy.eu.raw("work_tasks", newer)!, { ...[...copy.eu.cols.get("work_tasks")!.values()].find((row) => row.brandId === HARBOUR.id)!, organisationId: orgOf(TIDEWELL), title: "From a newer build" });
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(copy.eu.raw("work_tasks", newer)).toMatchObject({ organisationId: orgOf(HARBOUR) });
    backHome(theirs);
  });

  it("asks for somewhere to take that to first, when the other brand has no organisation", async () => {
    const theirs = harbourLeft();
    delete copy.control.raw("tenants", HARBOUR.id)!.organisationId;
    Object.assign(copy.control.raw("organisations", orgOf(HARBOUR))!, { brandIds: [QUAYSIDE.id] });
    expect(await refused()).toBe(`${HARBOUR.id} left some of its Work in ${orgOf(TIDEWELL)}, and has no organisation to take it to. Give it one first, with scripts/move-brand.ts --tenant ${HARBOUR.id} --to new --plan <plan>.`);
    const moved = await moveBrandToNewOrganisation(HARBOUR.id, { plan: "free", actor: "script:alex", takeUp: null });
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(new Set([...theirs.keys()].map((where) => workOf(HARBOUR).get(where)?.organisationId))).toEqual(new Set([moved!.organisationId]));

    // It comes to light part way too, before anything there goes.
    await madeUp();
    harbourLeft();
    after("connections", async () => {
      delete copy.control.raw("tenants", HARBOUR.id)!.organisationId;
      Object.assign(copy.control.raw("organisations", orgOf(HARBOUR))!, { brandIds: [QUAYSIDE.id] });
    });
    await expect(remove()).rejects.toThrow(`${HARBOUR.id} left some of its Work in ${orgOf(TIDEWELL)}, and has no organisation to take it to.`);
    expect([copy.audit.at(-1)?.entry.error, workOf(HARBOUR).size, workOf(TIDEWELL).size]).toEqual(["others_work_left", 6, 6]);
  });

  it("lets what a brand that is gone left there go with it", async () => {
    copy.eu.seed("work_tasks", "wt_nobodys", { organisationId: orgOf(TIDEWELL), brandId: "ten_longgone", title: "Nobody's" });
    expect((await look()).leftBehind).toEqual([]);
    await remove();
    expect(copy.eu.raw("work_tasks", "wt_nobodys")).toBeUndefined();
  });

  it("stops before anything it keeps goes when a task of its can't be read here, and never says Deleted", async () => {
    await madeUp({ shared: true });
    copy.eu.seed("work_tasks", "wt_newer", { organisationId: orgOf(QUAYSIDE), brandId: TIDEWELL.id, title: "From a newer build", ref: 77, status: "a status this build doesn't know" });
    const cut = await remove().catch((err: unknown) => err);
    expect(cut).toBeInstanceOf(DeletionStoppedError);
    expect((cut as Error).message).toContain(`1 of its tasks couldn't be taken out of ${orgOf(QUAYSIDE)}: this copy of the code can't read them.`);
    words((cut as Error).message);
    expect(copy.audit.at(-1)?.entry).toMatchObject({ status: "failed", step: "leave", error: "tasks_unread" });
    expect(copy.eu.dump("signups").some((r) => r.tenantId === TIDEWELL.id)).toBe(true);
    copy.eu.cols.get("work_tasks")!.delete("wt_newer");
    await expect(remove()).resolves.toMatchObject({ ok: true });
    allGone();
  });

  it("goes whole when it kept more long plans than a transaction takes", async () => {
    for (let i = 0; i < 300; i++) copy.eu.seed("work_plans", `wp_long_${i}`, { organisationId: orgOf(TIDEWELL), brandId: TIDEWELL.id, taskId: "t", text: "x".repeat(40_000) });
    // Firestore turns one down past 10 MiB, and what is deleted counts.
    const real = copy.eu.runTransaction.bind(copy.eu);
    copy.eu.runTransaction = ((fn: (txn: TransactionLike) => Promise<unknown>) =>
      real(async (txn) => {
        let bytes = 0;
        const weigh = (ref: DocRefLike) => void (bytes += String(copy.eu.raw("work_plans", ref.id)?.text ?? "").length);
        const out = await fn({ ...txn, get: (ref) => txn.get(ref), create: (ref, d) => txn.create(ref, d), set: (ref, d) => txn.set(ref, d), update: (ref, d) => (weigh(ref), txn.update(ref, d)), delete: (ref) => (weigh(ref), txn.delete(ref)) });
        if (bytes > 10 * 1024 * 1024) throw Object.assign(new Error("3 INVALID_ARGUMENT: Transaction too big. Decrease transaction size."), { code: 3 });
        return out;
      })) as typeof copy.eu.runTransaction;
    await expect(remove()).resolves.toMatchObject({ ok: true });
    allGone();
  });
});

describe("an organisation it shares", () => {
  const org = orgOf(QUAYSIDE);
  beforeEach(async () => void (await madeUp({ shared: true })));

  it("is said to be nobody's when the account of its only owner goes with the brand, and only then", async () => {
    const owners = (...ownerIds: string[]) => Object.assign(copy.control.raw("organisations", org)!, { ownerIds });
    Object.assign(copy.control.raw("organisations", orgOf(TIDEWELL))!, { ownerIds: ["u-sam"] });
    expect((await look()).people.ownerless).toEqual([]);
    owners("u-sam");
    expect((await look()).people.ownerless).toEqual([org]);
    // Ana keeps an account: hers goes on in another brand.
    owners("u-sam", "u-ana");
    expect((await look()).people.ownerless).toEqual([]);
  });

  it("shows nobody there any of its Work, before, after, or when a write is turned down on the way", async () => {
    // Somebody in Quayside who owns nothing sees what is for Quayside, while there are two brands.
    const shown = async () => {
      const scope = await workScopeFor({ tenantId: QUAYSIDE.id, region: "eu", userId: "u-new", role: "member", source: "idtoken" });
      if (!scope.ok) throw new Error(scope.why);
      return JSON.stringify(await listTasks(scope.scope, { brand: null, status: "all", stage: null, mustHave: false, due: false, kind: null }));
    };
    expect(await shown()).toContain("Fix the quayside page");
    let n = 0;
    for (let done = false; !done; n++) {
      await madeUp({ shared: true });
      const real = STEPS.leave.remove;
      vi.spyOn(STEPS.leave, "remove").mockImplementationOnce(async (run) => {
        copy.failAt = copy.writes + n + 1;
        await real(run);
        // Every write of this step has been turned down once.
        done = copy.writes < copy.failAt;
        copy.failAt = null;
      });
      await remove().catch(() => {});
      copy.failAt = null;
      expect(await shown(), `write ${n + 1}`).not.toContain("tidewell");
      await remove();
      expect(await shown(), `after write ${n + 1}`).not.toContain("tidewell");
    }
    expect(n).toBeGreaterThan(8);
  });

  it("takes along what a move that stopped part way left in another it was in before, apart from its tasks", async () => {
    const was = orgOf(HARBOUR);
    copy.control.seed("organisation_changes", "was-there", { organisationId: was, kind: "brand.joined", tenantId: TIDEWELL.id, actor: "script:sam", at: WHEN });
    for (const id of ["tidewell-work_plans", "tidewell-early"]) Object.assign(copy.eu.raw(id.endsWith("plans") ? "work_plans" : "work_log", id)!, { organisationId: was });
    await expect(remove()).resolves.toMatchObject({ ok: true });
    allGone();

    // Nothing shared now, and two it was in before: its tasks in one, what is about them in the other, whichever comes first.
    for (const [tasksIn, restIn] of [[orgOf(QUAYSIDE), was], [was, orgOf(QUAYSIDE)]] as const) {
      await madeUp();
      for (const [i, organisationId] of [orgOf(QUAYSIDE), was].entries()) copy.control.seed("organisation_changes", `${i}-was-there`, { organisationId, kind: "brand.joined", tenantId: TIDEWELL.id, actor: "script:sam", at: WHEN });
      for (const where of workOf(TIDEWELL).keys()) {
        const [c, id] = where.split("/") as [string, string];
        copy.eu.raw(c, id)!.organisationId = c === "work_tasks" ? tasksIn : restIn;
      }
      await expect(remove()).resolves.toMatchObject({ ok: true });
      allGone(`its tasks in ${tasksIn}`);
    }
  });

  it("takes along what is about its tasks when those are in another of its own by now", async () => {
    // It moved out to a second of its own and came back, and the first time a row that names no brand stayed.
    const second = `${orgOf(TIDEWELL)}_x7k2p9`;
    copy.control.seed("organisations", second, { ...copy.control.raw("organisations", orgOf(TIDEWELL))! });
    copy.control.seed("organisation_changes", "moved-out", { organisationId: second, kind: "organisation.created", tenantId: TIDEWELL.id, actor: "script:sam", at: WHEN });
    for (const where of workOf(TIDEWELL).keys()) {
      const [c, id] = where.split("/") as [string, string];
      if (!id.endsWith("-early")) copy.eu.raw(c, id)!.organisationId = second;
    }
    expect(copy.eu.raw("work_log", "tidewell-early")).toMatchObject({ organisationId: org, brandId: null });
    await expect(remove()).resolves.toMatchObject({ ok: true });
    allGone();
  });

  it("leaves one that has another brand in it now, and is the first it had, when it has none of its own to go to", async () => {
    // Its record names none, as one that lost its link does.
    await madeUp();
    delete copy.control.raw("tenants", TIDEWELL.id)!.organisationId;
    await moveInto(HARBOUR, orgOf(TIDEWELL));
    Object.assign(copy.control.raw("organisations", orgOf(TIDEWELL))!, { brandIds: [HARBOUR.id] });
    const theirs = workOf(HARBOUR);
    expect(await look()).toMatchObject({ inTheWay: [], shared: null });
    // Stopped once it has made one to go to, the next run finds that again.
    let made = "";
    const real = STEPS.leave.remove;
    vi.spyOn(STEPS.leave, "remove").mockImplementationOnce(async (run) => {
      copy.eu.onBeforeCommit = () => {
        made = [...copy.control.cols.get("organisations")!.keys()].find((id) => id.startsWith(`${orgOf(TIDEWELL)}_`))!;
        throw new Error("cut off");
      };
      await real(run);
    });
    await expect(remove()).rejects.toThrow("cut off");
    expect(copy.control.raw("organisations", made)).toMatchObject({ brandIds: [], closingFor: TIDEWELL.id });
    await expect(attachBrandToOrganisation(QUAYSIDE.id, made, { actor: "script:alex", maxBrands: null })).resolves.toBe("going");
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect([workOf(TIDEWELL).size, [...copy.control.cols.get("organisations")!.keys()].sort()]).toEqual([0, [orgOf(HARBOUR), orgOf(MAIN), orgOf(QUAYSIDE), orgOf(TIDEWELL)].sort()]);
    expect(copy.control.raw("organisations", orgOf(TIDEWELL))).toMatchObject({ brandIds: [HARBOUR.id] });
    backHome(theirs, "", orgOf(TIDEWELL));
  });

  it("stops while something of its came in there just now, and takes it along the next time", async () => {
    // Somebody writes a line for it as it leaves, once the last of what it had there, a closing note, has gone.
    const real = copy.eu.runTransaction.bind(copy.eu);
    copy.eu.runTransaction = async (fn) => {
      const out = await real(fn);
      if (copy.eu.raw("work_session_notes", "tidewell-work_session_notes")?.organisationId !== org && !copy.eu.raw("work_log", "late")) copy.eu.seed("work_log", "late", { organisationId: org, brandId: TIDEWELL.id, taskId: null, about: "tidewell" });
      return out;
    };
    await expect(remove()).rejects.toThrow(`Some of its Work came into ${org} just now. Run this again to take it along.`);
    expect(copy.audit.at(-1)?.entry).toMatchObject({ step: "leave", error: "work_left" });
    // It hasn't left, so nobody there is shown it.
    expect(copy.control.raw("organisations", org)?.brandIds).toEqual([QUAYSIDE.id, TIDEWELL.id]);
    await expect(remove()).resolves.toMatchObject({ ok: true });
    allGone();
  });

  /** What the organisation learned of how these repos ship, and which of them it still knows it of. */
  const learned = (...repos: string[]) => {
    const ids = repos.map((repo) => workShipPathId(org, { provider: "github", repo }));
    ids.forEach((id, i) => copy.eu.seed("work_ship_paths", id, { organisationId: org, provider: "github", repo: repos[i] }));
    return () => ids.flatMap((id) => copy.eu.raw("work_ship_paths", id)?.repo ?? []);
  };
  /** The brand's task has pull requests in these. */
  const pulls = (brand: MadeUpBrand, ...repos: string[]) => {
    const task = [...copy.eu.cols.get("work_tasks")!.values()].find((row) => row.brandId === brand.id)!;
    Object.assign(task, { typedLinks: repos.map((repo) => ({ kind: "pull_request", provider: "github", repo, number: 3 })) });
  };

  it("forgets how a repo ships that only its tasks had pull requests in, connected or not", async () => {
    pulls(TIDEWELL, "tidewell/old-shop", "Quayside/Site");
    pulls(QUAYSIDE, "quayside/site");
    const known = learned("tidewell/old-shop", "quayside/site");
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(known()).toEqual(["quayside/site"]);
  });

  it("says of each run which of those it forgot, when one of them is turned down", async () => {
    pulls(TIDEWELL, "tidewell/old-shop", "tidewell/old-app");
    const known = learned("tidewell/old-shop", "tidewell/old-app");
    let turnedDown = false;
    copy.eu.writeFails = () => !turnedDown && known().length === 1 && (turnedDown = true);
    await expect(remove()).rejects.toMatchObject({ what: STEPS.leave.what });
    expect(known()).toHaveLength(1);
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(known()).toEqual([]);
    // Its own organisation knew it of one repo too.
    expect(copy.audit.flatMap(({ entry }) => (entry.status === "initiated" ? [] : [(entry.deleted as Record<string, number>)["regional:work_ship_paths"]]))).toEqual([1, 2]);
  });

  it("forgets how the brand's own repos ship, and keeps one that another brand there has too", async () => {
    const repos = (...names: string[]) => ({ gitConnections: { github: { provider: "github", accountLogin: "x", connectedAt: WHEN, repos: names.map((fullPath) => ({ fullPath, owner: fullPath.split("/")[0], private: true, webUrl: `https://example.test/${fullPath}`, defaultBranch: "main" })) } } });
    Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, repos("tidewell/website", "quayside/shared"));
    Object.assign(copy.control.raw("tenants", QUAYSIDE.id)!, repos("Quayside/Shared"));
    const known = learned("tidewell/website", "quayside/shared");
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(known()).toEqual(["quayside/shared"]);
  });

  it("stops it while its organisation still lists a part it was given, before its own record of that goes", async () => {
    // The connection is kept in Asia, whose database turns writes down for a moment.
    const id = `ocn_${"q".repeat(20)}`;
    const stores = { regionDb: (region: Region) => copy.dbOf(region) };
    const base = { connectorId: "cloudflare", method: "token_fields" as const, health: { state: "ok" as const, lastOkAt: WHEN, lastCheckedAt: WHEN, lastErrorCode: null, failures: 0, pausedUntil: null }, pausedAt: null, pausedBy: null, status: "connected" as const, createdAt: WHEN, updatedAt: WHEN, disconnectedAt: null };
    await createOrganisationConnection(
      { id, organisationId: org, region: "asia", createdBy: "u-quinn", signerUid: null, connectedFromTenantId: QUAYSIDE.id, collectHold: null, parts: [], ...base, label: "In Asia", secrets: { token: { blob: enc, encKeyId: "00112233aabbccdd", sealedAt: WHEN } } },
      [{ kind: "connected", by: "u-quinn", at: WHEN }],
      stores,
    );
    const given = await givePart(
      { source: { organisationId: org, connectionId: id, region: "asia" }, brand: { tenantId: TIDEWELL.id, region: "eu" }, record: { id: `dcn_${"r".repeat(20)}`, ...base, label: "Shared", account: "asia-account", ownerUid: "u-quinn", grants: [{ to: "members", can: "read" }], secrets: {} }, recordActivity: [{ kind: "connected", by: "u-quinn", at: WHEN, code: "part_given" }], by: "u-quinn", at: WHEN },
      stores,
    );
    expect(given).toMatchObject({ ok: true });
    const parts = () => (copy.asia.raw("organisation_connections", id) as { parts: unknown[] }).parts;
    const fails = copy.asia.writeFails;
    copy.asia.writeFails = () => true;
    const cut = await remove().catch((err: unknown) => err);
    copy.asia.writeFails = fails;
    expect(cut).toMatchObject({ what: "what it connected", message: "An organisation that gave it part of a connection still lists that part. Run this again once that organisation's region answers." });
    words((cut as Error).message);
    expect([parts().length, copy.audit.at(-1)?.entry.error]).toEqual([1, "part_still_listed"]);
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(parts()).toEqual([]);
    allGone();
  });
});

describe("somebody moving brands between organisations meanwhile", () => {
  it("can't put another brand in one that is going, or this one in another's, from when it has left the ones it shares", async () => {
    const said: unknown[] = [];
    for (const step of ["leave", "sign_ins", "organisation", "record"] as const) {
      await madeUp();
      const before = copy.all();
      after(step, async () => said.push(await moveInto(HARBOUR, orgOf(TIDEWELL)), await moveInto(TIDEWELL, orgOf(HARBOUR))));
      await expect(remove(), step).resolves.toMatchObject({ ok: true });
      allGone(step);
      nobodyElseLost(before);
      vi.restoreAllMocks();
      for (const how of ["log", "warn", "error"] as const) vi.spyOn(console, how).mockImplementation(() => {});
    }
    // Once both have gone there is nothing to join, or to move.
    expect(new Set(said)).toEqual(new Set(["going", "missing"]));
  });

  it.each([
    ["with Work to bring home from one it was in before", { shared: false }],
    ["with Work to bring home from one it shares", { shared: true }],
  ])("is found whenever in the middle of leaving another brand joins its own: %s", { timeout: 60_000 }, async (_, world) => {
    // Harbour joins Tidewell's some moments after it starts to leave: one more of them each time, until nobody can.
    const said: string[] = [];
    const firstRuns = new Set<string>();
    for (let moments = 0; said.at(-1) !== "going"; moments++) {
      await madeUp(world);
      copy.control.seed("organisation_changes", "was-there", { organisationId: orgOf(QUAYSIDE), kind: "brand.joined", tenantId: TIDEWELL.id, actor: "script:sam", at: WHEN });
      if (!world.shared) await copy.work(TIDEWELL, orgOf(QUAYSIDE));
      const [its, theirs] = [workOf(TIDEWELL), workOf(HARBOUR)];
      const real = STEPS.leave.remove;
      vi.spyOn(STEPS.leave, "remove").mockImplementationOnce(async (run) => {
        const joining = (async () => {
          for (let i = 0; i < moments; i++) await null;
          return moveInto(HARBOUR, orgOf(TIDEWELL));
        })();
        const [left, joined] = await Promise.allSettled([real(run), joining]);
        said.push(joined.status === "fulfilled" ? joined.value : String(joined.reason));
        if (left.status === "rejected") throw left.reason;
      });
      const when = `${moments} moments in`;
      const first = await remove().then(() => "ok", (err: Error) => err.message);
      firstRuns.add(first);
      // Nothing of its is anywhere somebody else would be shown it, that wasn't there before.
      for (const [where, row] of workOf(TIDEWELL)) {
        const listed = (copy.control.raw("organisations", String(row.organisationId))?.brandIds ?? []) as string[];
        expect(listed.length === 0 || listed.includes(TIDEWELL.id) || its.get(where)?.organisationId === row.organisationId, `${when}: ${where}`).toBe(true);
      }
      if (first !== "ok") await expect(remove(), when).resolves.toMatchObject({ ok: true });
      expect([workOf(TIDEWELL).size, copy.control.raw("tenants", TIDEWELL.id)], when).toEqual([0, undefined]);
      const home = said.at(-1) === "moved" ? orgOf(TIDEWELL) : orgOf(HARBOUR);
      expect(copy.control.raw("organisations", home)?.brandIds, when).toEqual([HARBOUR.id]);
      backHome(theirs, when, home);
    }
    expect(new Set(said)).toEqual(new Set(["moved", "going"]));
    expect(said.length).toBeGreaterThan(5);
    expect([...firstRuns].sort()).toEqual([`Another brand joined ${orgOf(TIDEWELL)} just now. Run this again, and that one is left first.`, "ok"]);
  });

  it("gives the last other brand that leaves its first organisation all of its Work, whenever that is", async () => {
    // Harbour is in Tidewell's. It leaves after one of these, and its own move never gets as far as its Work.
    for (const step of ["live_pages", "connections", "leave", "sign_ins"] as const) {
      await madeUp();
      await moveInto(HARBOUR, orgOf(TIDEWELL));
      const theirs = workOf(HARBOUR);
      after(step, () => attachBrandToOrganisation(HARBOUR.id, orgOf(HARBOUR), { actor: "script:alex", maxBrands: null }));
      await expect(remove(), step).resolves.toMatchObject({ ok: true });
      backHome(theirs, step);
      expect(copy.control.raw("organisations", orgOf(TIDEWELL)), step).toBeUndefined();
    }
  });

  it("takes its own Work along again when a move of it that had begun puts that in another brand's", async () => {
    // Somebody put it in Harbour's just before, and the second half of that move comes when it has left again.
    await attachBrandToOrganisation(TIDEWELL.id, orgOf(HARBOUR), { actor: "script:alex", maxBrands: null });
    after("rows", () => repointBrandWork({ tenantId: TIDEWELL.id, region: "eu" }, orgOf(TIDEWELL), orgOf(HARBOUR), "script:alex", copy.stores));
    await expect(remove()).resolves.toMatchObject({ ok: true });
    allGone();
    expect(workOf(TIDEWELL).size).toBe(0);
  });

  it("before that, is found: the one that joined keeps what is theirs", async () => {
    // Harbour joins as the pages are being taken down, the step before it leaves.
    after("connections", () => moveInto(HARBOUR, orgOf(TIDEWELL)));
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect([copy.control.raw("tenants", HARBOUR.id)?.organisationId, copy.control.raw("organisations", orgOf(TIDEWELL))?.brandIds]).toEqual([orgOf(TIDEWELL), [HARBOUR.id]]);
    const work = ["work_tasks", "work_log", "work_sessions"].flatMap((c) => [...copy.eu.cols.get(c)!].filter(([, r]) => r.brandId === HARBOUR.id).map(([, r]) => r.organisationId));
    expect(new Set(work)).toEqual(new Set([orgOf(TIDEWELL)]));
    expect(copy.control.raw("tenants", TIDEWELL.id)).toBeUndefined();
  });
});

describe("the search index", () => {
  it("has nothing of its on a copy whose region never had one, and any other trouble there stops it", async () => {
    const says = (code: number) => async () => {
      throw Object.assign(new Error(`code ${code}`), { code });
    };
    const answering = (code: number) => ({ ...copy.search.storeFor({ tenantId: TIDEWELL.id }), size: says(code), clear: says(code) });
    copy.searchFor = () => answering(14);
    await expect(look()).rejects.toThrow("Couldn't look at its search index: code 14");
    await expect(remove()).rejects.toMatchObject({ what: "its search index", message: "code 14" });
    copy.searchFor = () => answering(5);
    expect((await look()).there.map(({ place }) => place)).not.toContain("search:brands/{tenantId}/search_docs");
    await expect(remove()).resolves.toMatchObject({ ok: true });
  });

  it("is counted by what has gone when Google turns some of it down half way, so the audit log's lines add up", async () => {
    const article = (n: number) => ({ tenantId: TIDEWELL.id, kind: "article" as const, ref: `r${n}`, sourceKey: `article:r${n}`, chunk: 0, title: "t", text: "t", url: "/", lang: "en", updatedAt: WHEN });
    const real = copy.search.storeFor({ tenantId: TIDEWELL.id });
    for (let n = 1; n <= 9; n++) await real.putSource({ sourceKey: `article:r${n}`, kind: "article", ref: `r${n}`, hash: "h", chunks: 1, embedded: false, indexedAt: WHEN }, [article(n)], 0);
    let cut = true;
    copy.searchFor = () => ({
      ...real,
      clear: async () => {
        if (!cut) return real.clear();
        cut = false;
        for (const manifest of (await real.listManifests()).slice(0, 7)) await real.removeSource(manifest.sourceKey);
        throw Object.assign(new Error("3 deletes failed"), { code: 14 });
      },
    });
    const place = "search:brands/{tenantId}/search_docs";
    expect((await look()).there).toContainEqual({ place, n: 10 });
    await expect(remove()).rejects.toMatchObject({ what: "its search index" });
    vi.setSystemTime(Date.now() + 60_000);
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(copy.audit.flatMap(({ entry }) => (entry.status === "initiated" ? [] : [(entry.deleted as Record<string, number>)[place]]))).toEqual([7, 3]);
  });
});

describe("the audit log", () => {
  it("says before anything goes that it is going, and after what went, by an operator's label and no words of the brand's", async () => {
    const put = copy.stores.audit.put;
    const there: number[] = [];
    copy.stores.audit.put = async (path, body) => {
      there.push(left().length);
      await put(path, body);
    };
    const done = await remove();
    if (!done.ok) throw new Error(done.why);
    expect(there[0]).toBeGreaterThan(150);
    expect(there.slice(1)).toEqual([0]);
    const said = { action: "brand.delete", actor: "script:sam", tenantId: TIDEWELL.id, region: "eu", without: [], createdAt: "2026-12-30T10:00:00.000Z" };
    expect(copy.audit).toEqual([
      { path: "audit/brand-delete/ten_tidewell_brand_2026-12-30T10_00_00.000Z_initiated.json", entry: { ...said, status: "initiated", deleted: {} } },
      { path: "audit/brand-delete/ten_tidewell_brand_2026-12-30T10_00_00.000Z_completed.json", entry: { ...said, status: "completed", deleted: done.deleted } },
    ]);
    expect(copy.control.raw("audit_events", "ten_tidewell_brand_2026-12-30T10_00_00.000Z_completed")).toEqual(copy.audit[1]!.entry);
  });

  it("stops it before anything goes when it can't be written", async () => {
    const before = copy.all();
    copy.stores.audit.put = async () => {
      throw new Error("the audit bucket said no");
    };
    await expect(remove()).rejects.toThrow("the audit bucket said no");
    await expect(remove()).rejects.not.toBeInstanceOf(DeletionStoppedError);
    expect(copy.all()).toEqual(before);
  });

  it("says no more went than is known, when what a step left can't be counted either", async () => {
    const files = copy.stores.files;
    let down = false;
    const ifUp = async <T>(answer: Promise<T>): Promise<T> => {
      if (down) throw new Error("the bucket doesn't answer");
      return answer;
    };
    copy.stores.files = { ready: files.ready, count: (folder) => ifUp(files.count(folder)), deleteAll: (folder) => ifUp(files.deleteAll(folder).then(() => void (down = true))) };
    await expect(remove()).rejects.toMatchObject({ what: "its files" });
    const { deleted } = copy.audit.at(-1)!.entry as { deleted: Record<string, number> };
    expect([deleted["gcs:live pages"], Object.keys(deleted).filter((place) => place.includes("{tenantId}"))]).toEqual([4, []]);
  });

  it("is said to be missing its last entry when it won't take that one", async () => {
    const put = copy.stores.audit.put;
    copy.stores.audit.put = async (path, body) => {
      if (path.includes("completed")) throw new Error("the audit bucket said no");
      await put(path, body);
    };
    await expect(remove()).resolves.toMatchObject({ ok: true, audited: false });
    expect(vi.mocked(console.error).mock.calls.flat().join("\n")).toContain('"status":"completed"');
  });
});

describe("what stands in the way", () => {
  /** All it can be told a copy doesn't have, in the order it asks for them. */
  const ELSEWHERE = ["EMAIL_ASSET_BUCKET", "SITES_LIVE_BUCKET", "SITES_DRAFT_BUCKET_EU", "BQ_DATASET_EU", "VIZZY_MEMORY_BANK_ID", "ROOT_AGENT_RESOURCE_ID", IDENTITIES, "WORK_TRANSCRIPT_BUCKET_EU"];

  /** Nothing in the database says there is anything of its anywhere else. Gives back the rows that did, by collection. */
  function noneByItsRecords(): Array<[string, [string, Record<string, unknown>]]> {
    const kept = ["image_assets", "brand_logos", "brand_fonts", "brand_assets", "built_pages"].flatMap((collection) =>
      [...copy.eu.cols.get(collection)!].filter(([, row]) => row.tenantId === TIDEWELL.id).map((row): [string, [string, Record<string, unknown>]] => [collection, row]),
    );
    for (const [collection, [id]] of kept) copy.eu.cols.get(collection)!.delete(id);
    for (const [id, session] of copy.eu.cols.get("work_sessions")!) {
      if (session.brandId !== TIDEWELL.id) continue;
      Object.assign(session, { transcript: null });
      for (const name of [...copy.transcripts.parts.keys()]) if (name.includes(id)) copy.transcripts.parts.delete(name);
    }
    return kept;
  }

  const refused = async (id: string, over: object = {}) => {
    const before = copy.all();
    const done = await deleteBrand(id, { ...opts(), ...over });
    expect(done).toMatchObject({ ok: false });
    expect(copy.all()).toEqual(before);
    expect(copy.audit).toEqual([]);
    const why = done.ok ? "" : done.why;
    words(why);
    return why;
  };

  it("is the main brand, a copy that hasn't said which that is, or a brand that was never there", async () => {
    Object.assign(copy.control.raw("tenants", MAIN.id)!, STOPPED);
    expect(await refused(MAIN.id)).toContain("main brand");
    expect(await refused("ten_nobody")).toBe("There is no brand with that id.");
    expect(await lookAtBrand("ten_nobody", opts())).toMatchObject({ ok: false });
    vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", " ");
    expect(await refused(TIDEWELL.id)).toContain("ADMIN_BOOTSTRAP_TENANT_ID isn't set");
    // Mistyped, nothing would tell the main brand from the rest.
    vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_mian");
    for (const id of [MAIN.id, TIDEWELL.id]) expect(await refused(id)).toContain("ADMIN_BOOTSTRAP_TENANT_ID names a brand that isn't on this copy");
  });

  it("is a brand that is open, or stopped less than a day ago", async () => {
    const tidewell = copy.control.raw("tenants", TIDEWELL.id)!;
    for (const over of [{ status: "active" }, { status: "suspended", stoppedAt: undefined }]) {
      Object.assign(tidewell, { stoppedAt: undefined, ...over });
      expect(await refused(TIDEWELL.id)).toBe("It isn't stopped. Stop it first with scripts/stop-brand.ts, then wait a day, in case somebody changes their mind.");
    }
    Object.assign(tidewell, { status: "suspended", stoppedAt: "2026-12-29T10:00:01.000Z" });
    expect(await refused(TIDEWELL.id)).toBe("It has to be stopped for a day first. It can be deleted from 2026-12-30T10:00:01.000Z.");
    // The look still shows all of it.
    expect(await look()).toMatchObject({ inTheWay: [expect.stringContaining("for a day first")], empty: 0 });
    vi.setSystemTime(Date.parse("2026-12-30T10:00:01Z"));
    await expect(remove()).resolves.toMatchObject({ ok: true });
  });

  it("goes by Google's clock for that day, also on a computer that is a day ahead or behind", async () => {
    const DAY = 24 * 60 * 60_000;
    const [stopped, soon, later] = ["2026-12-29T10:00:01.000Z", "2026-12-30T10:00:00.000Z", "2026-12-30T10:00:02.000Z"];
    Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, { stoppedAt: stopped });
    copy.control.readsAt = () => Date.parse(soon);
    vi.setSystemTime(Date.parse(soon) + DAY);
    expect(await refused(TIDEWELL.id)).toBe("It has to be stopped for a day first. It can be deleted from 2026-12-30T10:00:01.000Z.");
    copy.control.readsAt = () => Date.parse(later);
    vi.setSystemTime(Date.parse(later) - DAY);
    await expect(remove()).resolves.toMatchObject({ ok: true });
  });

  it.each([
    ["starting it again", { status: "active", stoppedAt: undefined }, "not_stopped", "Somebody started it again just now, so nothing was deleted."],
    ["starting it and stopping it again", { stoppedAt: "2026-12-30T09:59:59.000Z" }, "too_soon", "Somebody started it and stopped it again just now, so nothing was deleted."],
  ])("is somebody %s just as this begins", async (_, over, code, why) => {
    const before = copy.all();
    copy.stores.audit.put = async (path, body) => {
      copy.audit.push({ path, entry: JSON.parse(body) });
      Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, over);
    };
    await expect(remove()).resolves.toEqual({ ok: false, why });
    words(why);
    expect(copy.audit.map(({ entry }) => [entry.status, entry.step, entry.error])).toEqual([["initiated", undefined, undefined], ["failed", "begin", code]]);
    const after = copy.all();
    expect([...before.keys()].filter((where) => !after.has(where))).toEqual([]);
  });

  it("is a setting that says where the copy keeps something, until it is set or said not to be there", async () => {
    // With nothing set and no store given, as on an operator's machine that hasn't been told.
    for (const name of STORE_SETTINGS) vi.stubEnv(name, "");
    const bare = { without: [], stores: {} };
    const why = await refused(TIDEWELL.id, bare);
    const asked = ["AUDIT_LOG_BUCKET", ...ELSEWHERE];
    expect([...why.matchAll(/^ {2}([A-Z_]+): \S/gm)].map((m) => m[1])).toEqual(asked);
    expect(asked.filter((name) => !STORE_SETTINGS.includes(name))).toEqual([]);
    expect(why).toContain("say so with --without and its name.");
    // Its record is never one of them.
    noneByItsRecords();
    const last = await refused(TIDEWELL.id, { ...bare, without: asked });
    expect(last).toContain("AUDIT_LOG_BUCKET can't be left out.");
    const only = await refused(TIDEWELL.id, { ...bare, without: ELSEWHERE });
    expect(only).toContain("Set this as the copy has it, or something would be left behind:\n  AUDIT_LOG_BUCKET: ");
    expect(only).not.toContain("--without");
  });

  it("is a --without that isn't true, or isn't one of them", async () => {
    expect(await refused(TIDEWELL.id, { without: ["VIZZY_MEMORY_BANK_ID"] })).toBe("VIZZY_MEMORY_BANK_ID is set here, so this copy has it. Leave it out of --without.");
    const why = await refused(TIDEWELL.id, { without: ["BQ_DATASET_EUROPE", "SOMETHING"] });
    expect(why).toContain("--without doesn't know BQ_DATASET_EUROPE, SOMETHING. It takes: EMAIL_ASSET_BUCKET, ");
  });

  const google = { serviceAccount: { email: "ygc@example.test", uniqueId: "101", createdAt: WHEN, deletedAt: null } };
  it.each<[string, string, Record<string, unknown>]>([
    ["EMAIL_ASSET_BUCKET", "image_assets", {}],
    ["EMAIL_ASSET_BUCKET", "brand_logos", {}],
    ["EMAIL_ASSET_BUCKET", "brand_fonts", {}],
    ["EMAIL_ASSET_BUCKET", "brand_assets", {}],
    ["EMAIL_ASSET_BUCKET", "brand_skill_versions", { files: [{ path: "prices.md" }] }],
    ["EMAIL_ASSET_BUCKET", "brand_skill_versions", { original: { path: "SKILL.md" } }],
    ["EMAIL_ASSET_BUCKET", "workspaces/tidewell-1/idea_items", { screenshotPath: "a.png" }],
    ["EMAIL_ASSET_BUCKET", "workspaces/tidewell-gone/idea_items", { screenshotPath: "a.png" }],
    ["SITES_DRAFT_BUCKET_EU", "built_pages", {}],
    ["WORK_TRANSCRIPT_BUCKET_EU", "work_sessions", { transcript: { parts: 1 } }],
    [IDENTITIES, "data_connections", google],
    [IDENTITIES, "organisation_connections", google],
  ])("is a --without %s while a record of its in %s says something is there", async (name, collection, says) => {
    for (const setting of STORE_SETTINGS) vi.stubEnv(setting, "");
    const kept = noneByItsRecords();
    const without = { without: ELSEWHERE, stores: { audit: copy.stores.audit } };
    expect((await look(without)).inTheWay).toEqual([]);
    // Another brand's never counts, nor what its own said before it went.
    const [id, row] = kept.find(([where]) => where === collection)?.[1] ?? [...copy.eu.cols.get(collection)!].find(([, r]) => r.tenantId === TIDEWELL.id || r.organisationId === orgOf(TIDEWELL))!;
    copy.eu.seed(collection, id, { ...row, ...says });
    expect(await refused(TIDEWELL.id, without)).toMatch(new RegExp(`^${name} can't be left out: by its own records, this brand has something there \\([^()]+\\)\\. Set it as the copy has it\\. If the copy doesn't have that any more, make an empty one and set that\\.$`));
    // One that says there is none any more, or never was, stops nothing.
    if (kept.some(([where]) => where === collection)) return;
    copy.eu.seed(collection, id, { ...row, serviceAccount: { ...google.serviceAccount, deletedAt: WHEN }, files: [], original: null, screenshotPath: null, transcript: { parts: 0 } });
    expect((await look(without)).inTheWay).toEqual([]);
  });

  it("is a --without for its files while its brand kit has the guidelines somebody uploaded", async () => {
    for (const setting of STORE_SETTINGS) vi.stubEnv(setting, "");
    noneByItsRecords();
    const without = { without: ELSEWHERE, stores: { audit: copy.stores.audit } };
    Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, { brandKit: { pdfPath: null } });
    expect((await look(without)).inTheWay).toEqual([]);
    Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, { brandKit: { pdfPath: "0f1e2d.pdf" } });
    expect(await refused(TIDEWELL.id, without)).toContain("EMAIL_ASSET_BUCKET can't be left out: by its own records, ");
  });

  it("is a --without for its pages while it has some at its own address", async () => {
    const without = { without: ["SITES_LIVE_BUCKET"], stores: { ...copy.stores, livePages: undefined } };
    expect((await look(without)).inTheWay).toEqual([]);
    const [id, page] = [...copy.eu.cols.get("built_pages")!].find(([, row]) => row.tenantId === TIDEWELL.id)!;
    copy.eu.seed("built_pages", id, { ...page, behind: true });
    expect(await refused(TIDEWELL.id, without)).toContain("SITES_LIVE_BUCKET can't be left out: by its own records, this brand has something there (the pages at its own address).");
  });

  it("is only what this copy was wrongly said not to have, and the next run finds all of that", async () => {
    noneByItsRecords();
    for (const name of STORE_SETTINGS) vi.stubEnv(name, "");
    const passed = { without: ELSEWHERE, stores: { audit: copy.stores.audit } };
    const seen = await look(passed);
    expect(seen.there.filter(({ place }) => !/^(control|regional|search):/.test(place))).toEqual([]);
    // There is no word of its coding sessions: none of them has a transcript.
    expect(seen.notLookedIn.map((line) => line.slice(0, line.indexOf(": ")))).toEqual(ELSEWHERE.filter((name) => !name.startsWith("WORK_")));
    words(...seen.notLookedIn);
    await expect(remove(passed)).resolves.toMatchObject({ ok: true });
    expect(copy.audit.at(-1)!.entry.without).toEqual([...ELSEWHERE].sort());
    const places = () => new Set(left().map((where) => where.slice(0, where.indexOf(":"))));
    expect(places()).toEqual(new Set(["files", "hosts", "live", "built", "views", "chats", "memories", "addresses"]));

    // The same command says again where it doesn't look, and asks for nothing it wouldn't use.
    expect(await look(passed)).toMatchObject({ brand: null, inTheWay: [], there: [], notLookedIn: seen.notLookedIn });
    const asks = (await look({ without: [], stores: {} })).inTheWay.join("\n");
    expect([...asks.matchAll(/^ {2}([A-Z_]+): \S/gm)].map((m) => m[1])).toEqual(["AUDIT_LOG_BUCKET", ...ELSEWHERE.filter((name) => !name.startsWith("WORK_"))]);

    // With all of them, it takes what is there.
    for (const name of ["VIZZY_MEMORY_BANK_ID", "ROOT_AGENT_RESOURCE_ID"]) vi.stubEnv(name, "4242");
    vi.stubEnv(IDENTITIES, IDENTITIES_PROJECT);
    const others = [...copy.all().keys()].filter((where) => !left().includes(where));
    const all = { "gcs:brand/{tenantId}/": 2, "gcs:built page drafts": 1, "gcs:live pages": 4, "bigquery:widget_views": 2, "agent_sessions:sessions": 1, "memory_bank:edit memories": 1, [ADDRESSES]: 2 };
    expect(await look()).toMatchObject({ brand: null, inTheWay: [], notLookedIn: [], there: expect.arrayContaining(Object.entries(all).map(([place, n]) => ({ place, n }))) });
    await expect(remove()).resolves.toMatchObject({ ok: true, deleted: all });
    expect(left()).toEqual([]);
    expect(others.filter((where) => !copy.all().has(where))).toEqual([]);
  });

  it("is a bucket that isn't this copy's, or that can't be checked, and never the audit log's", async () => {
    const its = { EMAIL_ASSET_BUCKET: "example-files", SITES_LIVE_BUCKET: "other-copy-live", AUDIT_LOG_BUCKET: "audit-somewhere-else" };
    for (const [name, value] of Object.entries(its)) vi.stubEnv(name, value);
    const asked: string[][] = [];
    copy.stores.bucketsElsewhere = async (names) => (asked.push([...names]), names.filter((name) => name !== "example-files"));
    expect(await refused(TIDEWELL.id)).toBe("SITES_LIVE_BUCKET is other-copy-live, which isn't in example-project, so it may be another copy's. Set it as this copy has it.");
    expect(asked[0]).toEqual(["example-files", "other-copy-live"]);
    copy.stores.bucketsElsewhere = async () => Promise.reject(Object.assign(new Error("no"), { code: 403 }));
    expect(await refused(TIDEWELL.id)).toBe("Couldn't check that the buckets are in example-project (403), so nothing is deleted on a guess. Whoever runs this has to be able to list its buckets.");
    copy.stores.bucketsElsewhere = async () => [];
    await expect(remove()).resolves.toMatchObject({ ok: true });
  });

  it("is another region's coding sessions, when its organisation had a brand there and nobody said where they are", async () => {
    copy.transcripts.readyIn.delete("asia");
    expect(await look()).toMatchObject({ inTheWay: [] });
    // One of another organisation's, and one of its own that nothing was kept of.
    copy.asia.seed("work_sessions", `ws_${"a".repeat(20)}`, { organisationId: orgOf(HARBOUR), transcript: { parts: 3 } });
    copy.asia.seed("work_sessions", `ws_${"b".repeat(20)}`, { organisationId: orgOf(TIDEWELL), transcript: { parts: 0 } });
    expect(await look()).toMatchObject({ inTheWay: [] });
    // Its own count too, in an organisation it shares: they come along when it leaves.
    copy.asia.seed("work_sessions", `ws_${"d".repeat(20)}`, { organisationId: orgOf(HARBOUR), brandId: TIDEWELL.id, transcript: { parts: 3 } });
    expect(await refused(TIDEWELL.id)).toContain("  WORK_TRANSCRIPT_BUCKET_ASIA: ");
    copy.asia.cols.get("work_sessions")!.delete(`ws_${"d".repeat(20)}`);
    copy.asia.seed("work_sessions", `ws_${"c".repeat(20)}`, { organisationId: orgOf(TIDEWELL), transcript: { parts: 3 } });
    expect(await refused(TIDEWELL.id)).toContain("  WORK_TRANSCRIPT_BUCKET_ASIA: what was said in coding sessions of its organisation");
    expect(await refused(TIDEWELL.id, { without: ["WORK_TRANSCRIPT_BUCKET_ASIA"] })).toContain("WORK_TRANSCRIPT_BUCKET_ASIA can't be left out: by its own records, ");
    copy.transcripts.readyIn.add("asia");
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(copy.asia.dump("work_sessions")).toEqual([{ organisationId: orgOf(HARBOUR), transcript: { parts: 3 } }]);
  });

  it("is less on the emulators: no settings, no audit log and no day's wait, but it has to be stopped", async () => {
    for (const name of STORE_SETTINGS) vi.stubEnv(name, "");
    const local = { local: true, stores: { ...copy.stores, audit: undefined, views: undefined } };
    const tidewell = copy.control.raw("tenants", TIDEWELL.id)!;
    Object.assign(tidewell, { status: "active", stoppedAt: undefined });
    expect(await refused(TIDEWELL.id, local)).toBe("It isn't stopped. Stop it first with scripts/stop-brand.ts.");
    Object.assign(tidewell, { status: "suspended", stoppedAt: "2026-12-30T10:00:00.000Z" });
    await expect(remove(local)).resolves.toMatchObject({ ok: true });
    expect(new Set(left().map((where) => where.slice(0, where.indexOf(":"))))).toEqual(new Set(["views", "chats", "memories", "addresses"]));
  });
});

describe("what Google keeps", () => {
  it("is asked for again while Google is busy, and only so many times", async () => {
    copy.googleSays.push(429, 503, 429);
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(copy.slept).toEqual([1_000, 2_000, 4_000]);
    expect(left()).toEqual([]);
    await madeUp();
    copy.googleSays.push(...Array<number>(7).fill(429));
    await expect(remove()).rejects.toMatchObject({ what: "what Vizzy remembers", message: "memory_bank_429" });
    expect(copy.slept).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000]);
    expect(copy.audit.at(-1)!.entry).toMatchObject({ status: "failed", step: "memories", error: "memory_bank_429" });
  });

  it("isn't where the settings say: the words name them, not only Google's code", async () => {
    const google = copy.stores.google.fetch;
    copy.stores.google.fetch = async () => new Response("{}", { status: 404 });
    const cut = await remove().catch((err: unknown) => err);
    expect(cut).toMatchObject({ what: "what Vizzy remembers", message: "Google has nothing by the id in VIZZY_MEMORY_BANK_ID in us-central1. Set it, and ROOT_AGENT_LOCATION, as the copy has them." });
    words((cut as Error).message);
    expect(copy.audit.at(-1)!.entry).toMatchObject({ step: "memories", error: "memory_bank_404" });
    copy.stores.google.fetch = google;
    await expect(remove()).resolves.toMatchObject({ ok: true });
  });

  it("is looked for again until it is gone, since Google deletes in the background", async () => {
    copy.googleSlow = 2;
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(copy.slept).toEqual([2_000, 2_000]);
    expect(left()).toEqual([]);
    await madeUp();
    copy.googleSlow = 99;
    const stopped = await remove().catch((err: unknown) => err);
    expect(stopped).toMatchObject({ message: "Google hasn't finished deleting what Vizzy remembers. Give it a few minutes." });
    words((stopped as Error).message);
    // It was told to, and does it, so it counts for the run that told it and not again.
    expect(copy.audit.at(-1)!.entry).toMatchObject({ error: "google_still_deleting", deleted: { "memory_bank:edit memories": 1 } });
    copy.googleSlow = 0;
    const done = await remove();
    expect(done).toMatchObject({ ok: true, deleted: { "agent_sessions:sessions": 1 } });
    expect(done).not.toHaveProperty(["deleted", "memory_bank:edit memories"]);
  });

  it("goes for every one of its people, more of them than a page, also those who left", async () => {
    for (const n of [1, 2, 3, 4, 5]) {
      copy.chats.set(`${ENGINE}/sessions/s${n}`, `${TIDEWELL.id}_u-old-${n}`);
      copy.memories.set(`${ENGINE}/memories/m${n}`, { tenant_id: TIDEWELL.id, user_id: `u-old-${n}` });
    }
    await expect(remove()).resolves.toMatchObject({ deleted: { "agent_sessions:sessions": 6, "memory_bank:edit memories": 6 } });
    expect([copy.chats.size, copy.memories.size]).toEqual([2, 2]);
  });
});

describe("the Google addresses made for what it connected", () => {
  /** A connection that was made by sharing with an address, which its record has. */
  const sharedWith = ([id, row]: [string, Record<string, unknown>], uniqueId: string) => {
    Object.assign(row, { method: "share_access", secrets: {}, serviceAccount: { email: `ygc-${"a".repeat(20)}@${IDENTITIES_PROJECT}.iam.gserviceaccount.com`, uniqueId, createdAt: WHEN, deletedAt: null } });
    return id;
  };
  /** How many the audit log's lines say went, one after another. */
  const said = () => copy.audit.filter(({ entry }) => entry.status !== "initiated").map(({ entry }) => (entry.deleted as Record<string, number>)[ADDRESSES] ?? 0);
  const whose = () => [...copy.addresses.values()].map(({ about }) => about);
  beforeEach(() => {
    // Beside the two that no record has (104 and 105, ./testing/copy.ts): one its connection has, and one its organisation's has.
    const own = [...copy.eu.cols.get("data_connections")!].find(([, row]) => row.tenantId === TIDEWELL.id && row.connectorId)!;
    copy.addresses.set("1", { description: shareDescription(TIDEWELL.id, sharedWith(own, "1")), about: "tidewell" });
    copy.addresses.set("2", { description: organisationShareDescription(orgOf(TIDEWELL), sharedWith(connectionOf(orgOf(TIDEWELL)), "2")), about: "tidewell" });
    // Another copy's, in the same project, for a brand and an organisation of the same names.
    copy.addresses.set("8", { description: shareDescription(TIDEWELL.id, `dcn_${"c".repeat(20)}`, copyTag("another-project")), about: "another copy" });
    copy.addresses.set("9", { description: organisationShareDescription(orgOf(TIDEWELL), `ocn_${"c".repeat(20)}`, copyTag("another-project")), about: "another copy" });
  });
  const others = ["harbour", "harbour", "quayside", "quayside", "another copy", "another copy"];

  it("go when nothing uses them any more, and another brand's and another copy's stay", async () => {
    expect((await look()).there).toContainEqual({ place: ADDRESSES, n: 4 });
    await expect(remove()).resolves.toMatchObject({ ok: true, deleted: { [ADDRESSES]: 4 } });
    expect(whose()).toEqual(others);
  });

  it.each([
    ["one a connection has", "connections", "1"],
    ["one made for a connection that was never saved", "connections", "104"],
    ["one its organisation's connection has", "organisation", "2"],
    ["one made for its organisation's that was never saved", "organisation", "105"],
  ])("stop it while Google won't delete %s, and the next run does", async (_, step, uniqueId) => {
    copy.iamRefuses = (method, id) => method === "DELETE" && id === uniqueId;
    const stopped = await remove().catch((err: unknown) => err);
    expect(stopped).toMatchObject({ what: STEPS[step as keyof typeof STEPS].what, message: expect.stringMatching(/^Not all [^:]+:\n/) });
    expect(copy.audit.at(-1)!.entry).toMatchObject({ status: "failed", step, error: step === "organisation" ? "organisation_connections_left" : "connections_left" });
    expect(copy.addresses.has(uniqueId)).toBe(true);
    copy.iamRefuses = () => false;
    vi.setSystemTime(Date.now() + 60_000);
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(whose()).toEqual(others);
    // Each went once, by what the two lines say.
    expect(said().reduce((a, b) => a + b)).toBe(4);
  });

  it("stop it whenever Google won't list them, and nothing it holds the keys to has gone when that is at first", async () => {
    const stops: string[] = [];
    for (let nth = 1; ; nth++) {
      if (nth > 1) await madeUp();
      const its = whose().filter((about) => about === "tidewell").length;
      let looks = 0;
      copy.iamRefuses = (method) => method === "GET" && ++looks === nth;
      const first = await remove().catch((err: unknown) => err);
      if (looks < nth) break;
      const { status, step, error } = copy.audit.at(-1)!.entry;
      stops.push(status === "failed" ? `${String(step)}: ${String(error)}` : "went on");
      if (nth === 1) {
        expect(first).toMatchObject({ what: "what it connected", message: `Google didn't list all the service accounts in ${IDENTITIES_PROJECT}, the project in CONNECTORS_IDENTITIES_PROJECT (share_unconfigured). Whoever runs this has to be able to list and delete them.` });
        words((first as Error).message);
        expect(copy.eu.dump("signups")).toHaveLength(3);
      }
      vi.setSystemTime(Date.now() + 60_000);
      await expect(remove(), String(nth)).resolves.toMatchObject({ ok: true });
      expect(whose(), String(nth)).toEqual(expect.not.arrayContaining(["tidewell"]));
      // Each went once by what the lines say, whether or not they could be counted again after.
      expect(said().reduce((a, b) => a + b), String(nth)).toBe(its);
    }
    // Before each of the two steps that end connections and in it, and at the end. Only counting what went, it goes on.
    expect(stops).toEqual(["connections: addresses_unread", "connections: connections_left", "went on", "organisation: addresses_unread", "organisation: organisation_connections_left", "went on", "addresses: addresses_unread", "addresses: addresses_unread"]);
  });

  it("can't be shown when Google won't list them, and it says why", async () => {
    copy.iamRefuses = (method) => method === "GET";
    await expect(look()).rejects.toThrow(/^Couldn't look at the Google addresses made for what it connected: Google didn't list all the service accounts in made-up-identities, /);
    // Nor when there are more of them than are read, as one of its own may be among the rest.
    [copy.iamRefuses, copy.iamGoesOn] = [() => false, true];
    await expect(look()).rejects.toThrow(/: Google didn't list all the service accounts in made-up-identities, the project in CONNECTORS_IDENTITIES_PROJECT\. /);
  });

  it("are looked for by a later run when this one was told there are none, and Google may turn that down too", async () => {
    // No record says there is one, so it is believed.
    const [own, its] = [[...copy.eu.cols.get("data_connections")!.values()], [...copy.eu.cols.get("organisation_connections")!.values()]];
    for (const row of [...own, ...its]) delete row.serviceAccount;
    vi.stubEnv(IDENTITIES, "");
    await expect(remove({ without: [IDENTITIES] })).resolves.toMatchObject({ ok: true });
    expect(whose().filter((about) => about === "tidewell")).toHaveLength(4);
    vi.stubEnv(IDENTITIES, IDENTITIES_PROJECT);
    copy.iamRefuses = (method, id) => method === "DELETE" && id === "105";
    vi.setSystemTime(Date.now() + 60_000);
    const cut = await remove().catch((err: unknown) => err);
    expect(cut).toMatchObject({ what: STEPS.addresses.what, message: `Google didn't delete ygc-${"a".repeat(20)}@${IDENTITIES_PROJECT}.iam.gserviceaccount.com (share_unconfigured).` });
    words((cut as Error).message);
    expect(copy.audit.at(-1)!.entry).toMatchObject({ status: "failed", step: "addresses", error: "addresses_left" });
    copy.iamRefuses = () => false;
    vi.setSystemTime(Date.now() + 60_000);
    await expect(remove()).resolves.toMatchObject({ ok: true });
    expect(whose()).toEqual(others);
    expect(said().reduce((a, b) => a + b)).toBe(4);
  });
});

it("stops while a part of what its organisation connected can't be ended for a brand that has left", async () => {
  await partFrom(orgOf(TIDEWELL), { tenantId: "ten_far", region: "asia" });
  const theirs = () => copy.asia.dump("data_connections").map((row) => row.status);
  copy.asia.writeFails = () => true;
  await expect(remove()).rejects.toMatchObject({ what: "its organisation" });
  expect(copy.audit.at(-1)!.entry).toMatchObject({ error: "organisation_connections_left" });
  expect(theirs()).toEqual(["connected"]);
  copy.asia.writeFails = undefined;
  await expect(remove()).resolves.toMatchObject({ ok: true });
  expect(theirs()).toEqual(["disconnected"]);
});

describe("what is left to do by hand", () => {
  it("is named from the brand's own records, and only what may be there", async () => {
    Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, {
      allowedOrigins: ["https://tidewell.test", "https://shop.tidewell.test", "https://repairs.example"],
      emailSenderConfig: { domains: [{ domain: "tidewell.test", addedAt: WHEN }, { domain: "mail.shared.example", addedAt: WHEN }] },
      gitConnections: { github: { provider: "github", kind: "app", installationId: 7, accountLogin: "tidewell-repairs", connectedAt: WHEN, repos: [] } },
      socialConnections: { linkedin: { platform: "linkedin", enc, connectedAt: WHEN }, x: { platform: "x", enc, connectedAt: WHEN } },
    });
    // Another brand sends from one of them too, so it stays at the email provider.
    Object.assign(copy.control.raw("tenants", HARBOUR.id)!, { emailSenderConfig: { domains: [{ domain: "mail.shared.example", addedAt: WHEN }] } });
    // Stripe was disconnected long ago, so there is nothing of it to name.
    const [, cloudflare] = [...copy.eu.cols.get("data_connections")!].find(([, row]) => row.tenantId === TIDEWELL.id && row.connectorId)!;
    copy.eu.seed("data_connections", `dcn_${"s".repeat(20)}`, { ...cloudflare, connectorId: "stripe", status: "disconnected", disconnectedAt: WHEN, secrets: {} });
    const { byHand } = await look();
    expect(byHand).toEqual([
      "In your account at the email provider: tidewell.test.",
      "On your reCAPTCHA key, if you have one: tidewell.test and repairs.example, unless another brand's site is on it.",
      "In the shared Mailchimp audience, if you have one: the people who are there only for this brand, and its tags. Look for waitlist-tidewell-1, weekly-tidewell-1, waitlist-tidewell-row, weekly-tidewell-row and newsletter-ten_tidewell.",
      "On GitHub, the YouGrow app is still installed for tidewell-repairs. Somebody there can uninstall it.",
      "YouGrow deletes its sign-ins and keys for ChartMogul, Cloudflare, LinkedIn and X, so it can't use them again. Whoever connected them can also take YouGrow off in their own settings there, or delete the key they made for it.",
      "If anybody whose account goes is on this copy's own admin list (ADMIN_ALLOWED_EMAILS or ADMIN_ALLOWED_DOMAINS), take them off it. Otherwise signing in again puts them in the main brand.",
    ]);
    words(...byHand);
  });

  it("is nothing for a brand that has nothing outside", async () => {
    copy.brand({ ...MAIN, id: "ten_new", word: "new" }, { ...STOPPED, allowedOrigins: [] });
    const seen = await lookAtBrand("ten_new", opts());
    expect(seen).toMatchObject({ ok: true, byHand: [], inTheWay: [], there: [{ place: "control:tenants", n: 1 }], people: { deleted: 0, moved: 0, leaving: 0 } });
    await expect(deleteBrand("ten_new", opts())).resolves.toMatchObject({ ok: true });
    expect(copy.control.raw("tenants", "ten_new")).toBeUndefined();
  });

  it("names what it and an organisation that goes with it connected, and never what another one gave it part of", async () => {
    await madeUp({ shared: true });
    const signIns = async () => (await look()).byHand.filter((line) => line.startsWith("YouGrow deletes its sign-ins"));
    const end = (row: Record<string, unknown>) => Object.assign(row, { status: "disconnected", disconnectedAt: WHEN, secrets: {} });
    expect(await signIns()).toEqual([expect.stringContaining("keys for ChartMogul and Cloudflare, so")]);
    for (const [, row] of copy.eu.cols.get("data_connections")!) if (row.tenantId === TIDEWELL.id && !row.source) end(row);
    // This one is its first organisation's, which it left before and which goes with it.
    expect(await signIns()).toEqual([expect.stringContaining("keys for ChartMogul, so")]);
    end(connectionOf(orgOf(TIDEWELL))[1]);
    expect(copy.eu.dump("data_connections").filter((row) => row.tenantId === TIDEWELL.id && row.status === "connected")).toEqual([expect.objectContaining({ connectorId: "chartmogul", source: expect.anything() })]);
    expect(await signIns()).toEqual([]);
  });

  it("names the Mailchimp tags of ideas deleted before the brand was, going by the audit log", async () => {
    const mailchimp = async () => (await look()).byHand.filter((line) => line.includes("Mailchimp"));
    const ctx = { tenantId: TIDEWELL.id, region: TIDEWELL.region, source: "idtoken" as const, userId: "u-sam" };
    const deleteIdea = (id: string) => deleteLaunch(ctx, id, copy.stores, undefined, copy.stores.audit);
    // Somebody else's, on the same log.
    await deleteLaunch({ ...ctx, tenantId: HARBOUR.id, region: HARBOUR.region }, "harbour-1", copy.stores, undefined, copy.stores.audit);
    const before = await mailchimp();
    await deleteIdea("tidewell-1");
    expect(await mailchimp()).toEqual(before);
    await deleteIdea("tidewell-row");
    expect(copy.eu.dump("campaigns").filter((row) => row.tenantId === TIDEWELL.id)).toEqual([]);
    expect(await mailchimp()).toEqual(before);
    expect(before).toEqual([expect.stringMatching(/Look for waitlist-tidewell-1, weekly-tidewell-1, waitlist-tidewell-row, weekly-tidewell-row and newsletter-ten_tidewell\.$/)]);
  });

  it("leaves the people in its own Mailchimp account alone, and says what YouGrow has there", async () => {
    for (const own of [{ apiKeyEnc: enc }, { apiKey: "made-up", requiresOwnApiKey: true }]) {
      Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, { mailchimpConfig: own });
      const { byHand } = await look();
      expect(byHand.filter((line) => line.includes("Mailchimp"))).toEqual([
        "In its own Mailchimp account, a webhook may still tell YouGrow who unsubscribes. Somebody there can delete it, in its audience's webhook settings.",
        expect.stringMatching(/^YouGrow deletes its sign-ins and keys for [^.]*Mailchimp[^.]*, so it can't use them again\./),
      ]);
      words(...byHand);
    }
    // One that must bring its own and hasn't yet has never been in the shared account.
    Object.assign(copy.control.raw("tenants", TIDEWELL.id)!, { mailchimpConfig: { requiresOwnApiKey: true } });
    expect((await look()).byHand.filter((line) => line.includes("Mailchimp"))).toEqual([]);
  });
});

it("a deleted brand's id is never given to another", async () => {
  await remove();
  const again = { id: TIDEWELL.id, tenantName: "Tidewell", rootDomain: "tidewell.test", status: "active", region: "us", allowedOrigins: [], ownerId: "u-new", createdAt: "2027-01-01T00:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z" } as const;
  await expect(createTenant({ ...again, allowedOrigins: [] })).rejects.toThrow(/never used again/);
  expect(await remove()).toMatchObject({ ok: true, deleted: {} });
});

it("says all of it in plain words", () => {
  expect(said.length).toBeGreaterThan(40);
  for (const line of new Set(said)) {
    // Its settings' names and the main brand's words are as they are.
    expect(dashesIn(line), line).toEqual([]);
    expect(aiTellsIn(line), line).toEqual([]);
  }
});
