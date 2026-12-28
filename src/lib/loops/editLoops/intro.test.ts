import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { introLearningOn } from "@/lib/raise/said/testing/env";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { LEARNING_SCOPES, LOOPS } from "../registry";
import { EDIT_LOOP_FACTS, editFactsOfScope, editScopesOfKind, isEditScope } from "./facts";
import { INTRO_KIND, INTRO_LOOP } from "../introRules";
import { INTRO_EDIT_LOOP } from "./intro";
import { EDIT_LOOPS, editLoopOfKind, editLoopOfScope, editLoopsOn } from "./registry";

/**
 * Intros as an edit loop (Work task 55): the adapter reads, cleans and checks evidence exactly as
 * intro learning did before. Acme's founder changes Vizzy's intros to made-up investors at
 * example.test.
 */

const DAY = 86_400_000;
const NOW = new Date("2027-01-20T10:00:00.000Z");
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY).toISOString();

const DRAFT = "Hi Ada, I'm building Acme: scheduling for clinics. 188 clinics use it. Northfield backs care software, so I thought of you. Could I send you our deck?";
const SENT = "Hi Ada, Sam Lee suggested I get in touch. Acme fills cancelled clinic slots. Open to a short call next week? https://acme.example.test/deck";

let db: FakeFirestore;
let w: BoardWorld;
let ada: string;
let n = 0;

function message(over: { personId?: string; channel?: "email" | "linkedin"; at?: string; drafted?: boolean; edited?: boolean; tenantId?: string } = {}) {
  n += 1;
  const id = `pm_${String(n).padStart(6, "0")}`;
  db.seed("person_messages", id, {
    id,
    tenantId: over.tenantId ?? w.ctx.tenantId,
    personId: over.personId ?? ada,
    direction: "out",
    channel: over.channel ?? "linkedin",
    subject: "",
    body: SENT,
    privacyLine: null,
    offered: { subject: "", body: DRAFT },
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

beforeEach(async () => {
  db = new FakeFirestore();
  introLearningOn();
  w = await boardWorld(db);
  ada = await w.add({ email: "ada@northfield.example.test", first: "Ada", last: "Testwell", stage: "contacted", firm: "Northfield Test Ventures" });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the edit loops", () => {
  it("list the same loops on both sides, each a learns line that learns from edits in its own scopes, and no line's scopes without a loop", () => {
    expect(EDIT_LOOPS.map((l) => [l.loop, l.kind, [...l.scopes]])).toEqual(EDIT_LOOP_FACTS.map((l) => [l.loop, l.kind, [...l.scopes]]));
    for (const l of EDIT_LOOPS) {
      const line = LOOPS[l.kind];
      expect("loop" in line && line.loop.learner).toBe("edits");
      // A line's own scopes, or the ones it learns in behind a second switch: one loop for each.
      const groups = "loop" in line ? [line.loop, ...(line.loop.also ?? [])] : [];
      expect(groups.filter((g) => g.scopes.join() === l.scopes.join()), l.loop).toHaveLength(1);
      expect(groups).toHaveLength(EDIT_LOOPS.filter((x) => x.kind === l.kind).length);
      for (const scope of l.scopes) expect(LEARNING_SCOPES).toContain(scope);
    }
    expect(new Set(EDIT_LOOPS.flatMap((l) => l.scopes)).size).toBe(EDIT_LOOPS.flatMap((l) => l.scopes).length);
  });

  it("find a loop by scope and by kind, and nothing for anything else", () => {
    expect(editLoopOfScope("intro.email")).toBe(INTRO_EDIT_LOOP);
    expect(editLoopOfKind("raise_intro")).toBe(INTRO_EDIT_LOOP);
    expect(editFactsOfScope("intro.linkedin")?.loop).toBe(INTRO_LOOP);
    expect(INTRO_EDIT_LOOP.kind).toBe(INTRO_KIND);
    expect(editScopesOfKind("raise_intro")).toEqual(["intro.email", "intro.linkedin"]);
    expect(editScopesOfKind("trending")).toEqual([]);
    expect(isEditScope("image_style.brand")).toBe(false);
    expect(editLoopOfScope(42)).toBeNull();
    expect(editLoopOfKind("trending")).toBeNull();
  });

  it("are on only with their own switch", () => {
    expect(editLoopsOn()).toEqual([INTRO_EDIT_LOOP]);
    vi.unstubAllEnvs();
    expect(editLoopsOn()).toEqual([]);
  });
});

describe("the intro loop", () => {
  it("reads the channel's intros Vizzy drafted and a person changed, newest first, in this brand only", async () => {
    const older = message({ at: iso(3) });
    const newer = message({ at: iso(1) });
    message({ channel: "email" });
    message({ drafted: false });
    message({ edited: false });
    message({ tenantId: "ten_other" });
    const pairs = await INTRO_EDIT_LOOP.readPairs(w.ctx, "intro.linkedin", db);
    expect(pairs.map((p) => p.id)).toEqual([newer, older]);
    expect(await INTRO_EDIT_LOOP.readPairs(w.ctx, "image_style.brand", db)).toEqual([]);
    expect(pairs.every((p) => INTRO_EDIT_LOOP.changedEnough(p))).toBe(true);
  });

  it("takes every person and fact out before the model sees a pair, and leaves out a person erased since", async () => {
    message();
    message({ personId: "ct_erased" });
    const read = await INTRO_EDIT_LOOP.readPairs(w.ctx, "intro.linkedin", db);
    const prepared = await INTRO_EDIT_LOOP.prepare(w.ctx, read, db);
    expect(prepared.kept.map((p) => p.personId)).toEqual([ada]);
    const shown = JSON.stringify(prepared.shown);
    for (const word of ["Ada", "Northfield", "Sam Lee", "188", "https://"]) expect(shown).not.toContain(word);
    expect(prepared.namesSomeone("Write to Ada by her first name.")).toBe(true);
    expect(prepared.namesSomeone("Open with who suggested you get in touch.")).toBe(false);
  });

  it("checks the evidence itself: this brand's changed Vizzy intros on the channel, and no learning that names one of their people", async () => {
    const a = message({ at: iso(3) });
    const b = message({ at: iso(1) });
    const got = await INTRO_EDIT_LOOP.readEvidence(w.ctx, "intro.linkedin", [a, b], db);
    expect("changed" in got && got.changed).toBe(2);
    expect("newestAt" in got && got.newestAt).toBe(iso(1));
    expect("namesSomeone" in got && got.namesSomeone("Thank Ada Testwell first.")).toBe(true);
    expect(await INTRO_EDIT_LOOP.readEvidence(w.ctx, "intro.email", [a], db)).toEqual({ code: "evidence" });
    expect(await INTRO_EDIT_LOOP.readEvidence(w.ctx, "intro.linkedin", [message({ edited: false })], db)).toEqual({ code: "evidence" });
    expect(await INTRO_EDIT_LOOP.readEvidence(w.ctx, "intro.linkedin", [message({ tenantId: "ten_other" })], db)).toEqual({ code: "evidence" });
    expect(await INTRO_EDIT_LOOP.readEvidence(w.ctx, "image_style.brand", [a], db)).toEqual({ code: "evidence" });
  });

  it("names its drafts for the prompt by channel", () => {
    expect(INTRO_EDIT_LOOP.words("intro.email")).toBe("emails (a subject and a body)");
    expect(INTRO_EDIT_LOOP.words("intro.linkedin")).toBe("LinkedIn connection notes (300 characters at most)");
    expect(INTRO_EDIT_LOOP.scopeName("intro.email")).toBe("Email");
  });
});
