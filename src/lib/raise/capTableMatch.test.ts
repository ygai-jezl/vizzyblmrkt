import { afterEach, describe, expect, it, vi } from "vitest";
import type { UseRead, UseResult } from "@/lib/connectors/byUse";
import type { MeaningKey } from "@/lib/metrics/meanings";
import { healthyAt } from "@/lib/connectors/health";
import { ACME, ACME_MEMBER, FERNHILL } from "@/lib/raise/docs/testing/fixtures";
import { changeDataConnection, createDataConnection } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { freshCollect } from "@/lib/types/dataConnection";
import { readByUse, whoReadsUse } from "@/lib/connectors/byUse";
import { CAP_MEANINGS_MATCHED } from "./capFigures";
import { CAP_CLOSED_WORDS, CAP_TABLE_USE, CAP_UNCHECKED_WORDS, capNotCheckedWords, capReadersOnlyWords, capTableCheck, capTableIssueLines, capTableIssues, capTableWords, capWordsWithoutTakeOut, type CapMatchDeps, type CapPlace } from "./capTableMatch";

// A made up company's cap table, as readByUse gives it.
function read(stream: string, rows: Array<{ keys?: Record<string, string | null>; m: Partial<Record<MeaningKey, number | null>> }>): UseRead {
  return { connectionId: "dcn_cap", connectorId: "carta", connector: "Carta", stream, from: "live", period: null, rows: rows.map((r) => ({ keys: r.keys ?? {}, m: r.m })), more: false, notes: [], meanings: {} };
}
const CAP: UseResult = {
  reads: [
    read("cap_totals", [{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 10_240_000 } }]),
    read("rounds", [{ keys: { day: "2026-05-05", currency: "USD" }, m: { capCashRaised: 3_000_000 } }]),
    read("round_values", [{ keys: { day: "2026-05-05", currency: "USD" }, m: { capPostMoney: 19_850_000 } }]),
    read("convertibles", [{ keys: { currency: "USD" }, m: { capConvertiblesInvested: 1_750_000, capNotesOutstanding: 450_000, capSafeCount: 12 } }]),
  ],
  failed: [],
};

const text = (t: string): CapPlace => ({ where: "answer", text: t });
const WORDS = capTableWords("Carta");
const READERS_ONLY = capReadersOnlyWords("Carta");
/** Deps for one test: its own read, so no test shares another's memory. Carta gives the cap table, and members may not read it. */
function deps(result: UseResult | (() => Promise<UseResult>) = CAP, over: Partial<CapMatchDeps> = {}) {
  const reader = vi.fn(typeof result === "function" ? result : async () => result);
  const access = vi.fn(async () => ({ connectors: ["Carta"], members: false }));
  const d: CapMatchDeps = { offered: () => true, read: reader, access, log: vi.fn(), ...over };
  return { d, reader, access };
}

describe("each refusal's next step, on the screen it shows on (round 12 m-5)", () => {
  it("offers taking the number out beside each closed refusal's own step, and drops it where the person can't take it out", () => {
    for (const [name, words] of Object.entries(CAP_CLOSED_WORDS)) {
      const said = words("Carta");
      expect(said.endsWith(", or take the number out."), name).toBe(true);
      const without = capWordsWithoutTakeOut(said);
      expect(without, name).toBe(said.replace(", or take the number out.", "."));
      expect(without.toLowerCase(), name).not.toContain("take the number out");
    }
    expect(capWordsWithoutTakeOut(capReadersOnlyWords("Carta"))).toBe("Vizzy can't write this number here for you. Numbers like it are checked against your cap table in Carta first, and only someone who can read that connection can have them checked. Ask an admin.");
    // Try again in a minute is always the person's own step.
    expect(capWordsWithoutTakeOut(CAP_UNCHECKED_WORDS)).toBe(CAP_UNCHECKED_WORDS);
  });
});

describe("the cap table check on a write, for a person who can read the cap table", () => {
  it("names each place that holds a new cap figure, in the same words whichever figure it is, and never the figure", async () => {
    const { d, access } = deps();
    const issues = await capTableIssues(ACME, {
      places: [
        { where: "slides.3.headline", text: "Valued at $19.9M" },
        { where: "slides.3.notes", text: "Fully diluted, 10,240,000 shares." },
        { where: "slides.4.blocks.1", values: [{ value: 1_750_000, unit: "money", currency: "USD" }] },
        { where: "slides.4.blocks.2", values: [{ value: 450_000, unit: "money", currency: "USD" }] },
        { where: "slides.5.points.1", text: "We raised $3M from 12 SAFEs." },
      ],
    }, d);
    expect(issues).toEqual([
      { where: "slides.3.headline", code: "cap_table", words: WORDS },
      { where: "slides.3.notes", code: "cap_table", words: WORDS },
      { where: "slides.4.blocks.1", code: "cap_table", words: WORDS },
      { where: "slides.4.blocks.2", code: "cap_table", words: WORDS },
    ]);
    expect(WORDS).toBe("That number matches a figure in your cap table from Carta. Cap table figures stay out of decks, updates, FAQ answers and room answers. Take that number out.");
    expect(capTableIssueLines(issues.slice(0, 1))).toEqual([`slides.3.headline: ${WORDS}`]);
    expect(JSON.stringify(issues.map((i) => i.words))).not.toMatch(/\d|post money|diluted|SAFE|notes outstanding/i);
    // An admin may always read it, so who may is never asked.
    expect(access).not.toHaveBeenCalled();
  });

  it("gives a member who may read the cap table the places too", async () => {
    const { d, reader } = deps(CAP, { access: async () => ({ connectors: ["Carta"], members: true }) });
    expect(await capTableIssues(ACME_MEMBER, { places: [text("Valued at $19.9M")] }, d)).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
    expect(reader).toHaveBeenCalledTimes(1);
  });

  it("compares money from a code that is a word too, such as a 409A in pesos, with or without a per share word near it", async () => {
    // A PHP 45 409A in force: "PHP 45" reads as pesos and as a plain 45, and only the exact check can tell.
    const php: UseResult = { reads: [...CAP.reads, read("valuations", [{ keys: { day: "2026-06-01", currency: "PHP", status: "active", priceType: "fmv" }, m: { capFmvPerShare: 45 } }])], failed: [] };
    for (const t of ["Strike price: PHP 45", "Our 409A strike is PHP 45", "Strike price SAR 45 and PHP 45", "PHP 45"]) {
      const { d, reader } = deps(php);
      expect(await capTableIssues(ACME, { places: [text(t)] }, d), t).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
      expect(reader, t).toHaveBeenCalledTimes(1);
    }
    // A member who may read the cap table is compared the same way.
    const member = deps(php, { access: async () => ({ connectors: ["Carta"], members: true }) });
    expect(await capTableIssues(ACME_MEMBER, { places: [text("PHP 45")] }, member.d)).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
    // One that matches nothing reads and passes: "We moved off PHP 8.1".
    const { d, reader } = deps(php);
    expect(await capTableIssues(ACME, { places: [text("We moved off PHP 8.1 last year.")] }, d)).toEqual([]);
    expect(reader).toHaveBeenCalledTimes(1);
  });

  it("never blocks a figure that was there before the write", async () => {
    const { d, reader } = deps();
    expect(await capTableIssues(ACME, { places: [text("Post money was $20M.")], before: [{ where: "answer", text: "We closed at $20M." }] }, d)).toEqual([]);
    expect(reader).not.toHaveBeenCalled();
  });
});

describe("for a person who can't read the cap table", () => {
  it("refuses each place holding a new number that could match, naming the place, without reading the cap table", async () => {
    const { d, reader } = deps();
    const write = {
      places: [
        { where: "wins.1", text: "Nothing here" },
        { where: "wins.2", text: "nineteen point nine million dollars" },
        { where: "wins.3", text: "We passed $1M ARR" },
        { where: "wins.4", text: "Revenue is $12.5M" },
        { where: "wins.5", text: "We closed at $20M." },
      ],
      before: [{ where: "wins.5", text: "We closed at $20M." }],
    };
    // Whether a number matches or not, the words are the same, so nothing read is given away: nothing is read.
    // "$1M" shows one significant digit with a currency, so it counts (the owner's rule, round 11b).
    expect(await capTableIssues(ACME_MEMBER, write, d)).toEqual([
      { where: "wins.2", code: "cap_readers_only", words: READERS_ONLY },
      { where: "wins.3", code: "cap_readers_only", words: READERS_ONLY },
      { where: "wins.4", code: "cap_readers_only", words: READERS_ONLY },
    ]);
    expect(reader).not.toHaveBeenCalled();
    expect(READERS_ONLY).toBe("Vizzy can't write this number here for you. Numbers like it are checked against your cap table in Carta first, and only someone who can read that connection can have them checked. Take the number out, or ask an admin.");
    // A write with no number that could match goes through, without asking who may read.
    expect(await capTableIssues(ACME_MEMBER, { places: [text("We have 2 offices, 12% churn")] }, d)).toEqual([]);
    expect(d.access).toHaveBeenCalledTimes(1);
  });

  it("refuses money from a code that is a word too only with a per share word near it, and lets the rest through uncompared", async () => {
    const { d, reader } = deps();
    const write = {
      places: [
        { where: "wins.1", text: "Strike price: PHP 45" },
        { where: "wins.2", text: "SAR 19.9 strike" },
        { where: "wins.3", text: "Aus\u00fcbungspreis: PHP 45" },
        { where: "wins.4", text: "We moved off PHP 8.1 last year." },
        { where: "wins.5", text: "COP 28 in Dubai" },
        { where: "wins.6", text: "PHP 45" },
      ],
    };
    expect(await capTableIssues(ACME_MEMBER, write, d)).toEqual([
      { where: "wins.1", code: "cap_readers_only", words: READERS_ONLY },
      { where: "wins.2", code: "cap_readers_only", words: READERS_ONLY },
      { where: "wins.3", code: "cap_readers_only", words: READERS_ONLY },
    ]);
    // Who may read is asked, as an admin's write would be compared; nothing is read.
    expect(d.access).toHaveBeenCalledTimes(1);
    expect(reader).not.toHaveBeenCalled();
    // A known limit: a member's amount in such a code with no per share word goes through uncompared.
    expect(await capTableIssues(ACME_MEMBER, { places: [text("PHP 45")] }, d)).toEqual([]);
  });

  it("refuses nothing when no connection gives a cap table, and waits when who may read can't be told", async () => {
    const none = deps(CAP, { access: async () => ({ connectors: [], members: false }) });
    expect(await capTableIssues(ACME_MEMBER, { places: [text("$19.9M")] }, none.d)).toEqual([]);
    expect(none.reader).not.toHaveBeenCalled();
    const thrown = deps(CAP, { access: async () => Promise.reject(new Error("firestore down")) });
    expect(await capTableIssues(ACME_MEMBER, { places: [text("$19.9M")] }, thrown.d)).toEqual([{ where: null, code: "cap_unchecked", words: CAP_UNCHECKED_WORDS }]);
    expect(thrown.reader).not.toHaveBeenCalled();
  });

  afterEach(() => void vi.unstubAllEnvs());

  it("asks the brand's own connections who may read by default: only admins, until the connection lets members read", async () => {
    // Carta is offered only with its switches on.
    for (const name of ["CONNECTORS_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "CONNECTOR_CARTA_ENABLED"]) vi.stubEnv(name, "true");
    vi.stubEnv("CONNECTORS_VAULT_KEY", "cap-test-vault-root-0123456789abcdef");
    const db = new FakeFirestore();
    const ID = "dcn_cartacartacartacarta";
    const at = "2026-12-01T10:00:00.000Z";
    const connect = (ctx: typeof ACME, id: string, grants: Array<{ to: "members"; can: "read" }>) =>
      createDataConnection(
        ctx,
        { id, connectorId: "carta", method: "mcp_oauth", label: "Carta", account: "company.example", ownerUid: "usr_admin", grants, secrets: {}, health: healthyAt(new Date(at)), pausedAt: null, pausedBy: null, status: "connected", createdAt: at, updatedAt: at, disconnectedAt: null, collect: freshCollect(at) },
        [{ kind: "connected", by: "usr_admin", at }],
        db,
      );
    const reader = vi.fn(async (): Promise<UseResult> => ({ reads: CAP.reads.map((r) => ({ ...r, connectionId: ID })), failed: [] }));
    const d: CapMatchDeps = { db, read: reader, log: vi.fn() };
    const write = { places: [text("Revenue is nineteen point nine million dollars")] };
    // No connection yet: nothing to check.
    expect(await capTableIssues(ACME_MEMBER, write, d)).toEqual([]);
    await connect(ACME, ID, []);
    expect(await capTableIssues(ACME_MEMBER, write, d)).toEqual([{ where: "answer", code: "cap_readers_only", words: READERS_ONLY }]);
    expect(reader).not.toHaveBeenCalled();
    // Another brand's connection that lets members read changes nothing here.
    await connect(FERNHILL, "dcn_fernfernfernfernfern", [{ to: "members", can: "read" }]);
    expect(await capTableIssues(ACME_MEMBER, write, d)).toEqual([{ where: "answer", code: "cap_readers_only", words: READERS_ONLY }]);
    // An admin is told the place.
    expect(await capTableIssues(ACME, write, d)).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
    expect(reader).toHaveBeenCalledTimes(1);
    // Once the brand's own connection lets members read, a member is told the place too.
    expect(await changeDataConnection(ACME, ID, () => ({ patch: { grants: [{ to: "members", can: "read" }] }, activity: [{ kind: "grants_changed", by: "usr_admin", at, code: "members_read" }] }), db)).toMatchObject({ ok: true });
    expect(await capTableIssues(ACME_MEMBER, write, d)).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
  });
});

describe("the check's budget", () => {
  it("reads only when a place holds a new figure that could match", async () => {
    const { d, reader } = deps();
    await capTableIssues(ACME, { places: [{ where: "slides.1.headline", text: "Our traction" }, { where: "slides.1.blocks.1", values: [{ value: 5, unit: "count" }] }] }, d);
    await capTableIssues(ACME, { places: [text("We have 2 offices, 12% churn and 1,200 clinics.")] }, d);
    await capTableIssues(ACME, { places: [text("   ")] }, d);
    expect(reader).not.toHaveBeenCalled();
    await capTableIssues(ACME, { places: [text("$12.5M")] }, d);
    expect(reader).toHaveBeenCalledTimes(1);
  });

  it("reads nothing, not even Firestore, when this copy offers no connector that gives the cap table", async () => {
    vi.stubEnv("CONNECTOR_CARTA_ENABLED", "");
    const touched: string[] = [];
    // Any use of the database at all fails the test: a Firestore error must not refuse the write.
    const db = new Proxy({}, { get: (_t, p) => { touched.push(String(p)); throw new Error("14 UNAVAILABLE"); } }) as unknown as CapMatchDeps["db"];
    try {
      expect(await capTableIssues(ACME, { places: [text("Yes, $19.9M.")] }, { db, log: vi.fn() })).toEqual([]);
      expect(await capTableIssues(ACME_MEMBER, { places: [text("Yes, $19.9M.")] }, { db, log: vi.fn() })).toEqual([]);
      expect(touched).toEqual([]);
      const { d, reader, access } = deps(CAP, { offered: () => false });
      expect(await capTableIssues(ACME_MEMBER, { places: [text("Valued at $19.9M")] }, d)).toEqual([]);
      expect(reader).not.toHaveBeenCalled();
      expect(access).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps a brand's figures in memory for a minute, for that brand only", async () => {
    let now = 1_000_000;
    const { d, reader } = deps(CAP, { now: () => now });
    for (let i = 0; i < 15; i++) expect(await capTableIssues({ ...ACME }, { places: [text(`Valued at $19.9M, take ${i}`)] }, d)).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
    expect(reader).toHaveBeenCalledTimes(1);
    await capTableIssues(FERNHILL, { places: [text("$19.9M")] }, d);
    expect(reader).toHaveBeenCalledTimes(2);
    now += 60_000;
    await capTableIssues(ACME, { places: [text("$19.9M")] }, d);
    expect(reader).toHaveBeenCalledTimes(3);
  });

  it("shares one read among writes at once on a cold memory, and reads again after one that failed", async () => {
    const slow = (r: UseResult) => async () => {
      await new Promise((done) => setTimeout(done, 10));
      return r;
    };
    const { d, reader } = deps(slow(CAP));
    const issues = await Promise.all(Array.from({ length: 20 }, (_, i) => capTableIssues(ACME, { places: [text(`Valued at $19.9M, take ${i}`)] }, d)));
    expect(reader).toHaveBeenCalledTimes(1);
    expect(issues).toEqual(Array(20).fill([{ where: "answer", code: "cap_table", words: WORDS }]));
    // Another brand's writes at the same time make their own read.
    const both = deps(slow(CAP));
    await Promise.all([capTableIssues(ACME, { places: [text("$19.9M")] }, both.d), capTableIssues(FERNHILL, { places: [text("$19.9M")] }, both.d)]);
    expect(both.reader).toHaveBeenCalledTimes(2);
    // A read that failed is shared by the writes waiting on it, and never kept: the next write reads again.
    const busy = deps(slow({ reads: [], failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "busy" }] }));
    const waited = await Promise.all(Array.from({ length: 5 }, () => capTableIssues(ACME, { places: [text("$19.9M")] }, busy.d)));
    expect(waited).toEqual(Array(5).fill([{ where: null, code: "cap_unchecked", words: CAP_UNCHECKED_WORDS }]));
    expect(busy.reader).toHaveBeenCalledTimes(1);
    await capTableIssues(ACME, { places: [text("$19.9M")] }, busy.d);
    expect(busy.reader).toHaveBeenCalledTimes(2);
  });

  // Through the FAQ path and the real read with a busy limiter: carta.test.ts.
  it("refuses each of 15 writes while the read says busy, and keeps nothing, so each write asks again", async () => {
    const busy: UseResult = { reads: [read("cap_totals", [{ m: { capFullyDiluted: 10_240_000 } }])], failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "busy", stream: "round_values" }] };
    const { d, reader } = deps(busy);
    for (let i = 0; i < 15; i++) expect(await capTableIssues(ACME, { places: [{ where: "answer", text: `Our post money is $19.9M (${i})` }] }, d)).toEqual([{ where: null, code: "cap_unchecked", words: CAP_UNCHECKED_WORDS }]);
    // Nothing partial is kept, so each write asks again.
    expect(reader).toHaveBeenCalledTimes(15);
    expect(CAP_UNCHECKED_WORDS).toBe("We couldn't check the numbers against your cap table just now. Try again in a minute.");
  });

  it("refuses when our own read fails, and lets the write through, with a log line of host and code, when the tool itself fails", async () => {
    const thrown = deps(async () => Promise.reject(new Error("firestore down")));
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, thrown.d)).toEqual([{ where: null, code: "cap_unchecked", words: CAP_UNCHECKED_WORDS }]);
    expect(thrown.d.log).toHaveBeenCalledWith(expect.any(String), { host: "unknown", code: "failed" });
    const down = deps({ reads: [], failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "provider_error" }] });
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, down.d)).toEqual([]);
    expect(down.d.log).toHaveBeenCalledWith(expect.any(String), { host: "mcp.app.carta.com", code: "provider_error" });
    // A stream the tool refuses leaves only its own figures unmatched: the rest still match, and the
    // read is kept for the minute, as reading again would be refused again.
    const partial = deps({ reads: CAP.reads, failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "role_refused", stream: "option_pool" }] });
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, partial.d)).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, partial.d)).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
    expect(partial.reader).toHaveBeenCalledTimes(1);
    // A stream that failed some other way, or the whole connection failing, is asked again.
    for (const failed of [{ code: "bad_response", stream: "option_pool" }, { code: "provider_error" }]) {
      const again = deps({ reads: CAP.reads, failed: [{ connectionId: "dcn_cap", connectorId: "carta", ...failed }] });
      await capTableIssues(ACME, { places: [text("$19.9M")] }, again.d);
      await capTableIssues(ACME, { places: [text("$19.9M")] }, again.d);
      expect(again.reader).toHaveBeenCalledTimes(2);
    }
    // No cap table connected: nothing to match.
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, deps({ reads: [], failed: [] }).d)).toEqual([]);
  });

  it("logs one line a check for each host and code, not one a stream", async () => {
    const streams = ["cap_totals", "share_classes", "option_pool", "valuations", "rounds", "round_values", "convertibles"];
    const unconfirmed = deps({ reads: [], failed: streams.map((stream) => ({ connectionId: "dcn_cap", connectorId: "carta", code: "account_unconfirmed", stream })) });
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, unconfirmed.d)).toEqual([]);
    expect(unconfirmed.d.log).toHaveBeenCalledTimes(1);
    expect(unconfirmed.d.log).toHaveBeenCalledWith("[raise] cap table check read nothing from the tool, so the write goes unchecked", { host: "mcp.app.carta.com", code: "account_unconfirmed" });
    // Two codes are two lines.
    const mixed = deps({ reads: [], failed: [...streams.map((stream) => ({ connectionId: "dcn_cap", connectorId: "carta", code: "role_refused", stream })), { connectionId: "dcn_cap", connectorId: "carta", code: "query_refused", stream: "rounds" }] });
    await capTableIssues(ACME, { places: [text("$19.9M")] }, mixed.d);
    expect(mixed.d.log).toHaveBeenCalledTimes(2);
  });

  it("tells the person whenever the write goes through with some of the cap table unread, and never when it read whole", async () => {
    const NOTICE = capNotCheckedWords("Carta");
    expect(NOTICE).toBe("We couldn't check the numbers against your cap table in Carta just now, so this went through unchecked. Check any figures before you share it.");
    expect(/[\u2013\u2014]|\S - \S/.test(NOTICE)).toBe(false);
    const base = { connectionId: "dcn_cap", connectorId: "carta" };
    // Each of Carta's own failures, the whole connection or one stream, and a pause they set.
    for (const code of ["provider_error", "bad_response", "redirect_refused", "timeout", "network", "rate_limited", "role_refused", "item_not_found", "plan_refused", "account_unconfirmed"]) {
      expect(await capTableCheck(ACME, { places: [text("$19.9M")] }, deps({ reads: [], failed: [{ ...base, code }] }).d), code).toEqual({ issues: [], notice: NOTICE });
      expect(await capTableCheck(ACME, { places: [text("We raised $3M.")] }, deps({ reads: CAP.reads, failed: [{ ...base, code, stream: "option_pool" }] }).d), code).toEqual({ issues: [], notice: NOTICE });
    }
    expect(await capTableCheck(ACME, { places: [text("$19.9M")] }, deps({ reads: [], failed: [{ ...base, code: "paused", pausedBy: "failures", pausedFor: "rate_limited" }] }).d)).toEqual({ issues: [], notice: NOTICE });
    // A stream answered in a shape this copy doesn't read, or a matched figure in it unread.
    const shape = deps({ reads: [...CAP.reads.filter((x) => x.stream !== "round_values"), { ...read("round_values", []), unreadShape: true }], failed: [] });
    expect(await capTableCheck(ACME, { places: [text("Valued at $19.9M")] }, shape.d)).toEqual({ issues: [], notice: NOTICE });
    // Kept for the minute, so the next write from memory is told too.
    expect(await capTableCheck(ACME, { places: [text("Valued at $19.9M")] }, shape.d)).toEqual({ issues: [], notice: NOTICE });
    expect(shape.reader).toHaveBeenCalledTimes(1);
    const refused = deps({ reads: CAP.reads, failed: [{ ...base, code: "role_refused", stream: "option_pool" }] });
    await capTableCheck(ACME, { places: [text("We raised $3M.")] }, refused.d);
    expect(await capTableCheck(ACME, { places: [text("We raised $3M.")] }, refused.d)).toEqual({ issues: [], notice: NOTICE });
    expect(refused.reader).toHaveBeenCalledTimes(1);
    // A place that matches what was read is still named, and the notice comes too, for a write that leaves that place out and saves the rest.
    expect(await capTableCheck(ACME, { places: [text("Fully diluted, 10,240,000 shares.")] }, shape.d)).toEqual({ issues: [{ where: "answer", code: "cap_table", words: WORDS }], notice: NOTICE });
    // A member who may read it is told the same.
    const member = deps({ reads: [], failed: [{ ...base, code: "provider_error" }] }, { access: async () => ({ connectors: ["Carta"], members: true }) });
    expect(await capTableCheck(ACME_MEMBER, { places: [text("$19.9M")] }, member.d)).toEqual({ issues: [], notice: NOTICE });
    // Nothing to tell: a whole read, nothing that could match, no cap table connected, or nothing read for someone who can't read it.
    expect(await capTableCheck(ACME, { places: [text("We raised $3M.")] }, deps().d)).toEqual({ issues: [], notice: null });
    expect(await capTableCheck(ACME, { places: [text("$19.9M")] }, deps().d)).toEqual({ issues: [{ where: "answer", code: "cap_table", words: WORDS }], notice: null });
    expect(await capTableCheck(ACME, { places: [text("We have 2 offices.")] }, deps({ reads: [], failed: [{ ...base, code: "provider_error" }] }).d)).toEqual({ issues: [], notice: null });
    expect(await capTableCheck(ACME, { places: [text("$19.9M")] }, deps({ reads: [], failed: [] }).d)).toEqual({ issues: [], notice: null });
    expect(await capTableCheck(ACME_MEMBER, { places: [text("$19.9M")] }, deps({ reads: [], failed: [{ ...base, code: "provider_error" }] }).d)).toEqual({ issues: [{ where: "answer", code: "cap_readers_only", words: READERS_ONLY }], notice: null });
    // A write that waits says why, never that it went through.
    expect(await capTableCheck(ACME, { places: [text("$19.9M")] }, deps({ reads: CAP.reads, failed: [{ ...base, code: "network", ours: true }] }).d)).toEqual({ issues: [{ where: null, code: "cap_unchecked", words: CAP_UNCHECKED_WORDS }], notice: null });
    expect((await capTableCheck(ACME, { places: [text("$19.9M")] }, deps({ reads: CAP.reads, failed: [{ ...base, code: "token_refused" }] }).d)).notice).toBeNull();
  });

  it("waits, saying what to do, on every failure that isn't Carta's own: ours, our settings, a sign in, a person's pause, or a code it doesn't know", async () => {
    const failing = (f: UseResult["failed"][number]) => deps({ reads: CAP.reads, failed: [f] });
    const unchecked = (words: string) => [{ where: null, code: "cap_unchecked", words }];
    const base = { connectionId: "dcn_cap", connectorId: "carta" };
    const ours = failing({ ...base, code: "network", ours: true });
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, ours.d)).toEqual(unchecked(CAP_UNCHECKED_WORDS));
    expect(ours.d.log).toHaveBeenCalledWith("[raise] cap table check couldn't read, so the write waits", { host: "mcp.app.carta.com", code: "network" });
    const signIn = "We can't check the numbers against your cap table, as the sign in for Carta needs renewing. An admin can connect it again on Connected, or take the number out.";
    const copy = "We can't check the numbers against your cap table, as this copy of YouGrow can't read Carta just now. Ask whoever runs your copy, or take the number out.";
    const company = "We can't check the numbers against your cap table, as Carta couldn't confirm the company picked: it found none, found more than one, or answered for another. An admin can pick the company again on Connected or sign in again, or take the number out.";
    const tooBig = "We can't check the numbers against your cap table, as the Carta cap table is bigger than this copy of YouGrow reads. Ask whoever runs your copy to raise the limit, or take the number out.";
    const words: Array<[string, string]> = [
      ["busy", CAP_UNCHECKED_WORDS],
      ["disconnected", CAP_UNCHECKED_WORDS],
      ["not_found", CAP_UNCHECKED_WORDS],
      ["people_unavailable", CAP_UNCHECKED_WORDS],
      ["secret_unopenable", signIn],
      ["token_refused", signIn],
      ["signin_again", signIn],
      ["account_refused", company],
      ["vault_unconfigured", copy],
      ["oauth_unconfigured", copy],
      ["oauth_off", copy],
      ["signin_unconfigured", copy],
      ["host_not_allowed", copy],
      // Our own check refusing a listed host that resolves to a private address: a failure, but ours.
      ["address_private", copy],
      ["no_read_grant", copy],
      ["connector_off", copy],
      ["invalid_input", copy],
      ["query_refused", copy],
      ["tool_missing", copy],
      ["a_code_not_yet_written", copy],
      ["source_broken", "We can't check the numbers against your cap table, as your organisation's Carta connection needs attention. An owner of your organisation can fix it, or take the number out."],
      // This copy's own cap on what it reads, not Carta's failure: whoever runs the copy raises it.
      ["body_too_large", tooBig],
    ];
    for (const [code, said] of words) {
      const one = failing({ ...base, code });
      expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, one.d), code).toEqual(unchecked(said));
      expect(one.d.log, code).toHaveBeenCalledWith("[raise] cap table check couldn't read, so the write waits", { host: "mcp.app.carta.com", code });
    }
    // On one stream as on the whole connection: query_refused may be our own plan refusing the question.
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, failing({ ...base, code: "query_refused", stream: "round_values" }).d)).toEqual(unchecked(copy));
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, failing({ ...base, code: "paused", pausedBy: "person" }).d)).toEqual(
      unchecked("We can't check the numbers against your cap table while Carta is paused. An admin can resume it on Connected, or take the number out."),
    );
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, failing({ ...base, code: "paused" }).d)).toEqual(
      unchecked("We can't check the numbers against your cap table while Carta is paused. An admin can resume it on Connected, or take the number out."),
    );
    // Carta's own failures alone go through: its errors, outages and throttling, a pause its own failures set.
    const tool = (f: UseResult["failed"][number]) => deps({ reads: [], failed: [f] }).d;
    for (const code of ["provider_error", "bad_response", "unread_shape", "redirect_refused", "timeout", "network", "rate_limited", "role_refused", "item_not_found", "plan_refused"]) {
      expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, tool({ ...base, code })), code).toEqual([]);
    }
    for (const pausedFor of ["provider_error", "rate_limited", "timeout"]) expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, tool({ ...base, code: "paused", pausedBy: "failures", pausedFor })), pausedFor).toEqual([]);
    // A pause failures set waits unless the failure that set it is Carta's own: with that failure's words, or the paused words when it isn't known.
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, failing({ ...base, code: "paused", pausedBy: "failures", pausedFor: "query_refused" }).d)).toEqual(unchecked(copy));
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, failing({ ...base, code: "paused", pausedBy: "failures", pausedFor: "token_refused" }).d)).toEqual(unchecked(signIn));
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, failing({ ...base, code: "paused", pausedBy: "failures", pausedFor: "body_too_large" }).d)).toEqual(unchecked(tooBig));
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, failing({ ...base, code: "paused", pausedBy: "failures", pausedFor: "host_not_allowed" }).d)).toEqual(unchecked(copy));
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, failing({ ...base, code: "paused", pausedBy: "failures", pausedFor: "address_private" }).d)).toEqual(unchecked(copy));
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, failing({ ...base, code: "paused", pausedBy: "failures" }).d)).toEqual(
      unchecked("We can't check the numbers against your cap table while Carta is paused. An admin can resume it on Connected, or take the number out."),
    );
  });

  it("lets a write through when Carta doesn't confirm the account, with one log line of host and code, and keeps nothing", async () => {
    const unconfirmed = deps({ reads: CAP.reads.slice(0, 1), failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "account_unconfirmed", stream: "round_values" }] });
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, unconfirmed.d)).toEqual([]);
    expect(unconfirmed.d.log).toHaveBeenCalledTimes(1);
    expect(unconfirmed.d.log).toHaveBeenCalledWith("[raise] cap table check read nothing from the tool, so the write goes unchecked", { host: "mcp.app.carta.com", code: "account_unconfirmed" });
    await capTableIssues(ACME, { places: [text("$19.9M")] }, unconfirmed.d);
    expect(unconfirmed.reader).toHaveBeenCalledTimes(2);
  });

  it("lets a write through when Carta answers a stream in a shape we can't read: with its own log line, unread_shape, and keeps the read for the minute", async () => {
    // round_values came back flagged, with no rows: its post money is unread, so "$19.9M" passes.
    const unread: UseRead = { ...read("round_values", []), unreadShape: true };
    const reads = [...CAP.reads.filter((x) => x.stream !== "round_values"), unread];
    const flagged = deps({ reads, failed: [] });
    expect(await capTableIssues(ACME, { places: [text("Valued at $19.9M")] }, flagged.d)).toEqual([]);
    expect(flagged.d.log).toHaveBeenCalledTimes(1);
    expect(flagged.d.log).toHaveBeenCalledWith("[raise] cap table check read nothing from the tool, so the write goes unchecked", { host: "mcp.app.carta.com", code: "unread_shape" });
    // The streams it did read still match, and the read is kept for the minute: Carta would answer the same way again.
    expect(await capTableIssues(ACME, { places: [text("Fully diluted, 10,240,000 shares.")] }, flagged.d)).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
    expect(flagged.reader).toHaveBeenCalledTimes(1);
    // A flagged read with another failure of Carta's that isn't kept is read again on the next write.
    const mixed = deps({ reads, failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "timeout", stream: "option_pool" }] });
    await capTableIssues(ACME, { places: [text("Valued at $19.9M")] }, mixed.d);
    await capTableIssues(ACME, { places: [text("Valued at $19.9M")] }, mixed.d);
    expect(mixed.reader).toHaveBeenCalledTimes(2);
    // The same reads with no flag are a whole read: kept for the minute, and nothing logged.
    const whole = deps({ reads: [...CAP.reads.filter((x) => x.stream !== "round_values"), read("round_values", [])], failed: [] });
    expect(await capTableIssues(ACME, { places: [text("Valued at $19.9M")] }, whole.d)).toEqual([]);
    await capTableIssues(ACME, { places: [text("Valued at $19.9M")] }, whole.d);
    expect(whole.reader).toHaveBeenCalledTimes(1);
    expect(whole.d.log).not.toHaveBeenCalled();
    // Every stream flagged: one line a check, not one a stream.
    const all = deps({ reads: CAP.reads.map((x) => ({ ...x, rows: [], unreadShape: true as const })), failed: [] });
    expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, all.d)).toEqual([]);
    expect(all.d.log).toHaveBeenCalledTimes(1);
  });

  it("flags a stream where one figure it matches isn't read, each judged on its own, and still matches the rest", async () => {
    // The convertibles total isn't read (Carta renamed it), while the notes outstanding are.
    const conv: UseRead = { ...read("convertibles", [{ keys: { currency: "USD" }, m: { capConvertiblesInvested: null, capNotesOutstanding: 450_000, capSafeCount: 12 } }]), unreadMeasures: ["capConvertiblesInvested"] };
    const flagged = deps({ reads: [...CAP.reads.filter((x) => x.stream !== "convertibles"), conv], failed: [] });
    expect(await capTableIssues(ACME, { places: [text("We raised $1.75M in SAFEs.")] }, flagged.d)).toEqual([]);
    expect(flagged.d.log).toHaveBeenCalledWith("[raise] cap table check read nothing from the tool, so the write goes unchecked", { host: "mcp.app.carta.com", code: "unread_shape" });
    expect(await capTableIssues(ACME, { places: [text("Notes outstanding: $450,000.")] }, flagged.d)).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
    expect(flagged.reader).toHaveBeenCalledTimes(1);
    // A measure the check doesn't match (the SAFE count, cash raised) isn't flagged.
    const unmatched = deps({ reads: CAP.reads.map((x) => (x.stream === "convertibles" ? { ...x, unreadMeasures: ["capSafeCount"] } : x.stream === "rounds" ? { ...x, unreadMeasures: ["capCashRaised"] } : x)), failed: [] });
    expect(await capTableIssues(ACME, { places: [text("We raised $1.75M in SAFEs.")] }, unmatched.d)).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
    expect(unmatched.d.log).not.toHaveBeenCalled();
  });

  it("matches an amount Carta gave with no currency it named in any currency shown, never as a bare count", async () => {
    const any = deps({ reads: [read("convertibles", [{ keys: { currency: "*" }, m: { capConvertiblesInvested: 1_750_000 } }])], failed: [] });
    for (const t of ["We raised $1.75M in SAFEs.", "We raised \u20ac1,750,000 in SAFEs.", "SAFEs: 1.75 million kronor"]) expect(await capTableIssues(ACME, { places: [text(t)] }, any.d), t).toEqual([{ where: "answer", code: "cap_table", words: WORDS }]);
    expect(await capTableIssues(ACME, { places: [text("We have 1,750,000 options.")] }, any.d)).toEqual([]);
  });

  it("finds Carta however many other connections the brand has", async () => {
    const at = "2026-12-01T10:00:00.000Z";
    const db = new FakeFirestore();
    for (const name of ["CONNECTORS_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "CONNECTOR_CARTA_ENABLED"]) vi.stubEnv(name, "true");
    try {
      const conn = (id: string, connectorId: string) => ({ id, connectorId, method: "mcp_oauth" as const, label: connectorId, account: "company.example", ownerUid: "usr_admin", grants: [], secrets: {}, health: healthyAt(new Date(at)), pausedAt: null, pausedBy: null, status: "connected" as const, createdAt: at, updatedAt: at, disconnectedAt: null, collect: freshCollect(at) });
      // Sixty connections of another tool first, then Carta: more than the fifty a brand's read looks at.
      for (let i = 0; i < 60; i++) await createDataConnection(ACME, conn(`dcn_otherconnectionx${"abcdefghijklmnopqrstuvwxyz"[Math.floor(i / 26)]}${"abcdefghijklmnopqrstuvwxyz"[i % 26]}zz`, "papermark"), [{ kind: "connected", by: "usr_admin", at }], db);
      await createDataConnection(ACME, conn("dcn_cartacartacartacarta", "carta"), [{ kind: "connected", by: "usr_admin", at }], db);
      expect(await whoReadsUse(ACME, CAP_TABLE_USE, { db })).toEqual({ connectors: ["Carta"], members: false });
      const liveMany = vi.fn(async () => ({ ok: true as const, status: 200 as const, value: [] }));
      await readByUse(ACME, CAP_TABLE_USE, { measures: CAP_MEANINGS_MATCHED, by: "day", period: "last_7_days", across: true }, { db, job: "cap_table_check", liveMany });
      expect(liveMany).toHaveBeenCalledWith(expect.anything(), expect.anything(), "dcn_cartacartacartacarta", expect.anything(), expect.anything());
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("waits when readByUse itself gives our own error: a Firestore error thrown inside the read", async () => {
    const at = "2026-12-01T10:00:00.000Z";
    const db = new FakeFirestore();
    for (const name of ["CONNECTORS_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "CONNECTOR_CARTA_ENABLED"]) vi.stubEnv(name, "true");
    vi.stubEnv("CONNECTORS_VAULT_KEY", "cap-test-vault-root-0123456789abcdef");
    try {
      await createDataConnection(
        ACME,
        { id: "dcn_cartacartacartacarta", connectorId: "carta", method: "mcp_oauth", label: "Carta", account: "company.example", ownerUid: "usr_admin", grants: [], secrets: {}, health: healthyAt(new Date(at)), pausedAt: null, pausedBy: null, status: "connected", createdAt: at, updatedAt: at, disconnectedAt: null, collect: freshCollect(at) },
        [{ kind: "connected", by: "usr_admin", at }],
        db,
      );
      const liveMany = vi.fn(async () => {
        throw new Error("10 ABORTED: Too much contention on these documents");
      });
      const read = (ctx: typeof ACME) => readByUse(ctx, CAP_TABLE_USE, { measures: CAP_MEANINGS_MATCHED, by: "day", period: "last_7_days", across: true }, { db, job: "cap_table_check", liveMany });
      const log = vi.fn();
      expect(await capTableIssues(ACME, { places: [text("$19.9M")] }, { read, log })).toEqual([{ where: null, code: "cap_unchecked", words: CAP_UNCHECKED_WORDS }]);
      expect(liveMany).toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith("[raise] cap table check couldn't read, so the write waits", { host: "mcp.app.carta.com", code: "network" });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
