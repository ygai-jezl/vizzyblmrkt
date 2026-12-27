import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";

const counted = vi.hoisted(() => ({ actions: [] as Array<[string, number]> }));
vi.mock("@/lib/plans/meter", async (orig) => ({
  ...(await orig<typeof import("@/lib/plans/meter")>()),
  countAction: vi.fn(async (_ctx: unknown, action: string, n: number) => {
    counted.actions.push([action, n]);
  }),
}));

import { firestoreSafe } from "@/lib/crm/paste/testing/firestoreShape";
import { loopWeekOf } from "@/lib/loops/count";
import { isHeldBack } from "@/lib/loops/read";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import { appendPatternVersion } from "@/lib/tenant/patternVersions";
import type { WhatsNewDraft } from "@/lib/types/whatsNew";
import { choicesOf } from "./adminApi";
import { defaultsChosenOver, defaultsOf, draftWhatsNew, type DraftDeps } from "./draft";
import type { ProductRead } from "./read";
import { listDrafts } from "./store";
import { WHATS_NEW_EXAMPLES } from "./testing/examples";

const A: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", email: "admin@example.com", role: "admin", userId: "usr_a" };
const NOW = new Date("2026-12-18T09:00:00Z");
const SETTINGS = { enabled: true, repos: [{ id: 11, fullPath: "acme-example/app" }], branch: null, skipLabels: [], heading: null };

function seed(over: Record<string, unknown> = {}) {
  const db = new FakeFirestore();
  db.seed("product_connections", "pcn_1", {
    tenantId: "ten_A",
    name: "Acme Reports",
    kind: "custom",
    status: "active",
    linkDomains: ["example.com"],
    catalog: { events: [], traits: [], facts: [], entityKinds: [], onboardingSteps: [], glossary: [] },
    whatsNew: SETTINGS,
    ...over,
  });
  return db;
}

const readOk = (pulls = WHATS_NEW_EXAMPLES.map((e) => e.pull)): ProductRead => ({
  ok: true,
  window: { from: "2026-12-11T09:00:00.000Z", to: NOW.toISOString() },
  pulls,
  repos: [{ repo: "acme-example/app", found: pulls.length, cut: null }],
  filesLeft: 0,
  slowDownUntil: null,
});

/** A model that answers each prompt by what it asks: sort, write or check. */
function model(opts: { sort?: boolean; write?: boolean } = {}) {
  const prompts: string[] = [];
  const generate = vi.fn(async (prompt: string) => {
    prompts.push(prompt);
    if (prompt.includes("You sort the pull requests")) {
      if (opts.sort === false) return null;
      const refs = [...prompt.matchAll(/^(P\d+) \(acme-example\/app\)\nTitle: (.*)$/gm)].map((m) => ({ ref: m[1]!, title: m[2]! }));
      return JSON.stringify({
        pulls: refs.map(({ ref, title }) =>
          title.startsWith("feat(reports): CSV export")
            ? { ref, kind: "feature", off: false, why: "A new download.", backing: "CSV export" }
            : title.startsWith("perf: cache")
              ? { ref, kind: "improvement", off: false, why: "Faster.", backing: "cache dashboard totals" }
              : { ref, kind: "unclear", off: false, why: "", backing: "" },
        ),
        groups: [],
      });
    }
    if (prompt.includes("Write the")) {
      if (opts.write === false) return null;
      const refs = [...prompt.matchAll(/^C\d+ \((?:feature|improvement|fix|internal|unclear)\), refs: (.*)$/gm)].map((m) => m[1]!.split(", "));
      return JSON.stringify({ lines: refs.map((r, i) => ({ refs: r, title: i === 0 ? "Download reports as CSV" : "A faster dashboard", text: i === 0 ? "You can now download any report as a CSV file." : "The dashboard opens much faster." })) });
    }
    const ids = [...prompt.matchAll(/^(L\d+)\nTitle:/gm)].map((m) => m[1]!);
    return JSON.stringify({ checks: ids.map((line) => ({ line, verdict: "same", problem: "", fixed: { title: "", text: "" } })) });
  });
  return { generate, prompts };
}

function deps(db: FakeFirestore, over: Partial<DraftDeps> = {}): DraftDeps {
  return {
    db,
    now: () => NOW,
    loadTenant: async () => ({ id: "ten_A" }) as unknown as Tenant,
    canUse: async () => true,
    limited: async () => false,
    readPulls: vi.fn(async () => readOk()),
    ...over,
  };
}

beforeEach(() => {
  vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
  counted.actions = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("drafting What's new: the gates", () => {
  it("refuses with the switch off, before reading anything", async () => {
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    const d = deps(seed());
    expect(await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, d)).toEqual({ ok: false, status: 503, error: "unavailable" });
    expect(d.readPulls).not.toHaveBeenCalled();
  });

  it("refuses a product that's gone, revoked or the sandbox, or whose setting is off", async () => {
    expect(await draftWhatsNew(A, { connectionId: "pcn_9", by: "usr_a" }, deps(seed()))).toMatchObject({ status: 404, error: "not_found" });
    expect(await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(seed({ status: "revoked" })))).toMatchObject({ status: 404 });
    expect(await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(seed({ kind: "sandbox" })))).toMatchObject({ status: 404 });
    expect(await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(seed({ whatsNew: { ...SETTINGS, enabled: false } })))).toMatchObject({ status: 409, error: "off" });
    expect(await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(seed({ whatsNew: undefined })))).toMatchObject({ status: 409, error: "off" });
  });

  it("refuses a brand whose plan doesn't include it, and a burst", async () => {
    expect(await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(seed(), { canUse: async () => false }))).toEqual({ ok: false, status: 403, error: "plan" });
    expect(await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(seed(), { limited: async () => true }))).toEqual({ ok: false, status: 429, error: "busy" });
  });

  it("refuses an eleventh draft for a product in a day", async () => {
    const db = seed();
    for (let i = 0; i < 10; i++) db.seed("whats_new_drafts", `wnd_${i}`, { tenantId: "ten_A", connectionId: "pcn_1", status: "draft", createdAt: new Date(NOW.getTime() - i * 60_000).toISOString(), window: { from: "", to: "" } });
    expect(await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(db))).toEqual({ ok: false, status: 429, error: "too_many_today" });
  });

  it("says why it couldn't read, and when nothing was merged", async () => {
    for (const [why, status] of [["no_app", 409], ["permission", 409], ["slow_down", 429], ["error", 502]] as const) {
      const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(seed(), { readPulls: async () => ({ ok: false, why }) }));
      expect(r).toEqual({ ok: false, status, error: why });
    }
    const empty = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(seed(), { readPulls: async () => readOk([]) }));
    expect(empty).toMatchObject({ ok: false, status: 409, error: "nothing_merged", window: { to: NOW.toISOString() } });
  });
});

describe("drafting What's new: the run", () => {
  it("caps only what the sorter reads: past 150, the pre-sorted keep their verdict and only the rest wait for a person", async () => {
    const base = WHATS_NEW_EXAMPLES[0]!.pull;
    const many = Array.from({ length: 152 }, (_, i) => ({ ...base, number: 500 + i, title: `feat(reports): change ${i}`, url: `https://github.com/acme-example/app/pull/${500 + i}`, mergedAt: new Date(NOW.getTime() - (i + 1) * 60_000).toISOString() }));
    const ci = [0, 1].map((i) => ({ ...base, number: 900 + i, title: `ci: speed up the build ${i}`, labels: [], url: `https://github.com/acme-example/app/pull/${900 + i}`, mergedAt: new Date(NOW.getTime() - (i + 1) * 30_000).toISOString() }));
    const { generate, prompts } = model();
    const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(seed(), { generate, readPulls: async () => readOk([...ci, ...many]) }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const byNumber = new Map(r.draft.pulls.map((p) => [p.number, p]));
    for (const n of [900, 901]) expect(byNumber.get(n)).toMatchObject({ kind: "internal", sortedBy: "code", reason: "chore_title" });
    const waiting = r.draft.pulls.filter((p) => p.reason === "not_analysed");
    expect(waiting.map((p) => p.number)).toEqual([650, 651]);
    expect(r.draft.left.notAnalysed).toBe(2);
    expect(r.draft.pulls).toHaveLength(154);
    // Three sorting calls of 50, none with the pre-sorted ones, and one draft counted.
    const sortPrompts = prompts.filter((t) => t.includes("You sort the pull requests"));
    expect(sortPrompts.map((t) => (t.match(/^P\d+ \(acme-example\/app\)$/gm) ?? []).length)).toEqual([50, 50, 50]);
    for (const t of sortPrompts) expect(t).not.toContain("ci: speed up the build");
    expect(counted.actions).toEqual([["whats_new_draft", 1]]);
  });

  /** 154 for the sorter, which reads 150: numbers 650 to 653 are past it. */
  const pastTheCap = () =>
    Array.from({ length: 154 }, (_, i) => ({
      ...WHATS_NEW_EXAMPLES[0]!.pull,
      number: 500 + i,
      title: i >= 150 ? `feat(reports): CSV export ${i}` : `feat(reports): change ${i}`,
      url: `https://github.com/acme-example/app/pull/${500 + i}`,
      mergedAt: new Date(NOW.getTime() - (i + 1) * 60_000).toISOString(),
    }));

  it("reads and writes one past 150 that a person ticks in or gives a kind, and leaves the rest waiting", async () => {
    const many = pastTheCap();
    const { generate, prompts } = model();
    const input = {
      connectionId: "pcn_1",
      by: "usr_a",
      ticks: { "acme-example/app#650": "in" as const, "acme-example/app#653": "out" as const },
      kinds: { "acme-example/app#651": "improvement" as const },
    };
    const r = await draftWhatsNew(A, input, deps(seed(), { generate, readPulls: async () => readOk(many) }));
    if (!r.ok) throw new Error("expected a draft");
    const byNumber = new Map(r.draft.pulls.map((p) => [p.number, p]));
    expect(byNumber.get(650)).toMatchObject({ written: true, ticked: "in", kind: "feature", sortedBy: "ai", evidence: "CSV export" });
    expect(byNumber.get(651)).toMatchObject({ written: true, ticked: null, kind: "improvement", sortedBy: "person" });
    expect(r.draft.lines.map((l) => l.pulls)).toEqual([["acme-example/app#650"], ["acme-example/app#651"]]);
    // The two nobody asked for wait, the ticked out one with its tick.
    expect(byNumber.get(652)).toMatchObject({ written: false, ticked: null, reason: "not_analysed" });
    expect(byNumber.get(653)).toMatchObject({ written: false, ticked: "out", reason: "not_analysed" });
    expect(r.draft.left.notAnalysed).toBe(2);
    expect(r.draft.pulls).toHaveLength(154);
    // The first 150 keep their places, so nothing that was read drops out for them.
    const sortPrompts = prompts.filter((t) => t.includes("You sort the pull requests"));
    expect(sortPrompts.map((t) => (t.match(/^P\d+ \(acme-example\/app\)$/gm) ?? []).length)).toEqual([50, 50, 50, 2]);
  });

  it("carries a kind the sorter agrees with from one draft to the next, so a line past 150 stays", async () => {
    const run = async (choices: Pick<Parameters<typeof draftWhatsNew>[1], "ticks" | "kinds">) => {
      const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a", ...choices }, deps(seed(), { generate: model().generate, readPulls: async () => readOk(pastTheCap()) }));
      if (!r.ok) throw new Error("expected a draft");
      return r.draft;
    };
    let draft = await run({ kinds: { "acme-example/app#650": "feature" } });
    for (const time of ["Draft", "Draft again", "Draft again"]) {
      expect(draft.pulls.find((p) => p.number === 650), time).toMatchObject({ written: true, ticked: null, kind: "feature", sortedBy: "person" });
      draft = await run(choicesOf(draft));
    }
  });

  it("keeps no default for one past 150: without a person's ask it would not have been read", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const ticks = { "acme-example/app#650": "in", "acme-example/app#500": "in" } as const;
    const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a", ticks }, deps(seed(), { generate: model().generate, readPulls: async () => readOk(pastTheCap()) }));
    if (!r.ok) throw new Error("expected a draft");
    const byNumber = new Map(r.draft.pulls.map((p) => [p.number, p]));
    expect(byNumber.get(500)).toMatchObject({ ticked: "in", byDefault: expect.any(Boolean) });
    for (const n of [650, 651]) expect(byNumber.get(n), String(n)).not.toHaveProperty("byDefault");
  });

  it("keeps the default behind a tick once newer pull requests push it past 150, and none behind no tick", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const [ticked, waiting] = ["acme-example/app#653", "acme-example/app#652"];
    const run = async (byDefault?: boolean) => {
      const chosenOn = { pulls: [ticked, waiting].map((key) => ({ key, ...(byDefault === undefined ? {} : { byDefault }) })) } as never;
      const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a", ticks: { [ticked!]: "out" }, chosenOn }, deps(seed(), { generate: model().generate, readPulls: async () => readOk(pastTheCap()) }));
      if (!r.ok) throw new Error("expected a draft");
      const of = (key: string) => r.draft.pulls.find((p) => p.key === key)!;
      expect(of(ticked!)).toMatchObject({ ticked: "out", reason: "not_analysed" });
      expect(of(waiting!)).not.toHaveProperty("byDefault");
      return of(ticked!);
    };
    expect(await run(true)).toMatchObject({ byDefault: true });
    // It had none when they chose, so there is none to keep.
    expect(await run()).not.toHaveProperty("byDefault");
    vi.stubEnv("PICKS_KEPT_ENABLED", "");
    expect(await run(true)).not.toHaveProperty("byDefault");
  });

  it("leaves out a change whose group has a pull request that ships turned off, and says why on the card", async () => {
    const base = WHATS_NEW_EXAMPLES[0]!.pull;
    const at = (i: number) => new Date(NOW.getTime() - (i + 1) * 60_000).toISOString();
    const pulls = [
      { ...base, number: 701, title: "feat(gifts): gift wrapping at checkout", body: "Ships turned off behind the gifts switch.", url: "https://github.com/acme-example/app/pull/701", mergedAt: at(0) },
      { ...base, number: 702, title: "feat(gifts): gift wrapping icon", body: "A new icon for gift wrapping.", url: "https://github.com/acme-example/app/pull/702", mergedAt: at(1) },
      { ...base, number: 703, title: "feat(reports): CSV export", url: "https://github.com/acme-example/app/pull/703", mergedAt: at(2) },
    ];
    const generate = vi.fn(async (prompt: string) => {
      if (prompt.includes("You sort the pull requests")) {
        return JSON.stringify({
          pulls: [
            { ref: "P1", kind: "feature", off: true, why: "Gift wrapping.", backing: "gift wrapping at checkout" },
            { ref: "P2", kind: "improvement", off: false, why: "A new icon.", backing: "gift wrapping icon" },
            { ref: "P3", kind: "feature", off: false, why: "A new download.", backing: "CSV export" },
          ],
          groups: [{ refs: ["P1", "P2"] }],
        });
      }
      if (prompt.includes("Write the")) {
        const refs = [...prompt.matchAll(/^C\d+ \((?:feature|improvement|fix|internal|unclear)\), refs: (.*)$/gm)].map((m) => m[1]!.split(", "));
        return JSON.stringify({ lines: refs.map((r) => ({ refs: r, title: "Download reports as CSV", text: "You can now download any report as a CSV file." })) });
      }
      const ids = [...prompt.matchAll(/^(L\d+)\nTitle:/gm)].map((m) => m[1]!);
      return JSON.stringify({ checks: ids.map((line) => ({ line, verdict: "same", problem: "", fixed: { title: "", text: "" } })) });
    });
    const db = seed();
    const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(db, { generate, readPulls: async () => readOk(pulls) }));
    if (!r.ok) throw new Error("expected a draft");
    // Kept as Firestore takes it, which refuses an array straight inside an array: the fake doesn't.
    expect(r.draft.groups).toEqual([{ keys: ["acme-example/app#701", "acme-example/app#702"] }]);
    expect(db.dump("whats_new_drafts")).toHaveLength(1);
    expect(firestoreSafe(db.dump("whats_new_drafts"))).toBeNull();
    const byNumber = new Map(r.draft.pulls.map((p) => [p.number, p]));
    expect(byNumber.get(701)).toMatchObject({ off: true, written: false });
    expect(byNumber.get(702)).toMatchObject({ kind: "improvement", off: false, written: false, reason: "group_off" });
    expect(byNumber.get(703)).toMatchObject({ written: true, reason: null });
    expect(r.draft.lines.map((l) => l.pulls)).toEqual([["acme-example/app#703"]]);
    // A person ticks the off one in: the whole group is written, and nothing says group_off.
    const again = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a", ticks: { "acme-example/app#701": "in" } }, deps(seed(), { generate, readPulls: async () => readOk(pulls) }));
    if (!again.ok) throw new Error("expected a draft");
    expect(again.draft.pulls.filter((p) => p.written).map((p) => p.number).sort()).toEqual([701, 702, 703]);
    expect(again.draft.pulls.some((p) => p.reason === "group_off")).toBe(false);
  });

  it("pre-sorts, sorts, writes and checks, then saves the section and counts one draft", async () => {
    const db = seed();
    const { generate, prompts } = model();
    const readPulls = vi.fn(async () => readOk());
    const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(db, { generate, readPulls }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const d = r.draft;
    // The read starts from no approved draft, and wants file names only for what the pre-sort leaves.
    const [readInput] = readPulls.mock.calls[0] as unknown as [{ since: string | null; needsFiles: (p: unknown) => boolean }];
    expect(readInput.since).toBeNull();
    expect(readInput.needsFiles(WHATS_NEW_EXAMPLES[4]!.pull)).toBe(false);
    expect(readInput.needsFiles(WHATS_NEW_EXAMPLES[0]!.pull)).toBe(true);
    // Code sorted the CI and dependency pull requests; the model never saw them.
    const byKey = new Map(d.pulls.map((p) => [p.number, p]));
    expect(byKey.get(WHATS_NEW_EXAMPLES[3]!.pull.number)).toMatchObject({ kind: "internal", sortedBy: "code", reason: "only_tests_ci_docs", written: false });
    expect(byKey.get(WHATS_NEW_EXAMPLES[4]!.pull.number)).toMatchObject({ kind: "internal", sortedBy: "code", reason: "skip_label" });
    expect(prompts[0]).not.toContain("bump next");
    expect(byKey.get(WHATS_NEW_EXAMPLES[0]!.pull.number)).toMatchObject({ kind: "feature", sortedBy: "ai", evidence: "CSV export", written: true, key: "acme-example/app#101" });
    // Lines name pull requests by key, passed the check, and make the section.
    expect(d.lines.map((l) => [l.pulls, l.check])).toEqual([
      [["acme-example/app#101"], "passed"],
      [[`acme-example/app#${WHATS_NEW_EXAMPLES[6]!.pull.number}`], "passed"],
    ]);
    expect(d.ai).toEqual(d.lines);
    expect(d.markdown).toBe("## What's new\n\n- **Download reports as CSV**: You can now download any report as a CSV file.\n- **A faster dashboard**: The dashboard opens much faster.");
    expect(d.made?.promptIds).toEqual(["whats_new.analyse", "whats_new.write", "whats_new.check"]);
    expect(counted.actions).toEqual([["whats_new_draft", 1]]);
    // No description, file name or address is kept.
    const stored = JSON.stringify((await listDrafts(A, "pcn_1", { db }))[0]);
    expect(stored).not.toMatch(/Co-authored-by|sam@example\.com|route\.ts|DownloadButton/);
  });

  it("follows a person's ticks and kinds, by pull request key", async () => {
    const fix = `acme-example/app#${WHATS_NEW_EXAMPLES[7]!.pull.number}`;
    const bump = `acme-example/app#${WHATS_NEW_EXAMPLES[4]!.pull.number}`;
    const { generate } = model();
    const r = await draftWhatsNew(
      A,
      { connectionId: "pcn_1", by: "usr_a", ticks: { [fix]: "in", "acme-example/app#101": "out" }, kinds: { [bump]: "improvement" } },
      deps(seed(), { generate }),
    );
    if (!r.ok) throw new Error("expected a draft");
    const written = r.draft.pulls.filter((p) => p.written).map((p) => p.key);
    expect(written).toEqual(expect.arrayContaining([fix, bump]));
    expect(written).not.toContain("acme-example/app#101");
    expect(r.draft.pulls.find((p) => p.key === bump)).toMatchObject({ kind: "improvement", sortedBy: "person" });
    expect(r.draft.pulls.find((p) => p.key === fix)?.ticked).toBe("in");
  });

  it("keeps the default beside a tick or a kind, only with the switch on, and none where nothing sorted it", async () => {
    const key = (i: number) => `acme-example/app#${WHATS_NEW_EXAMPLES[i]!.pull.number}`;
    const input = { connectionId: "pcn_1", by: "usr_a", ticks: { [key(7)]: "in", [key(0)]: "out" } as const, kinds: { [key(4)]: "improvement" } as const };
    const run = async (opts?: Parameters<typeof model>[0]) => {
      const r = await draftWhatsNew(A, input, deps(seed(), { generate: model(opts).generate }));
      if (!r.ok) throw new Error("expected a draft");
      return new Map(r.draft.pulls.map((p) => [p.key, p]));
    };
    expect([...(await run()).values()].some((p) => "byDefault" in p)).toBe(false);
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const pulls = await run();
    // A fix ticked in was out by default; the feature ticked out was in; the version bump a person called an improvement was out.
    expect(pulls.get(key(7))).toMatchObject({ ticked: "in", written: true, byDefault: false });
    expect(pulls.get(key(0))).toMatchObject({ ticked: "out", written: false, byDefault: true });
    expect(pulls.get(key(4))).toMatchObject({ kind: "improvement", sortedBy: "person", written: true, byDefault: false });
    // The sorter didn't answer: there was no default to choose over, but code's own sorting still has one.
    const unsorted = await run({ sort: false });
    expect(unsorted.get(key(0))).not.toHaveProperty("byDefault");
    expect(unsorted.get(key(4))).toMatchObject({ byDefault: false });
  });

  it("keeps the default a person chose over when a second draft sorts it the other way, and none stays none", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const key = `acme-example/app#${WHATS_NEW_EXAMPLES[0]!.pull.number}`;
    const run = async (input: Partial<Parameters<typeof draftWhatsNew>[1]>, opts?: Parameters<typeof model>[0]) => {
      const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a", ...input }, deps(seed(), { generate: model(opts).generate }));
      if (!r.ok) throw new Error("expected a draft");
      return r.draft;
    };
    const first = await run({});
    expect(first.pulls.find((p) => p.key === key)).toMatchObject({ ticked: null, byDefault: true });
    // They take it out, and the sorter doesn't answer the second time: it was still in when they did.
    const choices = { ticks: { [key]: "out" } as const };
    const second = await run({ ...choices, chosenOn: first }, { sort: false });
    expect(second.pulls.find((p) => p.key === key)).toMatchObject({ ticked: "out", byDefault: true });
    // Chosen on a draft that had no default: a later sort's answer isn't what they chose over.
    const unsorted = await run({}, { sort: false });
    const after = await run({ ...choices, chosenOn: unsorted });
    expect(after.pulls.find((p) => p.key === key)).not.toHaveProperty("byDefault");
  });

  it("reads each pull request nobody chose on, or one new since, by the newest sort", () => {
    const cands = [1, 2, 3, 4].map((n) => ({ ref: `P${n}`, repo: "acme-example/app", number: 700 + n }) as never);
    const sorted = new Map([["P1", false], ["P2", false], ["P3", false], ["P4", true]]);
    const was = (n: number, byDefault?: boolean) => ({ key: `acme-example/app#${700 + n}`, ...(byDefault === undefined ? {} : { byDefault }) }) as never;
    const chosenOn = { pulls: [was(1, true), was(2, true), was(3)] };
    const ticks = { "acme-example/app#701": "out", "acme-example/app#704": "out" } as const;
    const kinds = { "acme-example/app#703": "feature" } as const;
    expect([...defaultsChosenOver(sorted, cands, { ticks, kinds, chosenOn })]).toEqual([["P1", true], ["P2", false], ["P4", true]]);
    expect([...defaultsChosenOver(sorted, cands, { ticks, kinds })]).toEqual([...sorted]);
  });

  it("reads a change held back by its group as out by default, whatever was ticked", () => {
    const cands = ["P1", "P2", "P3"].map((ref, i) => ({ ref, repo: "acme-example/app", number: 700 + i }) as never);
    const verdict = (ref: string, off = false) => ({ ref, kind: "feature" as const, off, why: "", evidence: "" });
    const analysis = { verdicts: { P1: verdict("P1", true), P2: verdict("P2"), P3: verdict("P3") }, groups: [["P1", "P2"]], sorted: true };
    expect([...defaultsOf(cands, analysis, new Map())]).toEqual([["P1", false], ["P2", false], ["P3", true]]);
  });

  it("saves a draft that says the model couldn't sort, and counts nothing", async () => {
    const { generate } = model({ sort: false });
    const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(seed(), { generate }));
    if (!r.ok) throw new Error("expected a draft");
    expect(r.draft.left.notSorted).toBe(true);
    expect(r.draft.lines).toEqual([]);
    expect(r.draft.markdown).toBe("");
    expect(r.draft.made).toBeNull();
    expect(counted.actions).toEqual([]);
  });

  it("says the lines couldn't be written when the writer fails", async () => {
    const { generate } = model({ write: false });
    const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(seed(), { generate }));
    if (!r.ok) throw new Error("expected a draft");
    expect(r.draft.left).toMatchObject({ notSorted: false, notWritten: true });
    expect(r.draft.made?.promptIds).toEqual(["whats_new.analyse"]);
    expect(counted.actions).toEqual([["whats_new_draft", 1]]);
  });

  it("starts the next read where the last approved draft ended", async () => {
    const db = seed();
    db.seed("whats_new_drafts", "wnd_old", { tenantId: "ten_A", connectionId: "pcn_1", status: "approved", createdAt: "2026-12-10T09:00:00.000Z", window: { from: "2026-12-03T09:00:00.000Z", to: "2026-12-10T09:00:00.000Z" } });
    const readPulls = vi.fn(async () => readOk());
    await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(db, { generate: model().generate, readPulls }));
    expect((readPulls.mock.calls[0] as unknown as [{ since: string }])[0].since).toBe("2026-12-10T09:00:00.000Z");
  });
});

describe("drafting What's new: the team's learnings (Work task 55)", () => {
  const RULE = "Open each line with what the reader can now do.";
  const SCOPE = "whats_new.line";
  const on = () => {
    for (const sw of ["LOOPS_ENABLED", "WHATS_NEW_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
  };
  /** Where a period starts, its drafts held back or not: the holdback goes by the product and the last approved section's end. */
  const periodFor = (held: boolean): string => {
    for (let hour = 0; ; hour++) {
      const end = new Date(Date.UTC(2026, 10, 1, hour)).toISOString();
      if (isHeldBack(SCOPE, `pcn_1:${end}`) === held) return end;
    }
  };
  /** An approved draft that ended at `end`, so the next period starts there. */
  const approvedUntil = (db: FakeFirestore, end: string) =>
    db.seed("whats_new_drafts", "wnd_done", { tenantId: "ten_A", connectionId: "pcn_1", status: "approved", createdAt: end, approvedAt: end, window: { from: "2026-10-01T00:00:00.000Z", to: end } });
  /** The window read, which starts at "7 days ago" (or 31 days back at most) and so moves with every press. */
  const readFrom = (from: string) => vi.fn(async () => ({ ...readOk(), window: { from, to: NOW.toISOString() } }));
  const writerPrompt = (prompts: string[]) => prompts.find((p) => p.includes("Write the"))!;

  async function learned(db: FakeFirestore) {
    await appendPatternVersion(
      A,
      { channel: SCOPE, version: 1, directive: null, perform: [], avoid: [], judgeRationale: "", evidence: [], createdBy: "auto", createdAt: NOW.toISOString(), loop: "whats_new", setBy: "learned", items: [{ id: "r1", type: "rule", text: RULE, trust: "own_content", from: "edits" }] },
      db,
    );
    await runLoopsTransaction(A, async (txn) => writeBrandPointersTx(txn, A, { scopes: { [SCOPE]: { v: 1, setBy: "learned", adoptedAt: NOW.toISOString() } } }, db), db);
  }

  it("hands the writer the team's learnings above its own rules, and keeps the stamp of what it followed", async () => {
    on();
    const db = seed();
    await learned(db);
    approvedUntil(db, periodFor(false));
    const { generate, prompts } = model();
    const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(db, { generate }));
    if (!r.ok) throw new Error("expected a draft");
    const prompt = writerPrompt(prompts);
    expect(prompt).toContain(`<team_style>\n- ${RULE}\n</team_style>\n\nRules:`);
    expect(prompt.indexOf("</changes>")).toBeLessThan(prompt.indexOf("<team_style>"));
    expect(r.draft.stamp).toMatchObject({ kind: "whats_new", scope: SCOPE, v: 1, arm: "learned", items: ["r1"] });
    expect(r.draft.stamp).toHaveProperty("prompt", expect.stringMatching(/^whats_new\.write@2#/));
  });

  it("holds a product's drafts for a period back, the same on every Draft again, and says so on the stamp", async () => {
    on();
    const db = seed();
    await learned(db);
    approvedUntil(db, periodFor(true));
    for (const from of ["2026-12-11T09:00:00.000Z", "2026-12-11T09:01:00.000Z", "2026-12-12T15:30:00.000Z"]) {
      const { generate, prompts } = model();
      const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(db, { generate, readPulls: readFrom(from) }));
      if (!r.ok) throw new Error("expected a draft");
      expect(writerPrompt(prompts)).not.toContain("<team_style>");
      expect(r.draft.stamp).toMatchObject({ scope: SCOPE, v: 1, arm: "holdback", items: [] });
    }
  });

  it("keeps a product's first period on one side too, though its window moves with every press", async () => {
    on();
    const db = seed();
    await learned(db);
    const side = isHeldBack(SCOPE, "pcn_1:first") ? "holdback" : "learned";
    // Windows that would fall on both sides if the window's start keyed the holdback.
    for (const from of [periodFor(true), periodFor(false), "2026-12-11T09:01:00.000Z"]) {
      const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(db, { generate: model().generate, readPulls: readFrom(from) }));
      if (!r.ok) throw new Error("expected a draft");
      expect(r.draft.stamp).toMatchObject({ scope: SCOPE, arm: side });
    }
  });

  it("writes as before with the switch off: the prompt reads exactly as without learning, stamped in What's new's own scope", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const db = seed();
    await learned(db);
    approvedUntil(db, periodFor(false));
    const { generate, prompts } = model();
    const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(db, { generate }));
    if (!r.ok) throw new Error("expected a draft");
    const prompt = writerPrompt(prompts);
    expect(prompt).not.toContain("team_style");
    expect(prompt).toContain("</changes>\n\nRules:");
    expect(r.draft.stamp).toMatchObject({ kind: "whats_new", scope: "whats_new", v: 0, arm: "none" });
  });

  it("keeps no learned stamp on a draft whose writer wrote nothing", async () => {
    on();
    const db = seed();
    await learned(db);
    approvedUntil(db, periodFor(false));
    const { generate } = model({ write: false });
    const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a" }, deps(db, { generate }));
    if (!r.ok) throw new Error("expected a draft");
    expect(r.draft.ai).toEqual([]);
    expect(r.draft.stamp).toMatchObject({ scope: "whats_new", v: 0, arm: "none" });
  });
});

describe("drafting What's new: what was learned from ticks (Work task 54)", () => {
  const RULE = "Tell users about fixes to sign in, and leave out export changes.";
  const SCOPE = "whats_new.pulls";
  const key = (i: number) => `acme-example/app#${WHATS_NEW_EXAMPLES[i]!.pull.number}`;
  const [EXPORT, FASTER, RESET, SUMMARIES] = [key(0), key(6), key(7), key(11)];
  const on = () => {
    for (const sw of ["LOOPS_ENABLED", "PICKS_KEPT_ENABLED", "WHATS_NEW_PICKS_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
  };

  /** A sorter that knows each kind, and answers what to write about only when it is asked, as the learning says. */
  function sorter() {
    const base = model();
    const answers: Record<string, unknown> = {
      "feat(reports): CSV export": { kind: "feature", off: false, why: "A new download.", backing: "CSV export", write: false },
      "perf: cache": { kind: "improvement", off: false, why: "Faster.", backing: "cache dashboard totals", write: true },
      "fix: password reset": { kind: "fix", off: false, why: "Reset links last longer.", backing: "password reset links", write: true },
      "feat: AI summaries": { kind: "feature", off: true, why: "Summaries.", backing: "AI summaries", write: true },
    };
    const generate = vi.fn(async (prompt: string) => {
      const other = await base.generate(prompt);
      if (!prompt.includes("You sort the pull requests")) return other;
      const refs = [...prompt.matchAll(/^(P\d+) \(acme-example\/app\)\nTitle: (.*)$/gm)].map((m) => ({ ref: m[1]!, title: m[2]! }));
      const asked = prompt.includes('"write": true when');
      return JSON.stringify({
        pulls: refs.map(({ ref, title }) => {
          const { write, ...rest } = (answers[Object.keys(answers).find((t) => title.startsWith(t)) ?? ""] ?? { kind: "unclear", off: false, why: "", backing: "", write: false }) as Record<string, unknown>;
          return { ref, ...rest, ...(asked ? { write } : {}) };
        }),
        groups: [],
      });
    });
    return { generate, prompts: base.prompts };
  }
  const sortPrompt = (prompts: string[]) => prompts.find((p) => p.includes("You sort the pull requests"))!;

  /** Learned in use, and an approved draft whose end puts this period on the side asked for. */
  async function world(held: boolean) {
    on();
    const db = seed();
    await appendPatternVersion(
      A,
      { channel: SCOPE, version: 1, directive: null, perform: [], avoid: [], judgeRationale: "", evidence: [], createdBy: "auto", createdAt: NOW.toISOString(), loop: "whats_new_pulls", setBy: "learned", items: [{ id: "r1", type: "rule", text: RULE, trust: "own_content", from: "edits" }] },
      db,
    );
    await runLoopsTransaction(A, async (txn) => writeBrandPointersTx(txn, A, { scopes: { [SCOPE]: { v: 1, setBy: "learned", adoptedAt: NOW.toISOString() } } }, db), db);
    let end = "";
    for (let hour = 0; !end; hour++) {
      const at = new Date(Date.UTC(2026, 10, 1, hour)).toISOString();
      if (isHeldBack(SCOPE, `pcn_1:${at}`) === held) end = at;
    }
    db.seed("whats_new_drafts", "wnd_done", { tenantId: "ten_A", connectionId: "pcn_1", status: "approved", createdAt: end, approvedAt: end, window: { from: "2026-10-01T00:00:00.000Z", to: end } });
    return db;
  }
  async function draft(db: FakeFirestore, input: Partial<Parameters<typeof draftWhatsNew>[1]> = {}, over: Partial<DraftDeps> = {}) {
    const m = sorter();
    const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a", ...input }, deps(db, { generate: m.generate, ...over }));
    if (!r.ok) throw new Error(`expected a draft, got ${r.error}`);
    return { draft: r.draft, prompt: sortPrompt(m.prompts), of: (k: string) => r.draft.pulls.find((p) => p.key === k)! };
  }
  const cell = (db: FakeFirestore, v: number, arm: string) =>
    (sumWeek(db, "ten_A", loopWeekOf(NOW)) as { c?: Record<string, Record<string, Record<string, Record<string, unknown>>>> }).c?.[SCOPE]?.whats_new_pulls?.[`v${v}`]?.[arm];

  it("puts pull requests in and out as the team does, says so on the card, and keeps that as the default beside a tick", async () => {
    const { draft: d, prompt, of } = await draft(await world(false));
    expect(prompt).toContain(`<team_style>\n- ${RULE}\n</team_style>`);
    expect(of(EXPORT)).toMatchObject({ kind: "feature", sortedBy: "ai", written: false, ticked: null, byDefault: false, reason: "learned_out", why: "A new download." });
    expect(of(RESET)).toMatchObject({ kind: "fix", sortedBy: "ai", written: true, ticked: null, byDefault: true, reason: "learned_in" });
    // Where what was learned says the same as its kind, nothing is said.
    expect(of(FASTER)).toMatchObject({ written: true, reason: null });
    expect(d.lines.flatMap((l) => l.pulls).sort()).toEqual([FASTER, RESET].sort());
    expect(d.pullsStamp).toMatchObject({ kind: "whats_new_pulls", scope: SCOPE, v: 1, arm: "learned", items: ["r1"], prompt: expect.stringMatching(/^whats_new\.analyse@2#/) });
    // The lines' own stamp isn't touched by it.
    expect(d.stamp).toMatchObject({ kind: "whats_new", v: 0, arm: "none" });
  });

  it("never lets what was learned write about one that ships turned off", async () => {
    const { of } = await draft(await world(false));
    expect(of(SUMMARIES)).toMatchObject({ off: true, written: false, byDefault: false, reason: null });
  });

  it("goes by a person's tick, and by the rule for a kind they set, over what was learned", async () => {
    const { of, draft: d } = await draft(await world(false), { ticks: { [EXPORT]: "in", [RESET]: "out" } });
    expect(of(EXPORT)).toMatchObject({ written: true, ticked: "in", byDefault: false, reason: null });
    expect(of(RESET)).toMatchObject({ written: false, ticked: "out", byDefault: true, reason: null });
    expect(d.lines.flatMap((l) => l.pulls)).toContain(EXPORT);
    const kinds = await draft(await world(false), { kinds: { [EXPORT]: "improvement", [RESET]: "fix" } });
    expect(kinds.of(EXPORT)).toMatchObject({ kind: "improvement", sortedBy: "person", written: true, reason: null });
    expect(kinds.of(RESET)).toMatchObject({ kind: "fix", sortedBy: "person", written: false, reason: null });
  });

  it("holds a period back whole, however often it is drafted again: sorted as with nothing learned", async () => {
    const db = await world(true);
    for (let i = 0; i < 2; i++) {
      const { draft: d, prompt, of } = await draft(db);
      expect(prompt).not.toMatch(/team_style|"write"/);
      expect(of(EXPORT)).toMatchObject({ written: true, byDefault: true, reason: null });
      expect(of(RESET)).toMatchObject({ written: false, byDefault: false, reason: null });
      expect(d.pullsStamp).toMatchObject({ scope: SCOPE, v: 1, arm: "holdback", items: [] });
    }
    expect(cell(db, 1, "holdback")).toEqual({ made: 1 });
  });

  it("sorts as before with its switch off, and counts what the team does from before anything is learned", async () => {
    const db = await world(false);
    vi.stubEnv("WHATS_NEW_PICKS_LEARNING_ENABLED", "false");
    const { draft: d, prompt, of } = await draft(db);
    expect(prompt).not.toMatch(/team_style|"write"/);
    expect(of(EXPORT)).toMatchObject({ written: true, reason: null });
    expect(d.pullsStamp).toMatchObject({ kind: "whats_new_pulls", scope: SCOPE, v: 0, arm: "none" });
    expect(cell(db, 0, "none")).toEqual({ made: 1 });
    // With no defaults kept, or the loops off, there is no stamp and nothing is counted.
    for (const sw of ["PICKS_KEPT_ENABLED", "LOOPS_ENABLED"]) {
      vi.stubEnv(sw, "false");
      expect((await draft(db)).draft, sw).not.toHaveProperty("pullsStamp");
      vi.stubEnv(sw, "true");
    }
    expect(cell(db, 0, "none")).toEqual({ made: 1 });
  });

  it("counts a period once, however often it is drafted again, and the next period afresh", async () => {
    const db = await world(false);
    const first = (await draft(db)).draft;
    await draft(db, { ...choicesOf(first), chosenOn: first });
    await draft(db, { by: "vizzy" });
    expect(cell(db, 1, "learned")).toEqual({ made: 1 });
    // The period ends at the section approved: the next draft is another choice.
    const [latest] = await listDrafts(A, "pcn_1", { db });
    db.seed("whats_new_drafts", "wnd_next", { ...(latest as WhatsNewDraft), id: "wnd_next", status: "approved", createdAt: new Date(NOW.getTime() + 1000).toISOString(), approvedAt: new Date(NOW.getTime() + 2000).toISOString() });
    const later = await draft(db, {}, { now: () => new Date(NOW.getTime() + 60_000) });
    expect(later.draft.pullsStamp).toMatchObject({ scope: SCOPE, v: 1 });
    const cells = [cell(db, 1, "learned"), cell(db, 1, "holdback")] as Array<{ made: number } | undefined>;
    expect(cells.reduce((n, c) => n + (c?.made ?? 0), 0)).toBe(2);
  });

  it("keeps no stamp on a draft the sorter couldn't sort", async () => {
    const db = await world(false);
    const { draft: d } = await draft(db, {}, { generate: model({ sort: false }).generate });
    expect(d.left.notSorted).toBe(true);
    expect(d).not.toHaveProperty("pullsStamp");
    expect(cell(db, 1, "learned")).toBeUndefined();
  });
});
