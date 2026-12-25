import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";

vi.mock("@/lib/plans/meter", async (orig) => ({ ...(await orig<typeof import("@/lib/plans/meter")>()), countAction: vi.fn(async () => undefined) }));

import { WHATS_NEW_PICKS_LOOP } from "@/lib/loops/editLoops/whatsNewPicks";
import { loopWeekOf } from "@/lib/loops/count";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import { appendPatternVersion } from "@/lib/tenant/patternVersions";
import type { WhatsNewDraft, WhatsNewKind } from "@/lib/types/whatsNew";
import { choicesOf } from "./adminApi";
import { draftWhatsNew, type DraftInput } from "./draft";
import { changedTicks, pickRows } from "./picks";
import type { ReadPull } from "./read";
import { approveDraft } from "./store";

/**
 * Draft again after a person ticked (Work task 54): their choice was over the draft in front of
 * them, and sorting again may say something else about the same pull request. A choice teaches, and
 * counts, only where the two go together. The product and its pull requests are made up.
 */

const A: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", email: "admin@example.com", role: "admin", userId: "usr_a" };
const REPO = "acme-example/app";
const SCOPE = "whats_new.pulls";
const at = (hour: number) => new Date(Date.parse("2026-12-15T09:00:00Z") + hour * 3_600_000);

/** What the sorter answers for a pull request, by its title; one it isn't told about is unclear. */
type Sorts = Record<string, { kind: WhatsNewKind; off?: boolean; write?: boolean }>;
const [RESET, CSV, INVITE, EMAILS, CHORE] = ["reset links now last a day", "export reports as csv", "invite teammates", "invite emails", "chore: tidy the export button"];
const NUMBERS = [RESET, CSV, INVITE, EMAILS, CHORE];
const key = (title: string) => `${REPO}#${NUMBERS.indexOf(title) + 1}`;
const pulls = (titles: readonly string[]): ReadPull[] =>
  titles.map((title) => ({ number: NUMBERS.indexOf(title) + 1, title, body: "", labels: [], base: "main", mergedAt: "2026-12-14T10:00:00Z", repo: REPO, url: `https://example.test/${title}`, files: null }) as unknown as ReadPull);
const SORTED: Sorts = { [RESET]: { kind: "fix" }, [CSV]: { kind: "feature" }, [INVITE]: { kind: "feature" }, [EMAILS]: { kind: "feature" } };

let db: FakeFirestore;

function answers(sorts: Sorts | null, groups: readonly string[][]) {
  return async (prompt: string) => {
    if (prompt.includes("You sort the pull requests")) {
      if (!sorts) return null;
      const refs = [...prompt.matchAll(/^(P\d+) \(acme-example\/app\)\nTitle: (.*)$/gm)].map((m) => ({ ref: m[1]!, title: m[2]! }));
      return JSON.stringify({
        pulls: refs.map(({ ref, title }) => ({ ref, off: false, why: "It changed.", backing: title, ...(sorts[title] ?? { kind: "unclear" }) })),
        groups: groups.map((g) => ({ refs: refs.filter((r) => g.includes(r.title)).map((r) => r.ref) })),
      });
    }
    if (prompt.includes("Write the")) {
      const refs = [...prompt.matchAll(/^C\d+ \((?:feature|improvement|fix|internal|unclear)\), refs: (.*)$/gm)].map((m) => m[1]!.split(", "));
      return JSON.stringify({ lines: refs.map((r, i) => ({ refs: r, title: `Line ${i + 1}`, text: `Something you can now do, number ${i + 1}.` })) });
    }
    return JSON.stringify({ checks: [...prompt.matchAll(/^(L\d+)\nTitle:/gm)].map((m) => ({ line: m[1]!, verdict: "same", problem: "", fixed: { title: "", text: "" } })) });
  };
}

/** One press of Draft at an hour. */
async function draft(hour: number, titles: readonly string[], sorts: Sorts | null = SORTED, more: { input?: Partial<DraftInput>; groups?: string[][] } = {}): Promise<WhatsNewDraft> {
  const r = await draftWhatsNew(A, { connectionId: "pcn_1", by: "usr_a", ...more.input }, {
    db,
    now: () => at(hour),
    loadTenant: async () => ({ id: "ten_A" }) as unknown as Tenant,
    canUse: async () => true,
    limited: async () => false,
    generate: answers(sorts, more.groups ?? []) as never,
    readPulls: async () => ({ ok: true, window: { from: "2026-12-08T09:00:00.000Z", to: at(hour).toISOString() }, pulls: pulls(titles), repos: [{ repo: REPO, found: titles.length, cut: null }], filesLeft: 0, slowDownUntil: null }),
  });
  if (!r.ok) throw new Error(`expected a draft, got ${r.error}`);
  return r.draft;
}
/** Draft again from one, as the card does: its own choices, and these. */
const from = (d: WhatsNewDraft, ticks: Record<string, "in" | "out"> = {}, kinds: Record<string, WhatsNewKind> = {}): Partial<DraftInput> => {
  const had = choicesOf(d);
  const byKey = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).map(([t, v]) => [key(t), v]));
  return { ticks: { ...had.ticks, ...byKey(ticks) }, kinds: { ...had.kinds, ...byKey(kinds) }, chosenOn: d };
};
const approve = (d: WhatsNewDraft, hour: number) => approveDraft(A, "pcn_1", d.id, "usr_a", { db, now: () => at(hour) });
/** What the learner would be shown, one text a draft. */
async function taught(): Promise<string[]> {
  const pairs = await WHATS_NEW_PICKS_LOOP.readPairs(A, SCOPE, db);
  return (await WHATS_NEW_PICKS_LOOP.prepare(A, pairs, db)).shown.map((s) => `${s.draft}\n---\n${s.sent}`);
}
/** How many of a draft's ticks teach something. */
const taughtTicks = (d: WhatsNewDraft): number => pickRows(d).filter((r) => r.changed).length;
/** The week's counts, by version. */
const counted = async () => (sumWeek(db, "ten_A", loopWeekOf(at(0))) as { c?: Record<string, Record<string, Record<string, unknown>>> }).c?.[SCOPE]?.whats_new_pulls ?? {};

async function learned(version: number, text: string) {
  await appendPatternVersion(
    A,
    { channel: SCOPE, version, directive: null, perform: [], avoid: [], judgeRationale: "", evidence: [], createdBy: "auto", createdAt: at(0).toISOString(), loop: "whats_new_pulls", setBy: "learned", items: [{ id: `r${version}`, type: "rule", text, trust: "own_content", from: "edits" }] },
    db,
  );
  await runLoopsTransaction(A, async (txn) => writeBrandPointersTx(txn, A, { scopes: { [SCOPE]: { v: version, setBy: "learned", adoptedAt: at(0).toISOString() } } }, db), db);
}

beforeEach(() => {
  db = new FakeFirestore();
  db.seed("product_connections", "pcn_1", {
    tenantId: "ten_A",
    name: "Acme Reports",
    kind: "custom",
    status: "active",
    linkDomains: ["example.com"],
    catalog: { events: [], traits: [], facts: [], entityKinds: [], onboardingSteps: [], glossary: [] },
    whatsNew: { enabled: true, repos: [{ id: 11, fullPath: REPO }], branch: null, skipLabels: [], heading: null },
  });
  for (const sw of ["NEWSLETTER_WHATS_NEW_ENABLED", "LOOPS_ENABLED", "PICKS_KEPT_ENABLED", "WHATS_NEW_PICKS_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a tick is read against the draft it was made on", () => {
  it("teaches and counts once where sorting again says the same, however many times it is drafted", async () => {
    const first = await draft(0, [RESET, CSV]);
    const second = await draft(1, [RESET, CSV], SORTED, { input: from(first, { [RESET]: "in" }) });
    const third = await draft(2, [RESET, CSV], SORTED, { input: from(second) });
    await approve(third, 3);
    expect(changedTicks(third)).toBe(1);
    expect(await taught()).toEqual([`Write about:\n(2) feature: export reports as csv. It changed.\nLeave out:\n(1) fix: reset links now last a day. It changed.\n---\nWrite about:\n(1) fix: reset links now last a day\n(2) feature: export reports as csv\nLeave out:\n(nothing)`]);
    expect(await counted()).toEqual({ v0: { none: { made: 1, edited: 1 } } });
  });

  it("teaches nothing where sorting again says it is something else, or gives no answer", async () => {
    const first = await draft(0, [RESET, CSV]);
    for (const [i, sorts] of [{ ...SORTED, [RESET]: { kind: "improvement" } } as Sorts, null].entries()) {
      const second = await draft(i + 1, [RESET, CSV], sorts, { input: from(first, { [RESET]: "in" }) });
      expect(second.pulls.find((p) => p.key === key(RESET)), String(i)).toMatchObject({ ticked: "in", written: true });
      expect(taughtTicks(second), String(i)).toBe(0);
      expect(changedTicks(second), String(i)).toBe(0);
      // Nor does the draft after that one, once the sorter says what it did at first. The tick goes against that answer all the same.
      const third = await draft(i + 1.5, [RESET, CSV], SORTED, { input: from(second) });
      expect(taughtTicks(third), String(i)).toBe(0);
      expect(changedTicks(third), String(i)).toBe(1);
    }
  });

  it("counts a tick against this sort's own answer as a change, though it can't say what it was chosen over", async () => {
    await learned(1, "Leave out changes to the admin pages.");
    const first = await draft(0, [RESET, CSV]);
    // Something else this time, and out again: the tick still says the sorter was wrong.
    const internal: Sorts = { ...SORTED, [RESET]: { kind: "internal" } };
    const second = await draft(1, [RESET, CSV], internal, { input: from(first, { [RESET]: "in" }) });
    const reset = second.pulls.find((p) => p.key === key(RESET))!;
    expect(reset).toMatchObject({ kind: "internal", ticked: "in", written: true, overruled: true });
    expect(reset).not.toHaveProperty("byDefault");
    await approve(second, 2);
    expect(await taught()).toEqual([]);
    const byVersion = (await counted()) as Record<string, Record<string, Record<string, number>>>;
    expect(Object.values(byVersion.v1!)).toEqual([{ made: 1, edited: 1 }]);
    // Told it's an improvement as well, that kind's own rule already writes about it, so the tick changes nothing.
    const kinds = await draft(3, [RESET, CSV], internal, { input: from(first, { [RESET]: "in" }, { [RESET]: "improvement" }) });
    expect(kinds.pulls.find((p) => p.key === key(RESET))).not.toHaveProperty("overruled");
    expect(changedTicks(kinds)).toBe(0);
  });

  it("teaches nothing from one that waited on a rule, once sorting again no longer says it waits", async () => {
    const off: Sorts = { ...SORTED, [INVITE]: { kind: "feature", off: true } };
    const first = await draft(0, [INVITE, EMAILS, CSV], off, { groups: [[INVITE, EMAILS]] });
    expect(first.pulls.filter((p) => p.byDefault === false).map((p) => p.title).sort()).toEqual([EMAILS, INVITE]);
    // On now, they say, and this time the sorter neither marks it off nor groups the two.
    const second = await draft(1, [INVITE, EMAILS, CSV], SORTED, { input: from(first, { [INVITE]: "in", [EMAILS]: "in" }) });
    expect(second.pulls.map((p) => [p.title, p.ticked, p.written])).toEqual(expect.arrayContaining([[INVITE, "in", true], [EMAILS, "in", true]]));
    expect(taughtTicks(second)).toBe(0);
    expect(changedTicks(second)).toBe(0);
  });

  it("teaches nothing from one fixed rules left out, though a person gave it a kind", async () => {
    const first = await draft(0, [CHORE, CSV]);
    expect(first.pulls.find((p) => p.key === key(CHORE))).toMatchObject({ sortedBy: "code", written: false });
    const second = await draft(1, [CHORE, CSV], SORTED, { input: from(first, { [CHORE]: "in" }, { [CHORE]: "fix" }) });
    expect(second.pulls.find((p) => p.key === key(CHORE))).toMatchObject({ sortedBy: "person", kind: "fix", written: true });
    expect(changedTicks(second)).toBe(0);
    expect(changedTicks(await draft(2, [CHORE, CSV], SORTED, { input: from(second) }))).toBe(0);
  });

  it.each([
    ["kept", true],
    ["edited", false],
  ] as const)("counts a tick made before a new learning against that learning's own answer: %s", async (outcome, write) => {
    const sorted = (v: boolean): Sorts => ({ [RESET]: { kind: "fix", write: v }, [CSV]: { kind: "feature", write: true } });
    await learned(1, "Leave out changes to the admin pages.");
    const first = await draft(0, [RESET, CSV], sorted(false));
    await learned(2, "Write about fixes people ran into.");
    const second = await draft(1, [RESET, CSV], sorted(write), { input: from(first, { [RESET]: "in" }) });
    await approve(second, 2);
    const byVersion = (await counted()) as Record<string, Record<string, Record<string, number>>>;
    expect(Object.values(byVersion.v2!)).toEqual([{ made: 1, [outcome]: 1 }]);
    // Version 1 made its picks once, and nobody used them.
    expect(Object.values(byVersion.v1!)).toEqual([{ made: 1 }]);
  });

  it("counts each period once, whichever of its drafts was approved", async () => {
    const mine = await draft(0, [CSV]);
    await draft(1, [CSV], SORTED, { input: { by: "vizzy" } });
    await approve(mine, 2);
    // The newer draft was the last period's: this one is a choice of its own.
    const next = await draft(3, [INVITE]);
    await draft(4, [INVITE], SORTED, { input: from(next) });
    expect(await counted()).toEqual({ v0: { none: { made: 2, kept: 1 } } });
  });

  it.each([
    ["the first draft first", [0, 1]],
    ["the second draft first", [1, 0]],
  ] as const)("teaches and counts one choice once when both drafts of a period are approved, %s", async (_, order) => {
    const first = await draft(0, [RESET, CSV]);
    const second = await draft(1, [RESET, CSV], SORTED, { input: from(first, { [RESET]: "in" }) });
    const again = await draft(2, [RESET, CSV], SORTED, { input: from(second) });
    const both = [second, again];
    await approve(both[order[0]]!, 26);
    await approve(both[order[1]]!, 50);
    expect((await WHATS_NEW_PICKS_LOOP.readPairs(A, SCOPE, db)).map((p) => [p.id, p.changed])).toEqual([[both[order[1]]!.id, 1]]);
    expect(await counted()).toEqual({ v0: { none: { made: 1, edited: 1 } } });
    // A tick in the next period is a choice of its own, and each is still evidence.
    const next = await draft(60, [INVITE, EMAILS]);
    const theirs = await draft(61, [INVITE, EMAILS], SORTED, { input: from(next, { [EMAILS]: "out" }) });
    await approve(theirs, 62);
    const ids = (await WHATS_NEW_PICKS_LOOP.readPairs(A, SCOPE, db)).map((p) => p.id);
    expect(ids).toEqual([theirs.id, both[order[1]]!.id]);
    expect(await WHATS_NEW_PICKS_LOOP.readEvidence(A, SCOPE, [...ids].reverse(), db)).toMatchObject({ changed: 2, newestAt: at(62).toISOString() });
    // Never both drafts of the one period.
    expect(await WHATS_NEW_PICKS_LOOP.readEvidence(A, SCOPE, both.map((d) => d.id), db)).toEqual({ code: "evidence" });
    expect(await counted()).toEqual({ v0: { none: { made: 2, edited: 2 } } });
  });
});
