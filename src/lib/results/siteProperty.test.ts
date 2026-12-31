import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkAccess, disconnect, pickAccount, readLiveFor, setGrants, shareConnect } from "@/lib/connectors/service";
import { __resetShareTokens } from "@/lib/connectors/shareAccess";
import { answer } from "@/lib/connectors/testing/providers";
import { PLANNING } from "@/lib/connectors/testing/signals";
import { forTenant } from "@/lib/tenant";
import { setTenantResultPick } from "@/lib/tenant/control";
import { getTenantById, listAllTenants } from "@/lib/tenant/registry";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { CountDeps } from "./count";
import { resultOptions } from "./options";
import { siteActions } from "./siteActions";
import { KILN, ORDERS, seedKiln } from "./testing/kiln";
import { oneNumberOn } from "./testing/on";
import { isResultTick, runResultWeeks } from "./tick";
import { readResultView } from "./view";

/**
 * A brand's Google Analytics from connecting it to its weeks, through the real service (BRAND_RESULT_ENABLED,
 * CONNECTOR_GA4_ACTIONS_ENABLED): what each of two properties is called, and whose weeks stay once the property is
 * changed. Everything is real but Google, which is a stand in here.
 */
vi.mock("@/lib/tenant/searchIndex", async () => {
  const { MemorySearchIndex } = await import("@/lib/search/memoryStore");
  const index = new MemorySearchIndex();
  return { searchStoreFor: (ctx: { tenantId: string }) => index.storeFor(ctx) };
});

const NIA = { kind: "human", uid: "usr_nia", role: "admin" } as const;
const PROJECT = "made-up-identities";
const GA = "Google Analytics 4";
const [SHOP, BLOG] = ["properties/1000", "properties/2000"];
const [FIRST, SECOND] = ["dcn_aaaaaaaaaaaaaaaaaaaa", "dcn_bbbbbbbbbbbbbbbbbbbb"];

/** The orders each property saw, by day. */
const SAW: Record<string, Record<string, number>> = { [SHOP]: { "2026-10-20": 7, "2026-11-03": 40, "2026-11-11": 52 }, [BLOG]: { "2026-11-16": 1, "2026-11-17": 3 } };
/** What Google calls each. */
let called: Record<string, string>;
let db: FakeFirestore;
let now: Date;
let nextId: string;

const google = async (url: string, init: RequestInit): Promise<Response> => {
  const { hostname, pathname } = new URL(url);
  const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  if (hostname === "iam.googleapis.com") return answer(init.method === "POST" ? { email: `${body.accountId}@${PROJECT}.iam.gserviceaccount.com`, uniqueId: "1000" } : {});
  if (hostname === "iamcredentials.googleapis.com") return answer({ accessToken: "made-up-minted", expireTime: new Date(now.getTime() + 300_000).toISOString() });
  if (pathname.endsWith("/accountSummaries")) return answer({ accountSummaries: [{ displayName: "Kiln", propertySummaries: Object.entries(called).map(([property, displayName]) => ({ property, ...(displayName ? { displayName } : {}) })) }] });
  if (pathname.endsWith("/keyEvents")) return answer({ keyEvents: [{ eventName: "order_placed" }] });
  const [{ startDate, endDate }] = body.dateRanges as [{ startDate: string; endDate: string }];
  const days = Object.entries(SAW[/properties\/\d+/.exec(pathname)![0]]!).filter(([day]) => day >= startDate && day <= endDate);
  const what = (body.dimensions as Array<{ name: string }>)[0]!.name;
  const row = (values: string[], n: number) => ({ dimensionValues: values.map((value) => ({ value })), metricValues: [{ value: String(n) }] });
  const all = days.reduce((sum, [, n]) => sum + n, 0);
  const rows = what === "date" ? days.map(([day, n]) => row([day.replaceAll("-", "")], n)) : all ? [row(what === "eventName" ? ["order_placed"] : ["(not set)", "/shop"], all)] : [];
  return answer({ rows, rowCount: rows.length, metadata: { timeZone: "Europe/London" } });
};
const deps = () => ({ db, transport: google, limit: async () => false, log: () => {}, now, sleep: async () => {}, appToken: async () => "made-up-app-token", newId: () => nextId });
const live: CountDeps["live"] = (ctx, actor, id, query, given) => readLiveFor(ctx, actor, id, query, { ...given, ...deps() });
/** The first of the job's own ticks from a moment on. */
const tickFrom = (iso: string): Date => {
  let ms = Math.floor(Date.parse(iso) / 120_000) * 120_000;
  while (!isResultTick(ms)) ms += 120_000;
  return new Date(ms);
};
const count = async (at: string) => {
  now = tickFrom(at);
  return runResultWeeks({ deadlineMs: Date.now() + 60_000, startedMs: now.getTime() }, { db, now, limit: async () => false, live, listTenants: () => listAllTenants(db) });
};
const card = async () => {
  const view = (await readResultView(KILN, (await getTenantById("ten_kiln", db))!, { db, now }))!;
  return { value: view.week?.value ?? null, change: view.change, weeks: view.weeks.map((w) => [w.from, w.value]) };
};

/** Shares a property with YouGrow the way an admin does on Connections. */
async function connect(id: string, property: string, at: string): Promise<void> {
  [now, nextId] = [new Date(at), id];
  expect(await shareConnect(KILN, NIA, "google-analytics", {}, deps())).toMatchObject({ ok: true, value: { connection: { id } } });
  expect(await checkAccess(KILN, NIA, id, deps())).toMatchObject({ ok: true, value: { visible: true } });
  expect(await pickAccount(KILN, NIA, id, { account: property }, deps())).toMatchObject({ ok: true });
  expect(await setGrants(KILN, NIA, id, { grants: PLANNING }, deps())).toMatchObject({ ok: true });
}
const nameOf = async (id: string) => (await forTenant(KILN, db).dataConnections.getById(id))?.accountName;
const offered = async () => {
  const { site } = await resultOptions(KILN, { db });
  return site?.state === "ready" ? site.accounts : [];
};

beforeEach(() => {
  __resetShareTokens();
  db = new FakeFirestore();
  called = { [SHOP]: "Kiln shop", [BLOG]: "Kiln blog" };
  oneNumberOn();
  for (const k of ["CONNECTORS_ENABLED", "CONNECTORS_CHAT_ENABLED", "CONNECTOR_GA4_ENABLED", "CONNECTOR_GA4_ACTIONS_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CONNECTORS_IDENTITIES_PROJECT", PROJECT);
  seedKiln(db);
});
afterEach(() => vi.unstubAllEnvs());

describe("two properties of a brand's, connected one after the other", () => {
  it("are told apart by what Google calls each, in the list and on every action in it", async () => {
    await connect(FIRST, SHOP, "2026-11-02T09:00:00.000Z");
    expect(await offered()).toEqual([{ connectionId: FIRST, source: GA }]);
    await connect(SECOND, BLOG, "2026-11-02T09:10:00.000Z");
    now = new Date("2026-11-19T09:00:00.000Z");
    const listed = await siteActions(KILN, { timeZone: "Europe/London" }, await offered(), { db, now, limit: async () => false, live });
    expect(listed.map((a) => [a.source, a.actions.map((x) => [x.name, x.source, x.said])])).toEqual(
      expect.arrayContaining([
        [`${GA} for Kiln shop`, [["Order placed", `${GA} for Kiln shop`, "52 last week"]]],
        [`${GA} for Kiln blog`, [["Order placed", `${GA} for Kiln blog`, "0 last week"]]],
      ]),
    );
  });

  it("are never called by a name of the one read before, nor by a number", async () => {
    await connect(FIRST, SHOP, "2026-11-02T09:00:00.000Z");
    expect(await nameOf(FIRST)).toBe("Kiln shop");
    called[BLOG] = "";
    expect(await pickAccount(KILN, NIA, FIRST, { account: BLOG }, deps())).toMatchObject({ ok: true });
    expect(await nameOf(FIRST)).toBeNull();
    // Nor is it kept once it is disconnected.
    expect(await pickAccount(KILN, NIA, FIRST, { account: SHOP }, deps())).toMatchObject({ ok: true });
    expect(await nameOf(FIRST)).toBe("Kiln shop");
    expect(await disconnect(KILN, NIA, FIRST, deps())).toMatchObject({ ok: true });
    expect(await nameOf(FIRST)).toBeNull();
  });
});

describe("the weeks counted from a property", () => {
  it("go when it is changed, and the next one is the new one's, set beside none of the old", async () => {
    await connect(FIRST, SHOP, "2026-11-02T09:00:00.000Z");
    await setTenantResultPick("ten_kiln", { ...ORDERS, number: { ...ORDERS.number, connectionId: FIRST }, by: "usr_nia" }, db, now);
    expect(await count("2026-11-11T09:00:00.000Z")).toMatchObject({ kept: 1 });
    expect(await count("2026-11-18T09:00:00.000Z")).toMatchObject({ kept: 1 });
    expect(await card()).toEqual({ value: 52, change: 12, weeks: [["2026-11-02", 40], ["2026-11-09", 52]] });

    now = new Date("2026-11-19T09:00:00.000Z");
    expect(await pickAccount(KILN, NIA, FIRST, { account: BLOG }, deps())).toMatchObject({ ok: true });
    expect(await forTenant(KILN, db).resultWeeks.count()).toBe(0);
    // The week that is over is counted again, from the one it reads now, which had none in it.
    expect(await count("2026-11-19T09:00:00.000Z")).toMatchObject({ kept: 1 });
    expect(await count("2026-11-25T09:00:00.000Z")).toMatchObject({ kept: 1 });
    expect(await card()).toEqual({ value: 4, change: 4, weeks: [["2026-11-09", 0], ["2026-11-16", 4]] });
  });
});
