import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import { MEANINGS } from "@/lib/metrics/meanings";
import { SMALL_BASE } from "@/lib/metrics/measures";
import { readByUse } from "../byUse";
import type { ConnectorActor } from "../grants";
import { accountCheck, CHURN_NOTE, NO_CURRENCY_NOTE, NO_ZONE_NOTE, noCentsNote, noNumbersNote, RETENTION_BASE, RETENTION_NOTE, RETENTION_SMALL_NOTE } from "../handlers/chartmogul";
import { connectorHelp } from "../helpText";
import { checkLiveRequest, readLive } from "../live";
import { collectedStream, parseManifest, pastedFieldsOf } from "../manifest";
import { otherAccountKeyMessage, planRefusedMessage, tokenRefusedMessage } from "../messages";
import { cappedNote, nothingYetNote, wholeMonthsNote } from "../period";
import { getConnector, listConnectors, readyMethods, withOfferedStreams } from "../registry";
import { check, connect, listingOf, setGrants } from "../service";
import { CHARTMOGUL_ACCOUNT, CHARTMOGUL_KEY, madeUpChartMogul, type MadeUpChartMogul } from "../testing/chartmogul";
import { PLANNING } from "../testing/signals";
import { chartmogulManifest } from "./chartmogul";

/**
 * ChartMogul's connector (ADR-0053) against a made-up account that answers the way its API does
 * (../testing/chartmogul.ts). Nothing reaches ChartMogul; the account and every number is invented.
 */

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const admin: ConnectorActor = { kind: "human", uid: "usr_admin", role: "admin" };
const ID = "dcn_cmcmcmcmcmcmcmcmcmcm";
/** Today is 3 Dec in London, so the last finished day is 2 Dec and the last finished month November. */
const NOW = new Date("2026-12-03T10:00:00.000Z");
const manifest = parseManifest(chartmogulManifest);
const health = { state: "ok" as const, lastOkAt: null, lastCheckedAt: null, lastErrorCode: null, failures: 0, pausedUntil: null };
const input = { manifest, connection: { id: ID, tenantId: "ten_a", pausedAt: null, health }, account: CHARTMOGUL_ACCOUNT, token: CHARTMOGUL_KEY };

type Fake = ReturnType<typeof madeUpChartMogul>;
const deps = (cm: Fake, now = NOW) => ({ transport: cm.transport, limit: async () => false, log: () => {}, now });
const live = (cm: Fake, query: { stream: string; by: "day" | "month"; from?: string; to?: string; period?: "last_7_days" | "last_28_days" | "last_90_days" }, now = NOW) => readLive({ ...input, query: { limit: 100, ...query } }, deps(cm, now));
const days = (cm: Fake, over: { from?: string; to?: string } = {}, now = NOW) => live(cm, { stream: "recurring_daily", by: "day", from: "2026-11-30", to: "2026-12-02", ...over }, now);
const months = (cm: Fake, over: { from?: string; to?: string } = {}, now = NOW) => live(cm, { stream: "recurring_monthly", by: "month", from: "2026-09-01", to: "2026-11-30", ...over }, now);
const ACCOUNT_READ = "/v1/account";

describe("the ChartMogul manifest", () => {
  it("is in beta until a real ChartMogul account has been tried, and its listing and help say so", () => {
    expect(manifest.beta).toBe("It was built from ChartMogul's own documentation and not yet tried with a real account.");
    expect(listingOf(manifest).beta).toBe(manifest.beta);
    expect(connectorHelp(manifest).beta).toBe(manifest.beta);
  });

  it("parses: one key that can only read, sent as a Basic sign in, that names its own account", () => {
    expect(() => parseManifest(chartmogulManifest)).not.toThrow();
    expect(manifest.connect).toHaveLength(1);
    expect(manifest.connect[0]).toMatchObject({ method: "token_fields", auth: { field: "apiKey", scheme: "Basic" }, permissions: ["Read-only"] });
    expect(pastedFieldsOf(manifest)).toMatchObject({ bearer: "apiKey", account: null, fields: [{ key: "apiKey", secret: true }] });
    expect(manifest.api.hosts).toEqual(["api.chartmogul.com"]);
    expect(manifest.verify).toEqual({ method: "GET", url: "https://api.chartmogul.com/v1/account", hook: "chartmogul.accountCheck" });
    expect(manifest.uses).toEqual(["vizzy.read", "signals.revenue"]);
  });

  it("is read live only: nothing is collected", () => {
    expect(manifest.hooks).toEqual({ live: "chartmogul.metrics" });
    expect(collectedStream(manifest)).toBeNull();
  });

  it("gives every number a meaning, and reads churn and net retention only by month", () => {
    for (const p of manifest.produces) for (const k of p.measures) expect(Object.keys(MEANINGS), `${p.stream}: ${k}`).toContain(k);
    expect(manifest.produces.map((p) => [p.stream, p.liveBy, p.measures])).toEqual([
      ["recurring_daily", ["day"], ["mrr", "arr", "payingCustomers"]],
      ["recurring_monthly", ["month"], ["mrr", "arr", "payingCustomers", "customerChurn", "netRevenueRetention"]],
    ]);
    expect(MEANINGS.customerChurn.unit).toBe("percent");
    expect(MEANINGS.netRevenueRetention.unit).toBe("percent");
  });

  it("names the permission it asks for in each line of what it reads, and says what it never does", () => {
    for (const s of manifest.shares.filter((x) => x.direction === "read")) expect(s.needs, s.what).toEqual(["Read-only"]);
    const never = manifest.shares.filter((s) => s.direction === "never").map((s) => s.where).join(" ");
    expect(never).toContain("never reads a customer, a subscription or an invoice, and never changes anything in ChartMogul");
  });

  it("asks for a key from someone who sees revenue and will stay, and says who can delete another person's", () => {
    const { steps } = manifest.connect[0] as { steps: string[] };
    expect(steps[0]).toBe("Sign in to ChartMogul as someone who sees the revenue reports and will stay on the account. Their key stops working when they leave.");
    expect(steps.join(" ")).toContain("set its access level to Read-only");
    expect(manifest.disconnect).toContain("For a key someone else made, an Owner or Admin opens Settings, Security & Access, then Team API Keys.");
  });

  it("says churn and net retention come by month only, and that connecting reads last month's totals", () => {
    // Read by month waits on a switch of its own, so neither line promises them a day at a time.
    expect(manifest.summary).toContain("with churn and net retention by month");
    const totals = manifest.shares.find((s) => s.what.startsWith("Recurring revenue"))!;
    expect(totals.detail).toContain("churn and net retention by month only");
    expect(totals.where).toContain("last month's when you connect or press Check");
  });

  it("keeps the same floor under a share as a deck does", () => {
    expect(RETENTION_BASE).toBe(SMALL_BASE);
  });
});

describe("the switches", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("lists ChartMogul only with the core and its own switch, each exactly true, and needs no MCP method", () => {
    vi.stubEnv("CONNECTOR_CHARTMOGUL_ENABLED", "true");
    expect(getConnector("chartmogul")).toBeNull();
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    expect(getConnector("chartmogul")?.name).toBe("ChartMogul");
    expect(readyMethods(manifest)).toEqual(["token_fields"]);
    vi.stubEnv("CONNECTOR_CHARTMOGUL_ENABLED", "yes");
    expect(listConnectors().map((m) => m.id)).not.toContain("chartmogul");
  });

  it("offers the month stream, and churn and net retention with it, only with month reads on", () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_CHARTMOGUL_ENABLED", "true");
    expect(getConnector("chartmogul")!.produces.map((p) => p.stream)).toEqual(["recurring_daily"]);
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
    expect(getConnector("chartmogul")!.produces.map((p) => p.stream)).toEqual(["recurring_daily", "recurring_monthly"]);
    expect(withOfferedStreams(manifest)).toBe(manifest);
  });
});

describe("checking a key", () => {
  it("names the account, and proves the key reads metrics with the last finished month", async () => {
    const cm = madeUpChartMogul();
    expect(await accountCheck({ ...input, account: "" }, deps(cm))).toEqual({ ok: true, account: CHARTMOGUL_ACCOUNT, label: "Fernhill" });
    expect(cm.asked()).toEqual([ACCOUNT_READ, "/v1/metrics/all?start-date=2026-11-01&end-date=2026-11-30&interval=month"]);
  });

  it("counts the last finished month in the account's own time zone", async () => {
    // 1 Dec 00:30 in Tokyo is 30 Nov in London and in Los Angeles.
    const now = new Date("2026-11-30T15:30:00.000Z");
    const asked = async (timeZone: string) => {
      const cm = madeUpChartMogul({ timeZone });
      await accountCheck({ ...input, account: "" }, deps(cm, now));
      return cm.asked()[1];
    };
    expect(await asked("Asia/Tokyo")).toContain("start-date=2026-11-01&end-date=2026-11-30");
    expect(await asked("Europe/London")).toContain("start-date=2026-10-01&end-date=2026-10-31");
    expect(await asked("America/Los_Angeles")).toContain("start-date=2026-10-01&end-date=2026-10-31");
  });

  it("passes an account with nothing in it yet, and one with no name keeps none", async () => {
    expect(await accountCheck({ ...input, account: "" }, deps(madeUpChartMogul({ answers: { metrics: { entries: [] } }, name: " " })))).toEqual({ ok: true, account: CHARTMOGUL_ACCOUNT });
  });

  it("tells a key it doesn't know (401) from an account with no API (403), and a key whose person can't see the numbers (403 on them) as turned down", async () => {
    const wrong = await accountCheck({ ...input, account: "", token: "another-made-up-key-0000" }, deps(madeUpChartMogul()));
    expect(wrong).toEqual({ ok: false, code: "token_refused", retryAfterSec: null });
    for (const where of ["account", "metrics"] as const) {
      const refusal = async (status: number) => accountCheck({ ...input, account: "" }, deps(madeUpChartMogul({ answers: { [where]: status } })));
      expect(await refusal(403), where).toMatchObject({ ok: false, code: where === "account" ? "plan_refused" : "token_refused" });
      // Nothing a person typed is in a question, so one it won't take is ours to change.
      for (const status of [400, 404, 422]) expect(await refusal(status), `${where} ${status}`).toMatchObject({ ok: false, code: "tool_missing" });
      expect(await refusal(429), where).toMatchObject({ ok: false, code: "rate_limited" });
      expect(await refusal(500), where).toMatchObject({ ok: false, code: "provider_error" });
    }
  });

  it("refuses an answer it doesn't know: no account id, or no list of numbers", async () => {
    for (const account of [{}, { id: 7 }, { id: "acc 1" }, { account: { id: CHARTMOGUL_ACCOUNT } }]) {
      expect(await accountCheck({ ...input, account: "" }, deps(madeUpChartMogul({ answers: { account } }))), JSON.stringify(account)).toMatchObject({ ok: false, code: "bad_response" });
    }
    for (const metricsAnswer of [{}, { entries: {} }, { entries: [{ day: "2026-11-30", mrr: 1 }] }, { entries: [{ date: "2019-01-31", mrr: 1 }] }]) {
      expect(await accountCheck({ ...input, account: "" }, deps(madeUpChartMogul({ answers: { metrics: metricsAnswer } }))), JSON.stringify(metricsAnswer)).toMatchObject({ ok: false, code: "bad_response" });
    }
  });

  it("refuses a key that names another account than the one the connection reads, before any number is asked for", async () => {
    const cm = madeUpChartMogul({ id: "acc_madeup0000000000000002" });
    expect(await accountCheck(input, deps(cm))).toMatchObject({ ok: false, code: "account_refused" });
    expect(await days(cm)).toMatchObject({ ok: false, code: "account_refused" });
    expect(cm.asked()).toEqual([ACCOUNT_READ, ACCOUNT_READ]);
  });
});

describe("reading by day", () => {
  it("reads recurring revenue in the account's currency, from cents, with ChartMogul's own ARR and its customers", async () => {
    const cm = madeUpChartMogul();
    const r = await days(cm);
    expect(cm.asked()).toEqual([ACCOUNT_READ, "/v1/metrics/all?start-date=2026-11-30&end-date=2026-12-02&interval=day"]);
    // 74 customers in November, 75 in December, at 100.00 each. ARR isn't 12 times a month here, so it was read.
    expect(r).toMatchObject({
      ok: true,
      answer: {
        rows: [
          { day: "2026-11-30", currency: "GBP", mrr: 7400, arr: 89300, payingCustomers: 74 },
          { day: "2026-12-01", currency: "GBP", mrr: 7500, arr: 90500, payingCustomers: 75 },
          { day: "2026-12-02", currency: "GBP", mrr: 7500, arr: 90500, payingCustomers: 75 },
        ],
        period: { from: "2026-11-30", to: "2026-12-02", timeZone: "Europe/London", finalThrough: "2026-12-02" },
        notes: [],
        more: false,
      },
    });
    expect(r.ok && r.answer.unpriced).toBeUndefined();
  });

  it("keeps pennies, and a real zero as a zero", async () => {
    const cents = madeUpChartMogul({ answers: { metrics: { entries: [{ date: "2026-12-01", mrr: 123_45, arr: 1_481_40, customers: 1 }, { date: "2026-12-02", mrr: 0, arr: 0, customers: 0 }] } } });
    const r = await days(cents);
    expect(r.ok && r.answer.rows).toEqual([
      { day: "2026-12-01", currency: "GBP", mrr: 123.45, arr: 1481.4, payingCustomers: 1 },
      { day: "2026-12-02", currency: "GBP", mrr: 0, arr: 0, payingCustomers: 0 },
    ]);
  });

  it("ends a named period on the last finished day in the account's own time zone, ahead of UTC and behind it", async () => {
    // 2 Dec 15:30 UTC: 3 Dec 00:30 in Tokyo, 2 Dec 07:30 in Los Angeles.
    const now = new Date("2026-12-02T15:30:00.000Z");
    const week = async (timeZone: string) => live(madeUpChartMogul({ timeZone }), { stream: "recurring_daily", by: "day", period: "last_7_days" }, now);
    expect(await week("Asia/Tokyo")).toMatchObject({ ok: true, answer: { period: { from: "2026-11-26", to: "2026-12-02", timeZone: "Asia/Tokyo" } } });
    expect(await week("America/Los_Angeles")).toMatchObject({ ok: true, answer: { period: { from: "2026-11-25", to: "2026-12-01", timeZone: "America/Los_Angeles" } } });
  });

  it("caps days not over yet with a note, and asks for no numbers when none are over", async () => {
    const capped = await days(madeUpChartMogul(), { from: "2026-12-01", to: "2026-12-03" });
    expect(capped.ok && [capped.answer.rows.map((r) => r.day), capped.answer.notes]).toEqual([["2026-12-01", "2026-12-02"], [cappedNote("ChartMogul", "2026-12-02")]]);
    const cm = madeUpChartMogul();
    const none = await days(cm, { from: "2026-12-03", to: "2026-12-03" });
    expect(none).toMatchObject({ ok: true, answer: { rows: [], notes: [nothingYetNote("ChartMogul", "2026-12-03", "2026-12-03", "2026-12-02")] } });
    expect(cm.asked()).toEqual([ACCOUNT_READ]);
  });

  it("works the days out in UTC, and says so, when the account names no time zone it knows", async () => {
    for (const timeZone of [undefined, null, "", "Nowhere/Land"]) {
      const r = await live(madeUpChartMogul({ timeZone }), { stream: "recurring_daily", by: "day", period: "last_7_days" });
      expect(r, String(timeZone)).toMatchObject({ ok: true, answer: { period: { from: "2026-11-26", to: "2026-12-02", timeZone: "UTC" }, notes: [NO_ZONE_NOTE] } });
    }
  });

  it("reads amounts from cents in every currency that has them, whatever this computer's own currency data says", async () => {
    for (const currency of ["HUF", "COP", "IDR", "PKR"]) {
      const r = await days(madeUpChartMogul({ currency }));
      expect(r.ok && [r.answer.rows[0], r.answer.notes], currency).toEqual([{ day: "2026-11-30", currency, mrr: 7400, arr: 89300, payingCustomers: 74 }, []]);
    }
  });

  it("leaves amounts out, never 100 times out, in a currency with no cents or three decimal places, and with none named", async () => {
    for (const currency of ["JPY", "KWD"]) {
      const r = await days(madeUpChartMogul({ currency }));
      expect(r.ok && r.answer.rows[0], currency).toEqual({ day: "2026-11-30", currency, mrr: null, arr: null, payingCustomers: 74 });
      expect(r, currency).toMatchObject({ ok: true, answer: { notes: [noCentsNote(currency)], unpriced: true } });
    }
    for (const currency of [undefined, null, "", "gbp", "pounds"]) {
      const r = await days(madeUpChartMogul({ currency }));
      expect(r.ok && r.answer.rows[0], String(currency)).toEqual({ day: "2026-11-30", currency: null, mrr: null, arr: null, payingCustomers: 74 });
      expect(r, String(currency)).toMatchObject({ ok: true, answer: { notes: [NO_CURRENCY_NOTE], unpriced: true } });
    }
  });

  it("gives null, never zero, for a number missing from a day or in a shape it doesn't know", async () => {
    const entries = [
      { date: "2026-11-30", mrr: "740000", arr: null, customers: "74" },
      { date: "2026-12-01", customers: 74.5 },
      { date: "2026-12-02T00:00:00Z", mrr: 750000, arr: 9_050_000, customers: -1 },
    ];
    const r = await days(madeUpChartMogul({ answers: { metrics: { entries } } }));
    expect(r.ok && r.answer.rows).toEqual([
      { day: "2026-11-30", currency: "GBP", mrr: null, arr: null, payingCustomers: null },
      { day: "2026-12-01", currency: "GBP", mrr: null, arr: null, payingCustomers: null },
      { day: "2026-12-02", currency: "GBP", mrr: 7500, arr: 90500, payingCustomers: null },
    ]);
  });

  it("puts days in order, and leaves out any it didn't ask for", async () => {
    const entries = [{ date: "2026-12-02", customers: 2 }, { date: "2026-11-29", customers: 9 }, { date: "2026-11-30", customers: 1 }, { date: "2026-12-03", customers: 9 }, null, "2026-12-01"];
    const r = await days(madeUpChartMogul({ answers: { metrics: { entries } } }));
    expect(r.ok && r.answer.rows.map((x) => [x.day, x.payingCustomers])).toEqual([["2026-11-30", 1], ["2026-12-02", 2]]);
  });

  it("fails as a whole when the numbers are refused, naming the plan apart from the key", async () => {
    expect(await days(madeUpChartMogul({ answers: { account: 403 } }))).toMatchObject({ ok: false, code: "plan_refused" });
    for (const status of [401, 403]) expect(await days(madeUpChartMogul({ answers: { metrics: status } })), String(status)).toMatchObject({ ok: false, code: "token_refused" });
    expect(await days(madeUpChartMogul({ answers: { metrics: 400 } }))).toMatchObject({ ok: false, code: "tool_missing" });
    expect(await days(madeUpChartMogul({ answers: { metrics: { summary: {} } } }))).toMatchObject({ ok: false, code: "bad_response" });
  });

  it("says ChartMogul gave nothing when its list is empty, and nothing else", async () => {
    const byDay = await days(madeUpChartMogul({ currency: "JPY", answers: { metrics: { entries: [] } } }));
    expect(byDay.ok && [byDay.answer.rows, byDay.answer.notes, byDay.answer.unpriced]).toEqual([[], [noNumbersNote("2026-11-30", "2026-12-02")], undefined]);
    const byMonth = await months(madeUpChartMogul({ answers: { metrics: { entries: [] }, retention: { entries: [] } } }));
    expect(byMonth.ok && [byMonth.answer.rows, byMonth.answer.notes]).toEqual([[], [noNumbersNote("2026-09-01", "2026-11-30")]]);
  });
});

describe("reading by month", () => {
  it("reads each month's end with its churn and net retention, asking for the year before to work from and never showing it", async () => {
    const cm = madeUpChartMogul({ churn: (i) => i / 10, retention: (m) => (m === "2026-11-01" ? 108.4 : 97.25) });
    const r = await months(cm);
    expect(cm.asked()).toEqual([
      ACCOUNT_READ,
      "/v1/metrics/all?start-date=2025-09-01&end-date=2026-11-30&interval=month",
      "/v2/metrics/net_mrr_retention?start=2026-09-01&end=2026-11-30&interval=month",
    ]);
    // September 2026 is the 33rd month since January 2024 (i 32): 72 customers at its end.
    expect(r).toMatchObject({
      ok: true,
      answer: {
        by: "month",
        rows: [
          { day: "2026-09-01", currency: "GBP", mrr: 7200, arr: 86900, payingCustomers: 72, customerChurn: 3.2, netRevenueRetention: 97.25 },
          { day: "2026-10-01", currency: "GBP", mrr: 7300, arr: 88100, payingCustomers: 73, customerChurn: 3.3, netRevenueRetention: 97.25 },
          { day: "2026-11-01", currency: "GBP", mrr: 7400, arr: 89300, payingCustomers: 74, customerChurn: 3.4, netRevenueRetention: 108.4 },
        ],
        period: { from: "2026-09-01", to: "2026-11-30", timeZone: "Europe/London" },
        notes: [],
      },
    });
  });

  it("keeps a month nobody left at 0% churn, and has none for the first month, which nobody started", async () => {
    const r = await months(madeUpChartMogul({ first: "2026-10-01", customers: () => 12, churn: () => 0 }));
    expect(r.ok && r.answer.rows.map((x) => [x.day, x.payingCustomers, x.customerChurn])).toEqual([["2026-09-01", 0, null], ["2026-10-01", 12, null], ["2026-11-01", 12, 0]]);
    expect(r.ok && r.answer.notes).toEqual([CHURN_NOTE, RETENTION_SMALL_NOTE]);
  });

  it("gives no churn for a share it doesn't know", async () => {
    for (const churn of [null, undefined, "3.1", -1, 100.1, Number.NaN]) {
      const r = await months(madeUpChartMogul({ churn: () => churn }));
      expect(r.ok && r.answer.rows.every((x) => x.customerChurn === null), String(churn)).toBe(true);
      expect(r.ok && r.answer.notes, String(churn)).toEqual([CHURN_NOTE]);
    }
  });

  it("gives an account three months old no net retention, and says why", async () => {
    const r = await months(madeUpChartMogul({ first: "2026-09-01", customers: (i) => 20 + i, retention: () => 0 }));
    expect(r.ok && r.answer.rows.map((x) => [x.day, x.mrr, x.netRevenueRetention])).toEqual([["2026-09-01", 2000, null], ["2026-10-01", 2100, null], ["2026-11-01", 2200, null]]);
    expect(r.ok && r.answer.notes).toEqual([CHURN_NOTE, RETENTION_SMALL_NOTE]);
  });

  it("leaves net retention out for fewer than 10 paying customers a year before, and gives it from 10", async () => {
    // November 2025 is the 23rd month (i 22): 9 customers then, or 10.
    const nine = await months(madeUpChartMogul({ customers: (i) => (i <= 22 ? 9 : 50) }), { from: "2026-11-01" });
    expect(nine.ok && [nine.answer.rows[0]!.netRevenueRetention, nine.answer.notes]).toEqual([null, [RETENTION_SMALL_NOTE]]);
    const ten = await months(madeUpChartMogul({ customers: (i) => (i <= 22 ? 10 : 50) }), { from: "2026-11-01" });
    expect(ten.ok && [ten.answer.rows[0]!.netRevenueRetention, ten.answer.notes]).toEqual([108.4, []]);
  });

  it("gives no net retention over less than 12 months, in a shape it doesn't know, or at 0, which may mean there is none", async () => {
    const short = { entries: [{ date: "2026-11-30", YoY_net_mrr_retention: 140, YoY_interval_start: "2026-03-01" }] };
    const r = await months(madeUpChartMogul({ answers: { retention: short } }), { from: "2026-11-01" });
    expect(r.ok && [r.answer.rows[0]!.netRevenueRetention, r.answer.notes]).toEqual([null, [RETENTION_NOTE]]);
    for (const share of [null, "108.4", -3, 0]) {
      const x = await months(madeUpChartMogul({ retention: () => share }), { from: "2026-11-01" });
      expect(x.ok && [x.answer.rows[0]!.netRevenueRetention, x.answer.notes], String(share)).toEqual([null, [RETENTION_NOTE]]);
    }
  });

  it("gives no net retention when the year before is missing, without calling it small", async () => {
    // Only the month asked for and the one before it: nothing for November 2025.
    const entries = [{ date: "2026-10-31", customers: 73, mrr: 7_300_00 }, { date: "2026-11-30", customers: 74, mrr: 7_400_00, "customer-churn-rate": 3.1 }];
    const r = await months(madeUpChartMogul({ answers: { metrics: { entries } } }), { from: "2026-11-01" });
    expect(r.ok && [r.answer.rows, r.answer.notes]).toEqual([[{ day: "2026-11-01", currency: "GBP", mrr: 7400, arr: null, payingCustomers: 74, customerChurn: 3.1, netRevenueRetention: null }], [RETENTION_NOTE]]);
  });

  it("still gives the other numbers when only net retention can't be read, and says so", async () => {
    for (const retention of [403, 404, 429, 500, {}, { entries: [{ day: "2026-11-30" }] }]) {
      const r = await months(madeUpChartMogul({ answers: { retention } }));
      expect(r.ok && r.answer.rows.at(-1), JSON.stringify(retention)).toMatchObject({ day: "2026-11-01", mrr: 7400, customerChurn: 3.1, netRevenueRetention: null });
      expect(r.ok && r.answer.notes, JSON.stringify(retention)).toEqual([RETENTION_NOTE]);
    }
  });

  it("ends with the last month finished in the account's own time zone, never with one still running", async () => {
    // 1 Dec 03:00 UTC is still 30 Nov in Los Angeles, so November isn't over there.
    const now = new Date("2026-12-01T03:00:00.000Z");
    const la = await months(madeUpChartMogul({ timeZone: "America/Los_Angeles" }), {}, now);
    expect(la).toMatchObject({ ok: true, answer: { period: { from: "2026-09-01", to: "2026-10-31" }, notes: [wholeMonthsNote("ChartMogul", "2026-09-01", "2026-10-31")] } });
    expect(la.ok && la.answer.rows.map((x) => x.day)).toEqual(["2026-09-01", "2026-10-01"]);
    const london = await months(madeUpChartMogul(), {}, now);
    expect(london).toMatchObject({ ok: true, answer: { period: { to: "2026-11-30" }, notes: [] } });
    const cm = madeUpChartMogul({ timeZone: "America/Los_Angeles" });
    expect(await months(cm, { from: "2026-11-01" }, now)).toMatchObject({ ok: true, answer: { rows: [], notes: [nothingYetNote("ChartMogul", "2026-11-01", "2026-11-30", "2026-11-29")] } });
    expect(cm.asked()).toEqual([ACCOUNT_READ]);
  });

  it("ignores a part month in an answer: only a row dated a month's last day is that month", async () => {
    const entries = [{ date: "2026-09-30", customers: 30 }, { date: "2026-10-14", customers: 99 }, { date: "2026-10-31", customers: 31 }, { date: "2026-11-30", customers: 32 }];
    const r = await months(madeUpChartMogul({ answers: { metrics: { entries } } }));
    expect(r.ok && r.answer.rows.map((x) => [x.day, x.payingCustomers])).toEqual([["2026-09-01", 30], ["2026-10-01", 31], ["2026-11-01", 32]]);
  });

  it("reads 13 months at most, by month on its month stream only", () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
    const ask = (stream: string, by: string, from: string) => checkLiveRequest(manifest, { stream, by, from, to: "2026-11-30" }, NOW);
    expect(ask("recurring_monthly", "month", "2025-11-01")).toMatchObject({ ok: true });
    expect(ask("recurring_monthly", "month", "2025-10-01")).toEqual({ ok: false, error: "too_many_months" });
    expect(ask("recurring_daily", "month", "2026-09-01")).toEqual({ ok: false, error: "by_not_allowed" });
    expect(ask("recurring_monthly", "day", "2026-11-01")).toEqual({ ok: false, error: "by_not_allowed" });
    vi.unstubAllEnvs();
  });
});

describe("what it calls", () => {
  it("only reads: three addresses, each with GET, the key only in the sign in header and never logged", async () => {
    const cm = madeUpChartMogul({ answers: { retention: 500 } });
    const lines: string[] = [];
    const d = { ...deps(cm), log: (l: string) => lines.push(l) };
    await accountCheck({ ...input, account: "" }, d);
    await readLive({ ...input, query: { stream: "recurring_daily", by: "day", period: "last_28_days", limit: 100 } }, d);
    await readLive({ ...input, query: { stream: "recurring_monthly", by: "month", from: "2026-09-01", to: "2026-11-30", limit: 100 } }, d);
    expect([...new Set(cm.asked().map((u) => u.split("?")[0]))].sort()).toEqual(["/v1/account", "/v1/metrics/all", "/v2/metrics/net_mrr_retention"]);
    for (const [url, init] of cm.transport.mock.calls) {
      expect(init.method).toBe("GET");
      expect(init.body).toBeUndefined();
      expect(url).not.toContain(CHARTMOGUL_KEY);
      expect((init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from(`${CHARTMOGUL_KEY}:`).toString("base64")}`);
    }
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain(CHARTMOGUL_KEY);
    expect(lines.join("\n")).not.toContain(Buffer.from(`${CHARTMOGUL_KEY}:`).toString("base64"));
  });
});

describe("connecting ChartMogul, and what reads it", () => {
  let db: FakeFirestore;
  let cm: Fake;
  const service = (over: { newId?: () => string } = {}) => ({ ...deps(cm), db, newId: () => ID, ...over });
  const on = (over: MadeUpChartMogul = {}) => {
    cm = madeUpChartMogul(over);
  };
  const paste = (body: Record<string, unknown> = {}, over: { newId?: () => string } = {}) => connect(A, admin, "chartmogul", { fields: { apiKey: CHARTMOGUL_KEY }, ...body }, service(over));

  beforeEach(() => {
    db = new FakeFirestore();
    on();
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_CHARTMOGUL_ENABLED", "true");
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
    vi.stubEnv("CONNECTORS_VAULT_KEY", "chartmogul-test-vault-root-0123456789");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("checks the key first, then saves it sealed, named for the account it reads", async () => {
    const r = await paste();
    expect(r).toMatchObject({ ok: true, status: 201, value: { id: ID, label: "Fernhill", details: { method: "token_fields", account: CHARTMOGUL_ACCOUNT, grants: [] } } });
    const raw = db.raw("data_connections", ID)!;
    expect(raw.secrets).toMatchObject({ apiKey: { encKeyId: expect.stringMatching(/^[0-9a-f]{16}$/) } });
    expect(JSON.stringify(raw)).not.toContain(CHARTMOGUL_KEY);
    expect(JSON.stringify(r)).not.toContain(CHARTMOGUL_KEY);
  });

  it("connects one account once, whichever of its keys is pasted", async () => {
    await paste();
    expect(await paste({}, { newId: () => "dcn_dddddddddddddddddddd" })).toMatchObject({ ok: false, status: 409, error: "already_connected" });
    expect(db.dump("data_connections")).toHaveLength(1);
  });

  it("saves nothing for a key ChartMogul turns down, or a plan with no API, and says which", async () => {
    const wrong = await connect(A, admin, "chartmogul", { fields: { apiKey: "another-made-up-key-0000" } }, service());
    expect(wrong).toMatchObject({ ok: false, status: 502, error: "token_refused", message: tokenRefusedMessage("ChartMogul", "connecting", false) });
    expect(tokenRefusedMessage("ChartMogul", "connecting", false)).toBe("ChartMogul turned the token down, so nothing was saved. Paste the whole token again, or make a new one with the permissions listed here.");
    // A key whose person can't see the numbers is turned down too: a new one is what the words ask for.
    on({ answers: { metrics: 403 } });
    expect(await paste()).toMatchObject({ ok: false, status: 502, error: "token_refused", message: tokenRefusedMessage("ChartMogul", "connecting", false) });
    on({ answers: { account: 403 } });
    const plan = await paste();
    expect(plan).toMatchObject({ ok: false, status: 409, error: "plan_refused", message: planRefusedMessage("ChartMogul", manifest.planNeeded) });
    expect(!plan.ok && plan.message).toBe("This ChartMogul plan has no API. Check in ChartMogul that your plan includes it and hasn't passed its limit, then connect again.");
    expect(await connect(A, admin, "chartmogul", { fields: { apiKey: "not a key at all, with spaces" } }, service())).toMatchObject({ ok: false, status: 400, error: "invalid_fields", message: "Check API key." });
    expect(db.dump("data_connections")).toEqual([]);
  });

  it("Reconnect takes a new key for the same account, and refuses another account's with nothing changed", async () => {
    await paste();
    expect(await paste({ replace: ID })).toMatchObject({ ok: true, status: 200 });
    const before = JSON.stringify(db.raw("data_connections", ID));
    on({ id: "acc_madeup0000000000000002" });
    expect(await paste({ replace: ID })).toMatchObject({ ok: false, status: 409, error: "other_account", message: otherAccountKeyMessage("ChartMogul") });
    expect(JSON.stringify(db.raw("data_connections", ID))).toBe(before);
    // Check now finds the same.
    expect(await check(A, admin, ID, service())).toMatchObject({ ok: true, value: { check: { ok: false, code: "account_refused" }, connection: { health: { state: "broken" } } } });
  });

  it("needs attention once the numbers are refused, as when its person loses access there, so nothing goes on asking it", async () => {
    await paste();
    on({ answers: { metrics: 403 } });
    expect(await check(A, admin, ID, service())).toMatchObject({ ok: true, value: { check: { ok: false, code: "token_refused" }, connection: { health: { state: "broken" } } } });
  });

  it("feeds readByUse for revenue only once members and Vizzy may both read it, by day and by month", async () => {
    await paste();
    const ask = { measures: ["mrr", "arr", "payingCustomers"] as const, by: "day" as const, period: "last_7_days" as const };
    expect((await readByUse(A, "signals.revenue", { ...ask, measures: [...ask.measures] }, { ...service(), job: "raise_deck" })).reads).toEqual([]);
    await setGrants(A, admin, ID, { grants: PLANNING }, service());
    const byDay = await readByUse(A, "signals.revenue", { ...ask, measures: [...ask.measures] }, { ...service(), job: "raise_deck" });
    expect(byDay.failed).toEqual([]);
    expect(byDay.reads).toMatchObject([{ connectorId: "chartmogul", connector: "ChartMogul", stream: "recurring_daily", from: "live", period: { from: "2026-11-26", to: "2026-12-02", timeZone: "Europe/London" } }]);
    expect(byDay.reads[0]!.rows.at(-1)).toEqual({ keys: { day: "2026-12-02", currency: "GBP" }, m: { mrr: 7500, arr: 90500, payingCustomers: 75 } });
    const byMonth = await readByUse(A, "signals.revenue", { measures: ["customerChurn", "netRevenueRetention", "payingCustomers"], by: "month", period: { from: "2026-11-01", to: "2026-11-30" } }, { ...service(), job: "raise_deck" });
    expect(byMonth.reads[0]).toMatchObject({ stream: "recurring_monthly", rows: [{ keys: { day: "2026-11-01", currency: "GBP" }, m: { customerChurn: 3.1, netRevenueRetention: 108.4, payingCustomers: 74 } }] });
  });
});
