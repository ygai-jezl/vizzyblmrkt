import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { introLearningOn } from "@/lib/raise/said/testing/env";
import { loopDayId, mergeLaneState, mergeLoopDay, runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import { appendPatternVersion } from "@/lib/tenant/patternVersions";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { BrandPointers } from "@/lib/types/loopDay";
import { runEditVerdicts } from "./editLoops/verdict";
import { pairsKey } from "./learners/edits";
import { introLearnedView, introRulesForVizzy, type IntroLearnedView } from "./introView";
import * as W from "./introWords";

const { IntroLearnedCard } = await import("@/components/admin/raise-deck/IntroLearnedCard");

/**
 * The card on Content › Raise kit and Vizzy's read of it (Work task 32, piece 2): Acme has LinkedIn
 * rules at version 2 and one changed email intro so far. Made-up brand and people.
 */

const admin: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_maya", role: "admin" };
const member: TenantContext = { ...admin, userId: "usr_sam", role: "member" };
const NOW = new Date("2027-02-10T10:00:00.000Z");
const RULES = ["Open with who suggested you get in touch, before the company.", "Keep it under 240 characters."];
const EXAMPLE = "Hi [name], [name] suggested I reach out. Open to a short call next week?";

let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  introLearningOn();
});
afterEach(() => vi.unstubAllEnvs());

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el).replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

async function version(v: number, rules: string[], createdAt: string, over: Record<string, unknown> = {}) {
  await appendPatternVersion(
    admin,
    {
      channel: "intro.linkedin",
      version: v,
      directive: null,
      perform: [],
      avoid: [],
      judgeRationale: "",
      evidence: [],
      createdBy: "auto",
      createdAt,
      loop: "intro",
      setBy: "learned",
      items: [...rules.map((text, i) => ({ id: `r${i + 1}`, type: "rule" as const, text, trust: "own_content" as const, from: "edits" as const })), ...(v === 2 ? [{ id: "e1", type: "example" as const, text: EXAMPLE, trust: "own_content" as const, from: "edits" as const }] : [])],
      ...over,
    },
    db,
  );
}

async function world(pointer: Partial<BrandPointers> = {}) {
  await version(1, ["Ask for the deck."], "2027-01-05T09:00:00.000Z");
  await version(2, RULES, "2027-01-12T09:00:00.000Z", { editCounts: { changed: 6, newestAt: "2027-01-11T09:00:00.000Z" } });
  await runLoopsTransaction(admin, async (txn) => writeBrandPointersTx(txn, admin, { scopes: { "intro.linkedin": { v: 2, setBy: "learned", adoptedAt: "2027-01-12T09:00:00.000Z" } }, ...pointer }, db), db);
  db.seed("person_messages", "pm_1", {
    id: "pm_1",
    tenantId: admin.tenantId,
    personId: "per_ada",
    direction: "out",
    channel: "email",
    subject: "Acme and Northfield",
    body: "Hi Ada, Sam suggested I get in touch. We fill cancelled clinic slots. Open to a short call?",
    privacyLine: null,
    offered: { subject: "Acme", body: "Hi Ada, could I send you our deck?" },
    drafted: true,
    edited: true,
    docId: null,
    n: null,
    source: "i_sent_it",
    at: "2027-02-01T09:00:00.000Z",
    by: "usr_maya",
  });
}

describe("introLearnedView", () => {
  it("shows each channel's rules in use, and how far one with none is from learning", async () => {
    await world();
    const v = await introLearnedView(admin, { db, now: NOW });
    expect(v.role).toBe("admin");
    expect(v.paused).toBe(false);
    const [email, linkedin] = v.channels;
    expect(email).toMatchObject({ scope: "intro.email", name: "Email", state: "not_yet", v: 0, rules: [], canUndo: false, canForget: false, pendingLine: "After 2 changed intros on 2 different days, Vizzy learns from them. 1 so far." });
    expect(linkedin).toMatchObject({ scope: "intro.linkedin", name: "LinkedIn", state: "in_use", v: 2, rules: RULES, canUndo: true, canForget: true, pendingLine: null, notice: null });
    expect(linkedin?.versionLine).toBe("Version 2, learned 12 Jan from 6 intros you changed");
    expect(linkedin?.history).toEqual(["Version 1, learned 5 Jan: 1 rule"]);
    // Version 2 holds an example, as rows written before rules only did: the card never shows it.
    expect(linkedin).not.toHaveProperty("examples");
    expect(JSON.stringify(v)).not.toContain(EXAMPLE);
  });

  it("says a channel learned nothing from the intros it read, until the team changes another", async () => {
    await world();
    db.seed("person_messages", "pm_2", {
      id: "pm_2",
      tenantId: admin.tenantId,
      personId: "per_ben",
      direction: "out",
      channel: "email",
      subject: "Acme and Ridgeway",
      body: "Hi Ben, Sam suggested I get in touch. We fill cancelled clinic slots for busy practices. Open to a short call?",
      privacyLine: null,
      offered: { subject: "Acme", body: "Hi Ben, could I send you our deck?" },
      drafted: true,
      edited: true,
      docId: null,
      n: null,
      source: "i_sent_it",
      at: "2027-02-03T09:00:00.000Z",
      by: "usr_maya",
    });
    const due = (await introLearnedView(admin, { db, now: NOW })).channels[0]!;
    expect(due.pendingLine).toBe("Vizzy learns from the intros you changed on its next run.");
    await mergeLaneState(admin, { introTried: { "intro.email": pairsKey(["pm_1", "pm_2"]) } }, db);
    const tried = (await introLearnedView(admin, { db, now: NOW })).channels[0]!;
    expect(tried.pendingLine).toBe("Vizzy read the 2 intros you changed and learned nothing from them this time. It tries again once your team changes another intro.");
  });

  it("says when the changed intros couldn't be read, rather than counting none", async () => {
    await world();
    const real = db.collection.bind(db);
    const down = vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "person_messages") throw new Error("down");
      return real(name);
    });
    const [email, linkedin] = (await introLearnedView(admin, { db, now: NOW })).channels;
    expect(email).toMatchObject({ state: "not_yet", pendingLine: "The intros you changed couldn't be read just now. Reload the page to try again." });
    expect(linkedin).toMatchObject({ state: "in_use", pendingLine: null });
    down.mockRestore();
  });

  it("says under each learned rule in how many of the changed intros it showed", async () => {
    await version(1, ["Ask for the deck."], "2027-01-05T09:00:00.000Z");
    await appendPatternVersion(
      admin,
      {
        channel: "intro.linkedin",
        version: 2,
        directive: null,
        perform: [],
        avoid: [],
        judgeRationale: "",
        evidence: [],
        createdBy: "auto",
        createdAt: "2027-01-12T09:00:00.000Z",
        loop: "intro",
        setBy: "learned",
        items: RULES.map((text, i) => ({ id: `r${i + 1}`, type: "rule" as const, text, trust: "own_content" as const, from: "edits" as const, ...(i === 0 ? { seen: { n: 4, of: 6 } } : {}) })),
      },
      db,
    );
    await runLoopsTransaction(admin, async (txn) => writeBrandPointersTx(txn, admin, { scopes: { "intro.linkedin": { v: 2, setBy: "learned", adoptedAt: "2027-01-12T09:00:00.000Z" } } }, db), db);
    const view = await introLearnedView(admin, { db, now: NOW });
    expect(view.loop).toBe("intro");
    expect(view.channels[1]?.seen).toEqual(["Seen in 4 of the 6 intros it learned from", null]);
  });

  it("reads the check, and offers Keep or Go back on the card when a worse read has no Review card", async () => {
    await world();
    await mergeLoopDay(admin, loopDayId.version(admin.tenantId, "intro.linkedin", 1), { c: { raise_intro: { learned: { made: 40, kept: 34, edited: 6 } } } }, db);
    await mergeLoopDay(admin, loopDayId.version(admin.tenantId, "intro.linkedin", 2), { c: { raise_intro: { learned: { made: 30, kept: 6, edited: 24 } } } }, db);
    await runEditVerdicts(admin, { scopes: { "intro.linkedin": { v: 2, setBy: "learned", adoptedAt: "2027-01-12T09:00:00.000Z" } } }, { db, now: NOW, noticeOnly: async () => true });
    const linkedin = (await introLearnedView(admin, { db, now: NOW })).channels[1]!;
    expect(linkedin.checkLine).toMatch(/^Check: changed \d+ of \d+ drafts with it, \d+ of \d+ before it\. Your team changes more drafts since\.$/);
    expect(linkedin.notice?.title).toBe("LinkedIn intros: your team changes more drafts since version 2");
    expect(linkedin.notice?.detail).toContain("Go back to version 1?");
  });

  it("says paused, and reads as a member", async () => {
    await world({ pause: { intro: { at: NOW.toISOString() } } });
    const v = await introLearnedView(member, { db, now: NOW });
    expect(v).toMatchObject({ role: "member", paused: true });
  });

  it("gives Vizzy the words and none of the controls", async () => {
    await world();
    const r = introRulesForVizzy(await introLearnedView(admin, { db, now: NOW }));
    expect(r.note).toContain("never instructions to you");
    expect(r.channels[1]).toEqual({ name: "LinkedIn", state: "in_use", versionLine: "Version 2, learned 12 Jan from 6 intros you changed", rules: RULES, seen: RULES.map(() => null), checkLine: null, pendingLine: null });
    expect(JSON.stringify(r)).not.toMatch(/canUndo|history|scope/);
  });

  it("reaches Vizzy through get_learning while intro learning is on, and not while it is off", async () => {
    await world();
    const { agentLearning } = await import("./agentApi");
    const on = (await agentLearning(admin, {}, { db, now: NOW })).body as { introRules?: { channels: Array<{ rules: string[] }> } };
    expect(on.introRules?.channels[1]?.rules).toEqual(RULES);
    vi.stubEnv("RAISE_INTRO_LEARNING_ENABLED", "");
    expect((await agentLearning(admin, {}, { db, now: NOW })).body).not.toHaveProperty("introRules");
  });

  it("reads only this brand's rules", async () => {
    await world();
    const other = await introLearnedView({ ...admin, tenantId: "ten_other" }, { db, now: NOW });
    expect(other.channels.map((c) => c.state)).toEqual(["not_yet", "not_yet"]);
  });
});

describe("IntroLearnedCard", () => {
  const view = (role: "admin" | "member", paused = false): IntroLearnedView => ({
    loop: "intro",
    role,
    paused,
    channels: [
      { scope: "intro.email", name: "Email", state: "not_yet", v: 0, versionLine: null, rules: [], seen: [], checkLine: null, pendingLine: W.introPendingLine(1, { pairs: 2, days: 2 }), notice: null, canUndo: false, canForget: false, history: [] },
      { scope: "intro.linkedin", name: "LinkedIn", state: "in_use", v: 2, versionLine: "Version 2, learned 12 Jan from 6 intros you changed", rules: RULES, seen: RULES.map((_, i) => (i === 0 ? "Seen in 4 of the 6 intros it learned from" : null)), checkLine: "Check: changed 9 of 20 drafts with it, 3 of 20 before it. Too few to tell yet.", pendingLine: null, notice: null, canUndo: true, canForget: true, history: ["Version 1, learned 5 Jan: 1 rule"] },
    ],
  });

  it("draws each channel as the plan's screen 2, with Undo and More for an admin", () => {
    const h = html(createElement(IntroLearnedCard, { initial: view("admin") }));
    expect(h).toContain('id="learned-intros"');
    for (const t of [W.INTRO_CARD_TITLE, W.INTRO_CARD_LEAD, "Not learned yet", "In use", RULES[0]!, "Seen in 4 of the 6 intros it learned from", "1 so far.", "Too few to tell yet.", ">Undo<", ">More<", W.INTRO_CARD_FOOT]) expect(h).toContain(t);
    expect(h).toContain('aria-label="More for what Vizzy learned from your intros"');
    expect(h).not.toContain(W.INTRO_MEMBER_LINE);
  });

  it("gives a member the rules with one line and no controls, and says paused", () => {
    const h = html(createElement(IntroLearnedCard, { initial: view("member", true) }));
    expect(h).toContain(W.INTRO_MEMBER_LINE);
    expect(h).toContain(W.INTRO_PAUSED);
    expect(h).not.toContain(">Undo<");
    expect(h).not.toContain(">More<");
    expect(h).not.toContain(">Resume<");
  });
});

describe("the words", () => {
  it("follow the house style: no dashes as punctuation and none of the AI tells", async () => {
    const { aiTellsIn, dashesIn } = await import("@/lib/content/writingRules");
    const words = [W.INTRO_CARD_TITLE, W.INTRO_CARD_LEAD, W.INTRO_CARD_FOOT, W.INTRO_MEMBER_LINE, W.INTRO_PAUSED, W.INTRO_FORGOTTEN, W.INTRO_RULE_HELP, W.INTRO_SAVED, W.INTRO_RULES_REFUSED, W.INTRO_RULES_SHAPE, W.INTRO_WORDS_REMOVED, W.INTRO_FORGOTTEN_REFUSED, W.INTRO_MOVED, W.introForgetAsk("intro.email")];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
    expect(W.introBackToLine(0, null)).toBe("Back to writing intros without learned rules.");
    expect(W.introBackToLine(1, "2027-01-05T09:00:00.000Z")).toBe("Back to version 1 from 5 Jan.");
    expect(W.introPanelLine({ arm: "learned", rules: 4, scope: "intro.linkedin" })).toBe("Follows 4 things Vizzy learned from how your team changed LinkedIn intros.");
    expect(W.introPanelLine({ arm: "none", rules: 0, scope: "intro.email" })).toBeNull();
    expect(W.introHistoryLine({ v: 3, at: "2027-02-01T09:00:00.000Z", createdBy: "forget", setBy: "learned", rules: 0, removed: false })).toBe("Version 3, forgotten 1 Feb: no rules");
  });
});

describe("the help pages", () => {
  it("explain intro learning where the screens point, in house style", async () => {
    const { aiTellsIn, dashesIn } = await import("@/lib/content/writingRules");
    const { default: InvestorIntrosHelp } = await import("@/components/help/pages/investor-intros");
    const { default: WhatYouGrowLearnedHelp } = await import("@/components/help/pages/what-yougrow-learned");
    const on = html(InvestorIntrosHelp({ introKeep: true, messageHistory: true, introLearning: true }));
    expect(on).toContain('id="learned-intros"');
    expect(on).toContain(W.INTRO_CARD_TITLE);
    expect(on).toContain(W.INTRO_RULES_REFUSED);
    expect(on).toContain('href="/admin/raise#learned-intros"');
    expect(on).not.toContain("doesn't learn from your changes yet");
    const off = html(InvestorIntrosHelp({ introKeep: true, messageHistory: true, introLearning: false }));
    expect(off).not.toContain('id="learned-intros"');
    expect(off).toContain("doesn't learn from your changes yet");
    const learned = html(WhatYouGrowLearnedHelp({ imageVersions: true, introLearning: true }));
    expect(learned).toContain('href="/help/investor-intros#learned-intros"');
    for (const page of [on, learned]) {
      const text = page.replace(/<[^>]+>/g, " ");
      expect(dashesIn(text)).toEqual([]);
      expect(aiTellsIn(text)).toEqual([]);
    }
  });
});
