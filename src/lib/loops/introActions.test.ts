import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { introLearningOn } from "@/lib/raise/said/testing/env";
import { loopDayId, mergeLoopDay, readBrandPointers, runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import { appendPatternVersion, getPatternVersion } from "@/lib/tenant/patternVersions";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { LearnedItem } from "@/lib/types/learnedPatternVersion";
import type { BrandPointers } from "@/lib/types/loopDay";
import { openGoBackCards } from "./cards";
import { checkIntroRules, editIntroRules, forgetIntroRules, goBackIntroRules, keepIntroRules, setIntroLearningPaused, undoIntroRules } from "./introActions";
import { runEditVerdicts } from "./editLoops/verdict";
import { INTRO_RULES_REFUSED, INTRO_RULES_SHAPE } from "./introWords";
import { LOOP_RULES } from "./registry";

/**
 * The person actions on intro rules (Work task 32, piece 2): Acme's admin undoes, edits, forgets
 * and pauses what Vizzy learned from LinkedIn intros, and answers a Go back card. Made-up brand.
 */

const acme: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_maya", role: "admin" };
const NOW = new Date("2027-02-10T10:00:00.000Z");
const V1_AT = "2027-01-10T09:00:00.000Z";
const V2_AT = "2027-01-24T09:00:00.000Z";
const S = "intro.linkedin";
const V1 = ["Open with who suggested you get in touch."];
const V2 = ["Keep it to three short sentences.", "Ask for a short call, not the deck."];

let db: FakeFirestore;

beforeEach(() => {
  db = new FakeFirestore();
  introLearningOn();
});
afterEach(() => vi.unstubAllEnvs());

const items = (rules: string[]): LearnedItem[] => rules.map((text, i) => ({ id: `r${i + 1}`, type: "rule", text, trust: "own_content", from: "edits" }));

async function version(v: number, rules: string[], over: { createdAt?: string; evidenceIds?: string[]; createdBy?: "auto" | "forget" | "revert" } = {}) {
  await appendPatternVersion(
    acme,
    { channel: S, version: v, directive: null, perform: [], avoid: [], judgeRationale: "", evidence: [], createdBy: over.createdBy ?? "auto", createdAt: over.createdAt ?? V1_AT, loop: "intro", setBy: "learned", items: items(rules), ...(over.evidenceIds ? { evidenceIds: over.evidenceIds } : {}) },
    db,
  );
}

async function point(scopes: BrandPointers["scopes"], over: Partial<BrandPointers> = {}) {
  await runLoopsTransaction(acme, async (txn) => writeBrandPointersTx(txn, acme, { scopes, ...over }, db), db);
}

function message(id: string, at: string) {
  db.seed("person_messages", id, {
    id,
    tenantId: acme.tenantId,
    personId: "per_ada",
    direction: "out",
    channel: "linkedin",
    subject: "",
    body: "Hi Ada, open to a short call next week?",
    privacyLine: null,
    offered: { subject: "", body: "Hi Ada, could I send you our deck?" },
    drafted: true,
    edited: true,
    docId: null,
    n: null,
    source: "i_sent_it",
    at,
    by: "usr_maya",
  });
}

/** v1 learned from an older intro, v2 from one sent before v1 and two sent after it. */
async function twoVersions() {
  message("pm_old", "2027-01-05T09:00:00.000Z");
  message("pm_a", "2027-01-15T09:00:00.000Z");
  message("pm_b", "2027-01-20T09:00:00.000Z");
  await version(1, V1, { evidenceIds: ["pm_old"] });
  await version(2, V2, { createdAt: V2_AT, evidenceIds: ["pm_old", "pm_a", "pm_b"] });
  await point({ [S]: { v: 2, setBy: "learned", adoptedAt: V2_AT } });
}

describe("the gate", () => {
  it("refuses with intro learning off, and a scope that isn't an intro channel", async () => {
    expect(await undoIntroRules(acme, "image_style.brand", { db, now: NOW })).toEqual({ ok: false, error: "scope" });
    vi.stubEnv("RAISE_INTRO_LEARNING_ENABLED", "");
    expect(await undoIntroRules(acme, S, { db, now: NOW })).toEqual({ ok: false, error: "switch" });
    expect(await setIntroLearningPaused(acme, true, { db, now: NOW })).toEqual({ ok: false, error: "switch" });
    expect(await keepIntroRules(acme, { scope: S }, { db, now: NOW })).toEqual({ ok: false, error: "switch" });
  });
});

describe("Undo", () => {
  it("brings the rules before back as a new version, and leaves out the intros sent after they began", async () => {
    await twoVersions();
    const r = await undoIntroRules(acme, S, { db, now: NOW });
    expect(r).toEqual({ ok: true, v: 3, restored: 1, restoredAt: V1_AT, wasPerson: false });
    const row = await getPatternVersion(acme, S, 3, db);
    expect(row?.items?.map((i) => i.text)).toEqual(V1);
    expect(row).toMatchObject({ createdBy: "undo", setBy: "learned", loop: "intro", by: "usr_maya", evidenceIds: ["pm_old"] });
    expect([...(row?.excludedEvidence ?? [])].sort()).toEqual(["pm_a", "pm_b"]);
    expect((await readBrandPointers(acme, db)).scopes[S]).toMatchObject({ v: 3, setBy: "learned", adoptedAt: NOW.toISOString() });
  });

  it("brings back rules only from a version written before rules only, never its example", async () => {
    const example = "Hi [name], we help clinics fill cancelled slots. Open to a call?";
    await appendPatternVersion(
      acme,
      { channel: S, version: 1, directive: null, perform: [], avoid: [], judgeRationale: "", evidence: [], createdBy: "auto", createdAt: V1_AT, loop: "intro", setBy: "learned", items: [...items(V1), { id: "e1", type: "example", text: example, trust: "own_content", from: "edits" }] },
      db,
    );
    await version(2, V2, { createdAt: V2_AT });
    await point({ [S]: { v: 2, setBy: "learned", adoptedAt: V2_AT } });
    expect(await undoIntroRules(acme, S, { db, now: NOW })).toMatchObject({ ok: true, v: 3 });
    const row = await getPatternVersion(acme, S, 3, db);
    expect(row?.items?.map((i) => [i.type, i.text])).toEqual(V1.map((t) => ["rule", t]));
    expect(JSON.stringify(row)).not.toContain("clinics fill cancelled slots");
  });

  it("undoes a first version to no rules, and refuses with nothing to undo or on a Forget", async () => {
    expect(await undoIntroRules(acme, S, { db, now: NOW })).toEqual({ ok: false, error: "nothing_to_undo" });
    await version(1, V1);
    await point({ [S]: { v: 1, setBy: "learned", adoptedAt: V1_AT } });
    expect(await undoIntroRules(acme, S, { db, now: NOW })).toMatchObject({ ok: true, v: 2, restored: 0, restoredAt: null });
    expect((await getPatternVersion(acme, S, 2, db))?.items).toEqual([]);
    await version(3, [], { createdBy: "forget" });
    await point({ [S]: { v: 3, setBy: "learned", adoptedAt: NOW.toISOString() } });
    expect(await undoIntroRules(acme, S, { db, now: NOW })).toEqual({ ok: false, error: "forgotten" });
  });
});

describe("Edit", () => {
  it("checks the rules as the learner does, with words a person can act on", () => {
    expect(checkIntroRules({ rules: ["  Keep it\\nshort.  ", ""] })).toEqual({ ok: true, rules: ["Keep it\\nshort."] });
    expect(checkIntroRules({ rules: ["Link the deck: https://acme.example.test/deck"] })).toEqual({ ok: false, message: INTRO_RULES_REFUSED });
    expect(checkIntroRules({ rules: ["Write to ada@northfield.example.test first."] })).toEqual({ ok: false, message: INTRO_RULES_REFUSED });
    expect(checkIntroRules({ rules: Array.from({ length: LOOP_RULES.ruleItems + 1 }, (_, i) => `Rule ${i}.`) })).toEqual({ ok: false, message: INTRO_RULES_SHAPE });
    expect(checkIntroRules({ rules: ["x".repeat(LOOP_RULES.ruleChars + 1)] })).toEqual({ ok: false, message: INTRO_RULES_SHAPE });
    expect(checkIntroRules({ rules: [] })).toEqual({ ok: false, message: INTRO_RULES_SHAPE });
    // The shape words say the registry's own numbers.
    expect(INTRO_RULES_SHAPE).toContain(`${LOOP_RULES.ruleItems} rules of ${LOOP_RULES.ruleChars} characters`);
    // Rules only: the words never offer examples.
    expect(INTRO_RULES_SHAPE).not.toMatch(/example/i);
  });

  it("writes rules set by a person, which the learner leaves alone", async () => {
    await twoVersions();
    expect(await editIntroRules(acme, S, { rules: ["Lead with the introducer."] }, { db, now: NOW })).toEqual({ ok: true, v: 3 });
    const row = await getPatternVersion(acme, S, 3, db);
    expect(row).toMatchObject({ createdBy: "person", setBy: "person", change: { op: "edit" } });
    expect(row?.items).toEqual([
      { id: "r1", type: "rule", text: "Lead with the introducer.", trust: "person", from: "person" },
    ]);
    expect((await readBrandPointers(acme, db)).scopes[S]).toMatchObject({ v: 3, setBy: "person" });
    expect(await editIntroRules(acme, S, { rules: ["Call 020 7946 0000 first."] }, { db, now: NOW })).toEqual({ ok: false, error: "text_refused", message: INTRO_RULES_REFUSED });
  });
});

describe("Forget", () => {
  it("writes no rules, takes the words out of every row that held them, and never learns from those intros again", async () => {
    await twoVersions();
    // An Undo later copied v2's rules into v3.
    await version(3, V2, { createdAt: NOW.toISOString(), createdBy: "revert", evidenceIds: ["pm_old", "pm_a", "pm_b"] });
    await point({ [S]: { v: 3, setBy: "learned", adoptedAt: NOW.toISOString() } });
    expect(await forgetIntroRules(acme, S, { db, now: NOW })).toEqual({ ok: true, v: 4 });
    const forgot = await getPatternVersion(acme, S, 4, db);
    expect(forgot).toMatchObject({ createdBy: "forget", items: [] });
    expect([...(forgot?.excludedEvidence ?? [])].sort()).toEqual(["pm_a", "pm_b", "pm_old"]);
    expect((await getPatternVersion(acme, S, 2, db))?.items?.every((i) => i.text === null)).toBe(true);
    expect((await getPatternVersion(acme, S, 3, db))?.items?.every((i) => i.text === null)).toBe(true);
    // v1 held other words and keeps them.
    expect((await getPatternVersion(acme, S, 1, db))?.items?.map((i) => i.text)).toEqual(V1);
    expect(await forgetIntroRules(acme, S, { db, now: NOW })).toEqual({ ok: false, error: "nothing_to_forget" });
  });
});

describe("Pause", () => {
  it("pauses and resumes intro learning without touching image learning's pause", async () => {
    await point({}, { pause: { image_style: { at: V1_AT } } });
    expect(await setIntroLearningPaused(acme, true, { db, now: NOW })).toEqual({ ok: true });
    expect((await readBrandPointers(acme, db)).pause).toEqual({ image_style: { at: V1_AT }, intro: { at: NOW.toISOString() } });
    expect(await setIntroLearningPaused(acme, false, { db, now: NOW })).toEqual({ ok: true });
    expect((await readBrandPointers(acme, db)).pause).toEqual({ image_style: { at: V1_AT } });
  });
});

describe("Keep and Go back", () => {
  /** v1's rules read worse than writing with none: a Go back card is open. */
  async function cardWorld() {
    await version(1, V1);
    await point({ [S]: { v: 1, setBy: "learned", adoptedAt: V1_AT } });
    await mergeLoopDay(acme, loopDayId.version(acme.tenantId, S, 0), { c: { raise_intro: { none: { made: 40, kept: 34, edited: 6 } } } }, db);
    await mergeLoopDay(acme, loopDayId.version(acme.tenantId, S, 1), { c: { raise_intro: { learned: { made: 30, kept: 6, edited: 24 } } } }, db);
    await runEditVerdicts(acme, await readBrandPointers(acme, db), { db, now: NOW });
    const [card] = await openGoBackCards(acme, { db, now: NOW });
    return card!;
  }

  it("Keep keeps the rules at the read it answered, and closes the card", async () => {
    const card = await cardWorld();
    expect(await keepIntroRules(acme, { cardId: card.id }, { db, now: NOW })).toEqual({ ok: true, v: 1 });
    const p = (await readBrandPointers(acme, db)).scopes[S];
    expect(p).toMatchObject({ v: 1, keptAt: NOW.toISOString() });
    expect(p?.keptLook).toBeGreaterThanOrEqual(0);
    expect(await openGoBackCards(acme, { db, now: NOW })).toEqual([]);
    // Answered once: the card can't be answered again.
    expect(await goBackIntroRules(acme, { cardId: card.id }, { db, now: NOW })).toEqual({ ok: false, error: "moved" });
  });

  it("Go back writes the rules before again (none here), and acts on the card", async () => {
    const card = await cardWorld();
    expect(await goBackIntroRules(acme, { cardId: card.id }, { db, now: NOW })).toMatchObject({ ok: true, v: 2, restored: 0 });
    expect(await getPatternVersion(acme, S, 2, db)).toMatchObject({ createdBy: "revert", items: [] });
    expect(await openGoBackCards(acme, { db, now: NOW })).toEqual([]);
  });

  it("answers from the channel's worse read too, and refuses another brand's card", async () => {
    const card = await cardWorld();
    const other: TenantContext = { ...acme, tenantId: "ten_other" };
    expect(await goBackIntroRules(other, { cardId: card.id }, { db, now: NOW })).toEqual({ ok: false, error: "not_found" });
    expect(await keepIntroRules(acme, { scope: "intro.email" }, { db, now: NOW })).toEqual({ ok: false, error: "not_found" });
    expect(await keepIntroRules(acme, { scope: S }, { db, now: NOW })).toEqual({ ok: true, v: 1 });
    // The open card for the version was answered with it.
    expect(await openGoBackCards(acme, { db, now: NOW })).toEqual([]);
  });
});
