import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { introLearningOn, reasonsOn } from "@/lib/raise/said/testing/env";
import { readBrandPointers, runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import { setFieldValues } from "@/lib/audience/fields";
import { getPatternVersion } from "@/lib/tenant/patternVersions";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { BrandPointers } from "@/lib/types/loopDay";
import { LOOP_RULES } from "../registry";
import { proposeLearnedRules } from "../write";
import { newLearnRun } from "./votes";
import { INTRO_EDIT_LOOP } from "../editLoops/intro";
import type { EditLoop } from "../editLoops/types";
import { loopWeekOf } from "../count";
import { sumWeek } from "../testing/sumWeek";
import { gateOf, NOTHING_CONSISTENT, runEditsLearner, type EditsLearnerDeps } from "./edits";

/**
 * The edits learner (Work task 32, piece 2): Acme's founder changes Vizzy's LinkedIn intros to
 * Northfield Test Ventures and Meadow Seed Fund. Made-up brand, people and firms at example.test.
 */

const DAY = 86_400_000;
const NOW = new Date("2027-01-20T10:00:00.000Z");
const iso = (daysAgo: number, hour = 9) => new Date(NOW.getTime() - daysAgo * DAY + (hour - 10) * 3_600_000).toISOString();

let db: FakeFirestore;
let w: BoardWorld;
let ada: string;
let ben: string;
let n = 0;

const DRAFT = "Hi Ada, I'm building Acme: scheduling for clinics. 188 clinics use it. Northfield backs care software, so I thought of you. Could I send you our deck, or find 20 minutes for a call?";
const SENT = "Hi Ada, Sam Lee suggested I get in touch. Acme fills cancelled clinic slots. Open to a short call next week? https://acme.example.test/deck";

async function message(over: { personId?: string; channel?: "email" | "linkedin"; at?: string; drafted?: boolean; edited?: boolean; offered?: string; body?: string; tenantId?: string } = {}) {
  n += 1;
  const id = `pm_${String(n).padStart(6, "0")}`;
  db.seed("person_messages", id, {
    id,
    tenantId: over.tenantId ?? w.ctx.tenantId,
    personId: over.personId ?? ada,
    direction: "out",
    channel: over.channel ?? "linkedin",
    subject: "",
    body: over.body ?? SENT,
    privacyLine: null,
    offered: { subject: "", body: over.offered ?? DRAFT },
    drafted: over.drafted ?? true,
    edited: over.edited ?? true,
    docId: null,
    n: null,
    source: "i_sent_it",
    at: over.at ?? iso(1),
    by: "u_admin",
  });
  return id;
}

/** The model's answer in the open prompt's shape, each learning seen in pairs 1 and 2; anything else passed along (an example) is in it too. */
function said(a: { rules: readonly string[]; [more: string]: unknown }): string {
  const { rules, ...more } = a;
  return JSON.stringify({ learnings: rules.map((text) => ({ text, pairs: [1, 2] })), ...more });
}

const ANSWER = said({
  rules: ["Open with who suggested you get in touch, before the company.", "Keep it to three short sentences.", "Ask for a short call, not the deck."],
  examples: ["Hi [name], [name] suggested I get in touch. [name] fills cancelled clinic slots. Open to a short call next week? [link]"],
});

function deps(over: Partial<EditsLearnerDeps> = {}): EditsLearnerDeps & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    db,
    now: NOW,
    clock: () => 0,
    log: vi.fn(),
    loadTenant: async () => null,
    synthesize: async (p) => {
      prompts.push(p);
      return ANSWER;
    },
    ...over,
    prompts,
  };
}

const run = () => newLearnRun({ deadlineMs: 60_000 });

async function point(ctx: TenantContext, pointers: BrandPointers) {
  await runLoopsTransaction(ctx, async (txn) => writeBrandPointersTx(txn, ctx, pointers, db), db);
}

beforeEach(async () => {
  db = new FakeFirestore();
  introLearningOn();
  w = await boardWorld(db);
  ada = await w.add({ email: "ada@northfield.example.test", first: "Ada", last: "Testwell", stage: "contacted", firm: "Northfield Test Ventures" });
  ben = await w.add({ email: "ben@meadow.example.test", first: "Ben", last: "Fairway", stage: "contacted", firm: "Meadow Seed Fund" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the edits learner", () => {
  it("does nothing with intro learning off", async () => {
    vi.unstubAllEnvs();
    reasonsOn(["RAISE_INTRO_KEEP_ENABLED", "RAISE_MESSAGE_HISTORY_ENABLED", "LOOPS_ENABLED"]);
    expect(await runEditsLearner(w.ctx, run(), deps())).toEqual({ skipped: "switch", outcomes: [], rows: 0 });
  });

  it("runs each edit loop that is on, scope by scope, and nothing when none is", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(1) });
    expect(await runEditsLearner(w.ctx, run(), deps({ loops: [{ ...INTRO_EDIT_LOOP, isOn: () => false }] }))).toEqual({ skipped: "switch", outcomes: [], rows: 0 });
    const r = await runEditsLearner(w.ctx, run(), deps({ loops: [{ ...INTRO_EDIT_LOOP, scopes: ["intro.linkedin"] }] }));
    expect(r.outcomes).toEqual([{ scope: "intro.linkedin", outcome: "learned", v: 1 }]);
    // Counted on the loop's own row, so intro learning shows as Learning.
    expect(sumWeek(db, w.ctx.tenantId, loopWeekOf(NOW))).toMatchObject({ r: { raise_intro: { learned: 1 } } });
  });

  it("waits for 2 changed intros on 2 different days before a channel's first rules", async () => {
    await message({ at: iso(1, 9) });
    let r = await runEditsLearner(w.ctx, run(), deps());
    expect(r.outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "waiting", why: "floor", have: 1, need: 2 });
    await message({ personId: ben, at: iso(1, 11) });
    r = await runEditsLearner(w.ctx, run(), deps());
    expect(r.outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "waiting", why: "floor", have: 2, need: 2 });
    expect((await readBrandPointers(w.ctx, db)).scopes["intro.linkedin"]).toBeUndefined();
  });

  it("learns a channel's first rules from 2 changed intros on 2 days, with every person and fact taken out first", async () => {
    const a = await message({ at: iso(3) });
    const b = await message({ personId: ben, at: iso(1), offered: DRAFT.replace("Ada", "Ben").replace("Northfield", "Meadow"), body: SENT.replace("Ada", "Ben") });
    const d = deps();
    const r = await runEditsLearner(w.ctx, run(), d);
    expect(r.outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    expect(r.outcomes).toContainEqual({ scope: "intro.email", outcome: "waiting", why: "floor", have: 0, need: 2 });
    const prompt = d.prompts[0]!;
    for (const fact of ["Ada", "Testwell", "Ben", "Northfield", "Meadow", "Sam Lee", "northfield.example.test", "188", "20 minutes", "https://"]) expect(prompt, fact).not.toContain(fact);
    expect(prompt).toContain("[name]");
    expect(prompt).toContain("[figure]");
    expect(prompt).toContain("[link]");
    const row = await getPatternVersion(w.ctx, "intro.linkedin", 1, db);
    expect(row).toMatchObject({ loop: "intro", setBy: "learned", createdBy: "auto", change: { op: "add", itemId: "r1" }, editCounts: { changed: 2, newestAt: iso(1) } });
    expect(row?.evidenceIds?.sort()).toEqual([a, b].sort());
    expect(row?.items?.map((i) => [i.id, i.type, i.from])).toEqual([
      ["r1", "rule", "edits"],
      ["r2", "rule", "edits"],
      ["r3", "rule", "edits"],
    ]);
    // Rules only: the model's answer held an example, and none was kept.
    expect(JSON.stringify(row)).not.toContain("fills cancelled clinic slots");
    expect((await readBrandPointers(w.ctx, db)).scopes["intro.linkedin"]).toMatchObject({ v: 1, setBy: "learned", adoptedAt: NOW.toISOString() });
  });

  it("learns from nothing that isn't a Vizzy draft a person changed by 3 words or more, on this channel, in this brand", async () => {
    await message({ at: iso(3), drafted: false });
    await message({ at: iso(2), body: DRAFT.replace("Hi Ada,", "Hello Ada,") });
    await message({ at: iso(2), channel: "email" });
    await message({ at: iso(1), tenantId: "ten_other" });
    await message({ at: iso(1) });
    const r = await runEditsLearner(w.ctx, run(), deps());
    expect(r.outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "waiting", why: "floor", have: 1, need: 2 });
  });

  it("learns again only a week on and after 3 more changed intros, replacing the rules in use", async () => {
    await message({ at: iso(20) });
    await message({ personId: ben, at: iso(18) });
    const first = deps({ now: new Date(NOW.getTime() - 15 * DAY) });
    expect((await runEditsLearner(w.ctx, run(), first)).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });

    // Two days later: within the week.
    await message({ at: iso(12) });
    expect((await runEditsLearner(w.ctx, run(), deps({ now: new Date(NOW.getTime() - 13 * DAY) }))).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "waiting", why: "week" });
    // A week on, 2 new since the rules began.
    await message({ personId: ben, at: iso(9) });
    expect((await runEditsLearner(w.ctx, run(), deps({ now: new Date(NOW.getTime() - 7 * DAY) }))).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "waiting", why: "new_edits", have: 2, need: LOOP_RULES.newEdits });
    await message({ at: iso(2) });
    const d = deps();
    expect((await runEditsLearner(w.ctx, run(), d)).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 2 });
    expect(d.prompts[0]).toContain("Open with who suggested you get in touch");
    expect(await getPatternVersion(w.ctx, "intro.linkedin", 2, db)).toMatchObject({ change: { op: "replace" } });
  });

  it("never learns while paused, on rules a person set, or while a Go back card is open", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(1) });
    await point(w.ctx, { scopes: {}, pause: { intro: { at: iso(5) } } });
    expect(await runEditsLearner(w.ctx, run(), deps())).toMatchObject({ skipped: "paused" });
    await point(w.ctx, { scopes: { "intro.linkedin": { v: 1, setBy: "person", adoptedAt: iso(30) } } });
    expect((await runEditsLearner(w.ctx, run(), deps())).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "waiting", why: "set_by_person" });
    await point(w.ctx, { scopes: {} });
    expect((await runEditsLearner(w.ctx, run(), deps({ goBackOpen: async () => new Set(["intro.linkedin"]) }))).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "waiting", why: "go_back_open" });
  });

  it("reads no messages or version rows for a channel that waits whatever its drafts say", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(1) });
    await point(w.ctx, { scopes: { "intro.linkedin": { v: 1, setBy: "person", adoptedAt: iso(30) }, "intro.email": { v: 1, setBy: "learned", adoptedAt: iso(2) } } });
    const reads = { messages: db.collectionCalls("person_messages"), versions: db.collectionCalls("learned_pattern_versions") };
    const r = await runEditsLearner(w.ctx, run(), deps());
    expect(r.outcomes).toEqual([
      { scope: "intro.email", outcome: "waiting", why: "week" },
      { scope: "intro.linkedin", outcome: "waiting", why: "set_by_person" },
    ]);
    expect(r.rows).toBe(0);
    expect(db.collectionCalls("person_messages") - reads.messages).toBe(0);
    expect(db.collectionCalls("learned_pattern_versions") - reads.versions).toBe(0);
  });

  it("leaves out a rule that names someone or holds a link, keeps the rest, and never an example", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(1) });
    const answer = said({ rules: ["Use British English spelling.", "Keep it to three short sentences.", "Mention Ada first."], examples: ["See https://acme.example.test for more."] });
    expect((await runEditsLearner(w.ctx, run(), deps({ synthesize: async () => answer }))).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    const row = await getPatternVersion(w.ctx, "intro.linkedin", 1, db);
    expect(row?.items?.map((i) => i.text)).toEqual(["Use British English spelling.", "Keep it to three short sentences."]);
  });

  it("leaves out a rule too long to keep, and keeps the rest", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(1) });
    const answer = said({ rules: [`Keep it short ${"and plain ".repeat(25)}.`, "Ask for a short call."] });
    expect((await runEditsLearner(w.ctx, run(), deps({ synthesize: async () => answer }))).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    expect((await getPatternVersion(w.ctx, "intro.linkedin", 1, db))?.items?.map((i) => i.text)).toEqual(["Ask for a short call."]);
  });

  it("waits when pairs of a person erased since leave too few days", async () => {
    await message({ at: iso(3, 9) });
    await message({ personId: ben, at: iso(3, 11) });
    await message({ personId: "ct_erased", at: iso(1) });
    const d = deps();
    expect((await runEditsLearner(w.ctx, run(), d)).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "waiting", why: "floor", have: 2, need: 2 });
    expect(d.prompts).toEqual([]);
  });

  it("takes out a name written as one word, and leaves out a rule that holds one", async () => {
    // Made-up people and firms: Tom, Priya, Balderwick and Monzola are nobody.
    const named = "Hi Ada, Tom suggested I write. I loved Balderwick's note on Monzola. Open to a short call next week?\nBest,\nPriya";
    await message({ at: iso(3), body: named });
    await message({ personId: ben, at: iso(1), body: named.replace("Ada", "Ben") });
    const answer = said({
      rules: ["Say Tom suggested it.", "Mention Monzola early.", "Sign off with Best, Priya.", "Keep it to three short sentences."],
      examples: ["Hi [name], Tom suggested I write.", "Hi [name], [name] suggested I write. Open to a short call next week?"],
    });
    const d = deps({
      synthesize: async (p) => {
        d.prompts.push(p);
        return answer;
      },
    });
    expect((await runEditsLearner(w.ctx, run(), d)).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    for (const name of ["Tom", "Balderwick", "Monzola", "Priya"]) expect(d.prompts[0], name).not.toContain(name);
    const row = await getPatternVersion(w.ctx, "intro.linkedin", 1, db);
    expect(row?.items?.map((i) => i.text)).toEqual(["Keep it to three short sentences."]);
  });

  it("keeps a plain rule that shares a word with a firm, Route in or an investor's name, and takes the firm out in any case", async () => {
    // Ben's firm is Meadow Seed Fund; Ada came through "Intro via Sam Lee", with a firm called Point Nine Capital;
    // Lance Call is at firstminute, which the team writes in lower case.
    const by = { type: "member" as const, id: "u_admin" };
    const routeKey = w.rf.byPreset["raise.route_in"]!.key;
    const set = await setFieldValues(w.ctx, { object: "person", recordId: ada, changes: { [routeKey]: "Intro via Sam Lee", [w.ids.firm]: "Point Nine Capital" }, by, source: "editor" }, { db });
    expect(set.ok).toBe(true);
    const lance = await w.add({ email: "lance@firstminute.example.test", first: "Lance", last: "Call", stage: "contacted", firm: "firstminute" });
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(2) });
    await message({ personId: lance, at: iso(1), body: "Hi Lance, loved firstminute's bet on clinic software. Open to a short call next week?" });
    const answer = said({
      rules: [
        "Say why the fund is a fit.",
        "Keep the intro under a short paragraph.",
        "Point out one result in the first line.",
        "Ask for a call, not the deck.",
        "Mention Point Nine by name.",
        "Name Firstminute when it fits.",
      ],
    });
    const d = deps({
      synthesize: async (p) => {
        d.prompts.push(p);
        return answer;
      },
    });
    expect((await runEditsLearner(w.ctx, run(), d)).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    expect(d.prompts[0]).not.toContain("firstminute");
    expect(d.prompts[0]).not.toContain("Lance");
    const row = await getPatternVersion(w.ctx, "intro.linkedin", 1, db);
    expect(row?.items?.map((i) => i.text)).toEqual(["Say why the fund is a fit.", "Keep the intro under a short paragraph.", "Point out one result in the first line.", "Ask for a call, not the deck."]);
  });

  it("never keeps an investor's own first name typed in lower case, or their firm written short", async () => {
    // Ben Fairway is at Meadow Seed Fund; Ada Testwell at Craft Ventures.
    const by = { type: "member" as const, id: "u_admin" };
    expect((await setFieldValues(w.ctx, { object: "person", recordId: ada, changes: { [w.ids.firm]: "Craft Ventures" }, by, source: "editor" }, { db })).ok).toBe(true);
    await message({ at: iso(3), body: "hey ada, given Craft's focus on clinic software, open to a short call next week?" });
    await message({ personId: ben, at: iso(1), body: "hey ben, loved your post on clinics. Open to a short call next week?" });
    const answer = said({
      rules: ["Open in lower case with hey and the first name.", "Ask for a short call."],
      examples: ["hey ben, loved your post on clinics. Open to a short call next week?", "given Craft's focus on clinic software, open to a short call next week?"],
    });
    const d = deps({
      synthesize: async (p) => {
        d.prompts.push(p);
        return answer;
      },
    });
    expect((await runEditsLearner(w.ctx, run(), d)).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    expect(d.prompts[0]).toContain("hey [name], loved your post");
    expect(d.prompts[0]).toContain("given [name]'s focus");
    const row = await getPatternVersion(w.ctx, "intro.linkedin", 1, db);
    expect(row?.items?.map((i) => i.text)).toEqual(["Open in lower case with hey and the first name.", "Ask for a short call."]);
  });

  it("takes out a name joined to the word before it by a dot, and leaves out a rule that holds it", async () => {
    // Made-up people: Priya and Okonkwo are nobody.
    await message({ at: iso(3), body: "Hi Ada, great to meet you at the demo day.Priya suggested I write. Open to a short call next week?" });
    await message({ personId: ben, at: iso(1), body: "Hi Ben, thanks for your time last week.Priya mentioned your fund, and Dr.Okonkwo too. Open to a short call next week?" });
    const answer = said({
      rules: ["Say Priya suggested the intro in the first line.", "Mention Okonkwo early.", "Keep it short."],
      examples: ["Hi [name], Priya suggested I write. Worth a call?", "Hi [name], open to a short call next week?"],
    });
    const d = deps({
      synthesize: async (p) => {
        d.prompts.push(p);
        return answer;
      },
    });
    expect((await runEditsLearner(w.ctx, run(), d)).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    for (const name of ["Priya", "Okonkwo"]) expect(d.prompts[0], name).not.toContain(name);
    const row = await getPatternVersion(w.ctx, "intro.linkedin", 1, db);
    expect(row?.items?.map((i) => i.text)).toEqual(["Keep it short."]);
  });

  it("keeps rules in Portuguese when an investor's name is a Portuguese word", async () => {
    // Made-up investors: Uma Raghavan and Tom Hartley.
    const uma = await w.add({ email: "uma@tejo.example.test", first: "Uma", last: "Raghavan", stage: "contacted", firm: "Tejo Test Ventures" });
    const tom = await w.add({ email: "tom@douro.example.test", first: "Tom", last: "Hartley", stage: "contacted", firm: "Douro Test Capital" });
    await message({ personId: uma, at: iso(3), body: "Oi Uma, uma pergunta rápida: preenchemos horários vagos em clínicas. Podemos falar?" });
    await message({ personId: tom, at: iso(1), body: "Oi Tom, num tom direto: preenchemos horários vagos em clínicas. Podemos falar?" });
    const rules = ["Comece com Oi, não com Olá.", "Use um tom direto e caloroso.", "Termine com uma pergunta curta.", "Uma ideia por frase."];
    const d = deps({
      synthesize: async (p) => {
        d.prompts.push(p);
        return said({ rules });
      },
    });
    expect((await runEditsLearner(w.ctx, run(), d)).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    // The model never sees either name, in any case.
    expect(d.prompts[0]).not.toMatch(/\b(?:uma|tom)\b/i);
    const row = await getPatternVersion(w.ctx, "intro.linkedin", 1, db);
    expect(row?.items?.map((i) => i.text)).toEqual(rules);
  });

  it("sends the same pairs to the model once after a refusal, and again only once a new changed intro arrives", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(2) });
    const refuse = said({ rules: ["Mention Ada first."] });
    const d1 = deps({ synthesize: async () => refuse });
    // An answer that couldn't be read is tried again on the next visit: nothing is kept.
    expect((await runEditsLearner(w.ctx, run(), deps({ synthesize: async () => "not json" }))).tried).toBeUndefined();
    const first = await runEditsLearner(w.ctx, run(), d1);
    expect(first.outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "refused", reason: "trust", code: "name" });
    expect(first.tried?.["intro.linkedin"]).toMatch(/^2\./);
    // The next day, the same pairs: no model call.
    let calls = 0;
    const d2 = deps({
      tried: first.tried,
      synthesize: async () => {
        calls += 1;
        return ANSWER;
      },
    });
    expect((await runEditsLearner(w.ctx, run(), d2)).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "waiting", why: "unchanged" });
    expect(calls).toBe(0);
    // A new changed intro: it learns, and clears what was tried.
    await message({ at: iso(1) });
    const third = await runEditsLearner(w.ctx, run(), deps({ tried: first.tried }));
    expect(third.outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    expect(third.tried).toEqual({ "intro.linkedin": "" });
  });

  it("asks with the open prompt, and keeps only learnings 2 or more of the pairs bear out, with how many", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(1) });
    const answer = JSON.stringify({
      learnings: [
        { text: "Name who suggested the intro before anything else.", pairs: [1, 2] },
        { text: "Seen once only.", pairs: [2] },
        { text: "Named pairs that were never shown.", pairs: [5, 6] },
      ],
    });
    const d = deps({
      synthesize: async (p) => {
        d.prompts.push(p);
        return answer;
      },
    });
    expect((await runEditsLearner(w.ctx, run(), d)).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    expect(d.prompts[0]).toContain("Say what this team consistently changes, so the next draft needs less changing. Nobody knows in advance what that will be");
    expect(d.prompts[0]).toContain(`At most ${LOOP_RULES.ruleItems} learnings`);
    const row = await getPatternVersion(w.ctx, "intro.linkedin", 1, db);
    expect(row?.items?.map((i) => [i.text, i.seen])).toEqual([["Name who suggested the intro before anything else.", { n: 2, of: 2 }]]);
  });

  it("reads a loop's choices with the choices prompt, and drops a learning only one choice shows", async () => {
    await message({ at: iso(3) });
    await message({ at: iso(1) });
    // The intro loop as one that reads choices (Work task 54): its pairs, floor, writer and check are the same.
    const choosing: EditLoop = { ...INTRO_EDIT_LOOP, choice: { which: "you passed over", again: "your team passes another over", making: "offering intros", of: "intros", did: "passed over", does: "passes over" } };
    const answer = JSON.stringify({ learnings: [{ text: "Offer the shorter one first.", pairs: [1, 2] }, { text: "Leave the deck out.", pairs: [2] }] });
    const d = deps({ loops: [choosing], synthesize: undefined });
    const prompts: string[] = [];
    d.synthesize = async (p) => {
      prompts.push(p);
      return answer;
    };
    const r = await runEditsLearner(w.ctx, newLearnRun({ deadlineMs: 100_000 }), d);
    expect(r.outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Say what this team consistently chooses, so the next suggestion is closer to it.");
    expect(prompts[0]).toContain("What YouGrow offered:");
    expect(prompts[0]).toContain("What the team chose:");
    expect(prompts[0]).not.toContain("What the team used:");
    const row = await getPatternVersion(w.ctx, "intro.linkedin", 1, db);
    expect(row?.items?.map((i) => [i.text, i.seen])).toEqual([["Offer the shorter one first.", { n: 2, of: 2 }]]);
  });

  it("takes nothing consistent as an answer: logs it, keeps what is in use, and sends the same pairs once", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(1) });
    const log = vi.fn();
    const nothing = deps({ log, synthesize: async () => JSON.stringify({ learnings: [{ text: "Seen once only.", pairs: [1] }] }) });
    const r = await runEditsLearner(w.ctx, run(), nothing);
    expect(r.outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "refused", reason: "floor", code: NOTHING_CONSISTENT });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ outcome: "skipped", reason: "floor", code: NOTHING_CONSISTENT }));
    expect((await readBrandPointers(w.ctx, db)).scopes["intro.linkedin"]).toBeUndefined();
    expect(r.tried?.["intro.linkedin"]).toMatch(/^2\./);
    const again = deps({ tried: r.tried, synthesize: async () => JSON.stringify({ learnings: [] }) });
    expect((await runEditsLearner(w.ctx, run(), again)).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "waiting", why: "unchanged" });
    expect(again.prompts).toEqual([]);
  });

  it("adopts nothing when every rule names someone", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(1) });
    const answer = said({ rules: ["Mention Ada first.", "Say Sam Lee suggested it."] });
    expect((await runEditsLearner(w.ctx, run(), deps({ synthesize: async () => answer }))).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "refused", reason: "trust", code: "name" });
  });

  it("adopts nothing when the model fails or the run's budget is spent, and says why", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(1) });
    expect((await runEditsLearner(w.ctx, run(), deps({ synthesize: async () => null }))).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "refused", reason: "error", code: "model" });
    const spent = run();
    spent.callsLeft = 0;
    expect((await runEditsLearner(w.ctx, spent, deps())).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "refused", reason: "budget", code: "run" });
    expect((await runEditsLearner(w.ctx, run(), deps({ synthesize: async () => "not json" }))).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "refused", reason: "error", code: "answer" });
  });

  it("counts a read that fails while cleaning as an error, runs the other scopes, and tries again next visit", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(1) });
    const down = { ...INTRO_EDIT_LOOP, scopes: ["intro.linkedin", "intro.email"], prepare: async () => { throw new Error("down"); } };
    const r = await runEditsLearner(w.ctx, run(), deps({ loops: [down] }));
    expect(r.outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "refused", reason: "error", code: "prepare" });
    expect(r.outcomes).toContainEqual({ scope: "intro.email", outcome: "waiting", why: "floor", have: 0, need: 2 });
    // Not remembered as a refusal: nothing is tried, and the same intros learn once the read works.
    expect(r.tried).toBeUndefined();
    expect((await runEditsLearner(w.ctx, run(), deps({ tried: r.tried }))).outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
  });

  it("runs the loops after one whose drafts can't be read, such as with an index still being made, and says the visit failed", async () => {
    await message({ at: iso(3) });
    await message({ personId: ben, at: iso(1) });
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const down: EditLoop = { ...INTRO_EDIT_LOOP, scopes: ["intro.email"], readPairs: async () => { throw new Error("The query requires an index."); } };
    const r = await runEditsLearner(w.ctx, run(), deps({ loops: [down, INTRO_EDIT_LOOP] }));
    expect(r.failed).toBe(true);
    expect(r.outcomes).toContainEqual({ scope: "intro.linkedin", outcome: "learned", v: 1 });
    expect(warned).toHaveBeenCalledWith("[loops] the edits learner failed for intro.email", "The query requires an index.");
    warned.mockRestore();
  });
});

describe("the one writer for intro rules", () => {
  it("refuses rules that name someone, hold a link, or rest on evidence that isn't a changed Vizzy intro on the channel", async () => {
    const a = await message({ at: iso(3) });
    const b = await message({ personId: ben, at: iso(1) });
    const plain = await message({ at: iso(1), drafted: false });
    const email = await message({ at: iso(1), channel: "email" });
    const opts = { basedOn: 0, now: NOW, db };
    const ok = { op: "add" as const, rules: ["Keep it short."] };
    expect(await proposeLearnedRules(w.ctx, "intro.linkedin", { ...ok, rules: ["Mention Ada's fund first."] }, [a, b], opts)).toEqual({ ok: false, reason: "trust", code: "name" });
    expect(await proposeLearnedRules(w.ctx, "intro.linkedin", { ...ok, rules: ["Say Northfield Test Ventures backs care software."] }, [a, b], opts)).toEqual({ ok: false, reason: "trust", code: "name" });
    expect(await proposeLearnedRules(w.ctx, "intro.linkedin", { ...ok, rules: ["Say that Sam Lee suggested it."] }, [a, b], opts)).toEqual({ ok: false, reason: "trust", code: "name" });
    // A word the evidence writes as a name, on its own: the brand's own words here, Acme.
    expect(await proposeLearnedRules(w.ctx, "intro.linkedin", { ...ok, rules: ["Say what Acme does first."] }, [a, b], opts)).toEqual({ ok: false, reason: "trust", code: "name" });
    expect(await proposeLearnedRules(w.ctx, "intro.linkedin", { ...ok, rules: ["Link to https://acme.example.test"] }, [a, b], opts)).toMatchObject({ ok: false, reason: "trust", code: "link" });
    expect(await proposeLearnedRules(w.ctx, "intro.linkedin", ok, [a, plain], opts)).toEqual({ ok: false, reason: "trust", code: "evidence" });
    expect(await proposeLearnedRules(w.ctx, "intro.linkedin", ok, [a, email], opts)).toEqual({ ok: false, reason: "trust", code: "evidence" });
    expect(await proposeLearnedRules(w.ctx, "intro.linkedin", { ...ok, rules: Array.from({ length: LOOP_RULES.ruleItems + 1 }, (_, i) => `Rule ${i}.`) }, [a, b], opts)).toEqual({ ok: false, reason: "full", code: "too_many" });
    expect(await proposeLearnedRules(w.ctx, "image_style.brand", ok, [a, b], opts)).toEqual({ ok: false, reason: "error", code: "scope" });
    expect(await proposeLearnedRules(w.ctx, "intro.linkedin", ok, [a, b], opts)).toMatchObject({ ok: true, v: 1 });
    // Another learn that worked out the same version is refused.
    expect(await proposeLearnedRules(w.ctx, "intro.linkedin", ok, [a, b], opts)).toEqual({ ok: false, reason: "error", code: "moved" });
  });

  it("stores rules only, even when a caller passes examples", async () => {
    const a = await message({ at: iso(3), channel: "email" });
    const b = await message({ personId: ben, at: iso(1), channel: "email" });
    const change = { op: "add" as const, rules: ["Keep it short."], examples: ["Hi [name], we help clinics fill empty slots. Open to a call?"] };
    expect(await proposeLearnedRules(w.ctx, "intro.email", change, [a, b], { basedOn: 0, now: NOW, db })).toMatchObject({ ok: true, v: 1 });
    const row = await getPatternVersion(w.ctx, "intro.email", 1, db);
    expect(row?.items?.map((i) => [i.id, i.type, i.text])).toEqual([["r1", "rule", "Keep it short."]]);
  });

  it("keeps how many of the drafts bear each learning out, and refuses a count the evidence can't bear", async () => {
    const a = await message({ at: iso(3) });
    const b = await message({ personId: ben, at: iso(1) });
    const opts = { basedOn: 0, now: NOW, db };
    const rules = ["Cut the last line.", "Ask for a short call."];
    const propose = (seen: ReadonlyArray<{ n: number; of: number } | null>) => proposeLearnedRules(w.ctx, "intro.linkedin", { op: "add", rules, seen }, [a, b], opts);
    expect(await propose([{ n: 1, of: 2 }, null])).toEqual({ ok: false, reason: "trust", code: "seen" });
    expect(await propose([{ n: 3, of: 2 }, null])).toEqual({ ok: false, reason: "trust", code: "seen" });
    expect(await propose([{ n: 2, of: 3 }, null])).toEqual({ ok: false, reason: "trust", code: "seen" });
    expect(await propose([{ n: 2, of: 2 }])).toEqual({ ok: false, reason: "error", code: "change" });
    expect(await propose([{ n: 2, of: 2 }, null])).toMatchObject({ ok: true, v: 1 });
    const row = await getPatternVersion(w.ctx, "intro.linkedin", 1, db);
    expect(row?.items?.map((i) => i.seen ?? null)).toEqual([{ n: 2, of: 2 }, null]);
  });

  it("refuses with intro learning off", async () => {
    vi.unstubAllEnvs();
    expect(await proposeLearnedRules(w.ctx, "intro.linkedin", { op: "add", rules: ["Keep it short."] }, ["pm_x"], { basedOn: 0, db })).toEqual({ ok: false, reason: "switch" });
  });
});

describe("the learner's pure parts", () => {
  it("gates a later version on new edits since it began", () => {
    const pointer = { v: 1, setBy: "learned" as const, adoptedAt: iso(10) };
    const pair = (daysAgo: number) => ({ id: `pm_${daysAgo}`, personId: "ct_x", channel: "linkedin" as const, subject: "", body: "x", offered: { subject: "", body: "y" }, at: iso(daysAgo) });
    expect(gateOf("intro.linkedin", pointer, true, [pair(1), pair(2), pair(3)], new Set(), NOW)).toEqual({ open: true });
    expect(gateOf("intro.linkedin", pointer, true, [pair(1), pair(2), pair(12)], new Set(), NOW)).toEqual({ scope: "intro.linkedin", outcome: "waiting", why: "new_edits", have: 2, need: 3 });
  });
});
