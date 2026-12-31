import { describe, expect, it, vi } from "vitest";
import { parseManifest } from "../manifest";
import { ga4Manifest } from "../manifests/ga4";
import { readLive } from "../live";
import { siteActions, PLACES_MAX } from "./googleAnalyticsActions";
import { LIVE_HOOKS } from "./index";
import { notFinalNote, OTHER_NOTE, SAMPLED_NOTE, THRESHOLD_NOTE } from "./googleAnalytics";

// Google is never called: the transport is a stub that answers like the Analytics Admin and Data
// APIs. A made-up pottery studio's property, actions and pages.
const manifest = parseManifest(ga4Manifest);
const TOKEN = "made-up-google-access";
const NOW = new Date("2026-11-21T10:00:00.000Z");
const health = { state: "ok" as const, lastOkAt: null, lastCheckedAt: null, lastErrorCode: null, failures: 0, pausedUntil: null };
const input = (query: Record<string, unknown>, account = "properties/1000") => ({
  manifest,
  connection: { id: "dcn_aaaaaaaaaaaaaaaaaaaa", tenantId: "ten_a", pausedAt: null, health },
  account,
  token: TOKEN,
  query: { stream: "site_actions", from: "2026-11-09", to: "2026-11-15", limit: 100, ...query } as Parameters<typeof siteActions>[0]["query"],
  today: "2026-11-21",
});
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function deps(...responses: Response[]) {
  const transport = vi.fn(async (_url: string, _init: RequestInit) => responses.shift() ?? answer({}, 500));
  return { transport, deps: { transport, limit: async () => false, log: () => {}, now: NOW } };
}
const LONDON = { timeZone: "Europe/London" };
const report = (rows: Array<[string[], number | string]>, over: Record<string, unknown> = {}) =>
  answer({ rows: rows.map(([at, n]) => ({ dimensionValues: at.map((value) => ({ value })), metricValues: [{ value: String(n) }] })), rowCount: rows.length, metadata: LONDON, ...over });
const marks = (...names: string[]) => answer({ keyEvents: names.map((eventName, i) => ({ name: `properties/1000/keyEvents/${i}`, eventName })) });
const sent = (t: { mock: { calls: Array<[string, RequestInit]> } }, i = 0) => JSON.parse(String(t.mock.calls[i]![1].body)) as Record<string, unknown>;

describe("the actions a site marks", () => {
  it("are listed by name, with how often each happened, and the ones that didn't at 0", async () => {
    const { transport, deps: d } = deps(marks("class_booked", "kiln_ordered", "newsletter_joined"), report([[["kiln_ordered"], 4], [["class_booked"], 11]]));
    expect(await siteActions(input({ by: "action" }), d)).toEqual({
      ok: true,
      rows: [
        { action: "class_booked", ga4Actions: 11 },
        { action: "kiln_ordered", ga4Actions: 4 },
        { action: "newsletter_joined", ga4Actions: 0 },
      ],
      notes: [],
      period: { from: "2026-11-09", to: "2026-11-15", timeZone: "Europe/London", finalThrough: "2026-11-15" },
      more: false,
    });
    expect(transport.mock.calls.map(([url, init]) => [init.method, url])).toEqual([
      ["GET", "https://analyticsadmin.googleapis.com/v1beta/properties/1000/keyEvents?pageSize=200"],
      ["POST", "https://analyticsdata.googleapis.com/v1beta/properties/1000:runReport"],
    ]);
    // The report Google's guide shows for one event: eventCount, held to its name.
    expect(sent(transport, 1)).toEqual({
      dateRanges: [{ startDate: "2026-11-09", endDate: "2026-11-15" }],
      dimensions: [{ name: "eventName" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: ["class_booked", "kiln_ordered", "newsletter_joined"], caseSensitive: true } } },
      limit: 3,
      returnPropertyQuota: true,
    });
  });

  it("are none when it marks none, and no report is asked for then: Google refuses an empty list", async () => {
    for (const none of [{}, { keyEvents: [] }]) {
      const { transport, deps: d } = deps(answer(none));
      expect(await siteActions(input({ by: "action" }), d)).toMatchObject({ ok: true, rows: [], more: false, period: { from: "2026-11-09", to: "2026-11-15" } });
      expect(transport).toHaveBeenCalledTimes(1);
    }
    // A named period ends yesterday, as it does everywhere.
    const { deps: d } = deps(answer({}));
    expect(await siteActions(input({ by: "action", from: undefined, to: undefined, period: "last_7_days" }), d)).toMatchObject({ ok: true, period: { from: "2026-11-14", to: "2026-11-20" } });
  });

  it("are listed once each, and a name that isn't one is left out", async () => {
    const { transport, deps: d } = deps(answer({ keyEvents: [{ eventName: "class_booked" }, { eventName: "class_booked" }, { eventName: 7 }, null, { eventName: "a\nb" }, { eventName: "  " }] }), report([]));
    expect(await siteActions(input({ by: "action" }), d)).toMatchObject({ ok: true, rows: [{ action: "class_booked", ga4Actions: 0 }] });
    expect(sent(transport, 1)).toMatchObject({ limit: 1 });
  });
});

describe("one action by day", () => {
  it("has every day of the days asked, at 0 where Google gives none, and only that action, spelled as the site spells it", async () => {
    const { transport, deps: d } = deps(report([[["20261112"], 3], [["20261109"], 1]]));
    const r = await siteActions(input({ by: "day", action: "Class booked" }), d);
    expect(r.ok && r.rows).toEqual([
      { day: "2026-11-09", ga4Actions: 1 },
      { day: "2026-11-10", ga4Actions: 0 },
      { day: "2026-11-11", ga4Actions: 0 },
      { day: "2026-11-12", ga4Actions: 3 },
      { day: "2026-11-13", ga4Actions: 0 },
      { day: "2026-11-14", ga4Actions: 0 },
      { day: "2026-11-15", ga4Actions: 0 },
    ]);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(sent(transport)).toMatchObject({
      dimensions: [{ name: "date" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { matchType: "EXACT", value: "Class booked", caseSensitive: true } } },
    });
  });

  it("is all zeros for one that never happened, however Google writes no rows", async () => {
    const { deps: d } = deps(answer({ metadata: LONDON }));
    const r = await siteActions(input({ by: "day", action: "class_booked", to: "2026-11-10" }), d);
    expect(r.ok && r.rows).toEqual([{ day: "2026-11-09", ga4Actions: 0 }, { day: "2026-11-10", ga4Actions: 0 }]);
  });

  it("holds the most days a read may ask for", async () => {
    const days = Array.from({ length: 93 }, (_, i) => new Date(Date.UTC(2026, 7, 15 + i)).toISOString().slice(0, 10));
    const { deps: d } = deps(report(days.map((day) => [[day.replace(/-/g, "")], 1])));
    const r = await siteActions(input({ by: "day", action: "class_booked", from: days[0], to: days[92] }), d);
    expect(r).toMatchObject({ ok: true, more: false });
    expect(r.ok && r.rows).toHaveLength(93);
    expect(r.ok && r.rows.every((row) => row.ga4Actions === 1)).toBe(true);
  });

  it("ends yesterday in the property's zone, and says which days Google may still add to", async () => {
    // 10:00 UTC on 21 Nov: the day isn't over in London, so the second read ends on 20 Nov.
    const { transport, deps: d } = deps(report([]), report([[["20261120"], 2]]));
    const r = await siteActions(input({ by: "day", action: "class_booked", from: "2026-11-18", to: "2026-11-21" }), d);
    expect(sent(transport, 1).dateRanges).toEqual([{ startDate: "2026-11-18", endDate: "2026-11-20" }]);
    expect(r.ok && r.rows.at(-1)).toEqual({ day: "2026-11-20", ga4Actions: 2 });
    expect(r.ok && r.notes).toContain(notFinalNote("2026-11-20", "2026-11-20"));
    // None of the days is over: nothing to say of them, not zeros.
    const today = deps(report([]));
    expect(await siteActions(input({ by: "day", action: "class_booked", from: "2026-11-21", to: "2026-11-21" }), today.deps)).toMatchObject({ ok: true, rows: [], more: false });
    expect(today.transport).toHaveBeenCalledTimes(1);
  });
});

describe("what brought one action", () => {
  const OURS = "yg-0123abcd";
  const OTHER = "yg-9z8y7x6w";

  it("is our own link where the visit began with one, and the page it began on for the rest", async () => {
    const { transport, deps: d } = deps(
      report([
        [["(not set)", "/"], 9],
        [[OURS, "/classes?utm_content=yg-0123abcd"], 5],
        [["spring-sale", "/classes"], 4],
        [[OTHER, "/"], 2],
        [["(not set)", "/classes"], 1],
      ]),
    );
    expect(await siteActions(input({ by: "tag", action: "class_booked" }), d)).toMatchObject({
      ok: true,
      // Ours first. A tag somebody else made isn't told: those visits count for the page they began on.
      rows: [
        { tag: OURS, landing: "/classes", ga4Actions: 5 },
        { tag: OTHER, landing: "/", ga4Actions: 2 },
        { tag: null, landing: "/", ga4Actions: 9 },
        { tag: null, landing: "/classes", ga4Actions: 5 },
      ],
      more: false,
    });
    expect(sent(transport)).toMatchObject({
      dimensions: [{ name: "sessionManualAdContent" }, { name: "landingPage" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "class_booked" } } },
      orderBys: [{ metric: { metricName: "eventCount" }, desc: true }],
      limit: PLACES_MAX,
    });
  });

  it("leaves out what says neither, and keeps a tag of ours whose page isn't known", async () => {
    const { deps: d } = deps(report([[["(not set)", "(not set)"], 6], [["", ""], 2], [[OURS, "(not set)"], 3], [["(not set)", "MainActivity"], 1]]));
    expect(await siteActions(input({ by: "tag", action: "class_booked" }), d)).toMatchObject({ ok: true, rows: [{ tag: OURS, landing: null, ga4Actions: 3 }] });
  });

  it("never reads the start of a page's path as the name of a site", async () => {
    const { deps: d } = deps(report([[["(not set)", "//classes/evening"], 4], [["(not set)", "/classes/evening"], 1]]));
    expect(await siteActions(input({ by: "tag", action: "class_booked" }), d)).toMatchObject({ ok: true, rows: [{ tag: null, landing: "/classes/evening", ga4Actions: 5 }] });
  });

  it("says when there was more than it gives: a longer list, or what Google rolls up as (other)", async () => {
    expect(await siteActions(input({ by: "tag", action: "class_booked" }), deps(report([[["(not set)", "/"], 9]], { rowCount: 501 })).deps)).toMatchObject({ ok: true, more: true });
    expect(await siteActions(input({ by: "tag", action: "class_booked" }), deps(report([[["(other)", "(other)"], 40], [["(not set)", "/"], 9]])).deps)).toMatchObject({ ok: true, rows: [{ landing: "/", ga4Actions: 9 }], more: true });
  });
});

describe("numbers of a site's actions", () => {
  it("are never made up from an answer that can't be read", async () => {
    const day = { by: "day", action: "class_booked" };
    const odd = [answer({ rows: "none", metadata: LONDON }), report([[["20261109"], "many"]]), report([[["9 November"], 1]]), answer({ rows: [{ metricValues: [{ value: "1" }] }], metadata: LONDON }), answer(null)];
    for (const res of odd) expect(await siteActions(input(day), deps(res).deps)).toEqual({ ok: false, code: "bad_response", retryAfterSec: null });
    for (const res of [answer({ keyEvents: "none" }), answer("no")]) expect(await siteActions(input({ by: "action" }), deps(res).deps)).toMatchObject({ ok: false, code: "bad_response" });
    expect(await siteActions(input({ by: "action" }), deps(marks("class_booked"), report([[["class_booked"], ""]])).deps)).toMatchObject({ ok: false, code: "bad_response" });
  });

  it("say so when Google held some back, put some under (other) or worked them out from a sample", async () => {
    const day = { by: "day", action: "class_booked" };
    const held = await siteActions(input(day), deps(report([], { metadata: { ...LONDON, subjectToThresholding: true } })).deps);
    expect(held).toMatchObject({ ok: true, inexact: true, notes: [THRESHOLD_NOTE] });
    const sampled = await siteActions(input(day), deps(report([], { metadata: { ...LONDON, samplingMetadatas: [{ samplesReadCount: "10", samplingSpaceSize: "100" }] } })).deps);
    expect(sampled).toMatchObject({ ok: true, inexact: true, notes: [SAMPLED_NOTE] });
    // Google says that rows were lost from the report, never whether it was these.
    const lost = await siteActions(input(day), deps(report([], { metadata: { ...LONDON, dataLossFromOtherRow: true } })).deps);
    expect(lost).toMatchObject({ ok: true, inexact: true, notes: [OTHER_NOTE] });
    expect(await siteActions(input({ by: "tag", action: "class_booked" }), deps(report([[["yg-0123abcd", "/"], 1]], { metadata: { ...LONDON, dataLossFromOtherRow: true } })).deps)).toMatchObject({ ok: true, inexact: true });
    expect(await siteActions(input(day), deps(report([])).deps)).not.toHaveProperty("inexact");
  });

  it("aren't asked for without a property, one it may not read, or a question it has no report for", async () => {
    const { transport, deps: d } = deps();
    expect(await siteActions(input({ by: "action" }, ""), d)).toMatchObject({ ok: false, code: "account_needed" });
    expect(await siteActions(input({ by: "action" }, "properties/1/../2"), d)).toMatchObject({ ok: false, code: "account_refused" });
    for (const q of [{ by: "day" }, { by: "tag" }, { by: "page", action: "class_booked" }]) expect(await siteActions(input(q), d)).toMatchObject({ ok: false, code: "query_refused" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("carry Google's refusal, of the list and of the report", async () => {
    const no = () => answer({ error: { status: "PERMISSION_DENIED", message: "User does not have sufficient permissions for this property." } }, 403);
    expect(await siteActions(input({ by: "action" }), deps(no()).deps)).toMatchObject({ ok: false, code: "account_refused" });
    expect(await siteActions(input({ by: "action" }), deps(marks("class_booked"), no()).deps)).toMatchObject({ ok: false, code: "account_refused" });
    expect(await siteActions(input({ by: "tag", action: "class_booked" }), deps(answer({ error: { status: "RESOURCE_EXHAUSTED" } }, 429)).deps)).toMatchObject({ ok: false, code: "rate_limited" });
  });

  it("reach a feature through readLive with what they mean, and the site's other numbers still come from their own report", async () => {
    const query = { stream: "site_actions", from: "2026-11-09", to: "2026-11-10", by: "tag" as const, action: "class_booked", limit: 100 };
    const r = await readLive({ ...input({}), query }, deps(report([[["yg-0123abcd", "/classes"], 5]], { metadata: { ...LONDON, subjectToThresholding: true } })).deps);
    if (!r.ok) throw new Error("read failed");
    expect(r.answer).toMatchObject({ rows: [{ tag: "yg-0123abcd", landing: "/classes", ga4Actions: 5 }], inexact: true });
    expect(Object.keys(r.answer.meanings)).toEqual(["ga4Actions"]);

    const { transport, deps: d } = deps(answer({ metricHeaders: [{ name: "sessions" }, { name: "activeUsers" }, { name: "screenPageViews" }, { name: "keyEvents" }], rows: [], metadata: LONDON }));
    await LIVE_HOOKS["googleAnalytics.runReport"]!(input({ stream: "site_traffic", by: "day" }), d);
    expect(sent(transport)).toMatchObject({ metrics: [{ name: "sessions" }, { name: "activeUsers" }, { name: "screenPageViews" }, { name: "keyEvents" }] });
  });
});
