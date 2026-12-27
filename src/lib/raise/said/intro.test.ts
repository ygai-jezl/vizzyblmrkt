import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { setFieldValues } from "@/lib/audience/fields";
import { copyRaiseDoc, createRaiseDoc } from "@/lib/raise/docs/store";
import { block, preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { fitNote, introProblem, introRequest, plainIntro, type IntroFacts } from "./intro";
import { introContext } from "./introContext";
import { runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import { appendPatternVersion } from "@/lib/tenant/patternVersions";
import { isHeldBack } from "@/lib/loops/read";
import { introLearningOn, reasonsOn } from "./testing/env";

/** An intro to one investor (decisions 2 to 4): facts only, checked by code, never sent by YouGrow. */

const FACTS: IntroFacts = {
  brand: "Acme",
  firstName: "Jo",
  firm: "Meadow Seed Fund",
  routeIn: "",
  fund: ["Invests at: Seed, Series A", "Sectors: Health"],
  deckTitle: "Acme seed deck",
  cover: "Scheduling for clinics",
  numbers: ["Clinics using it: 188 (last 14 days)"],
};

describe("intro checks", () => {
  it("allow a figure from the deck, and refuse one the model made up, terms, dashes and AI tells", () => {
    expect(introProblem({ subject: "Acme", body: "Hi Jo, 188 clinics use it." }, FACTS)).toBeNull();
    expect(introProblem({ subject: "Acme", body: "Hi Jo, 500 clinics use it." }, FACTS)).toBe("figure");
    expect(introProblem({ subject: "Acme", body: "We're raising on a SAFE with a valuation cap." }, FACTS)).toBe("terms");
    expect(introProblem({ subject: "Acme", body: "Hi Jo \u2014 quick one." }, FACTS)).toBe("dashes");
    expect(introProblem({ subject: "Acme", body: "We unlock scheduling." }, FACTS)).toBe("ai_tells");
  });

  it("match each figure exactly: a part of a deck number, a date or a scaled number the deck never said is refused", () => {
    const facts: IntroFacts = { ...FACTS, numbers: ["Clinics active: 4,310 (12 weeks to 26 Nov)", "Monthly recurring revenue: £14,200 a month"] };
    for (const body of ["We now serve 310 clinics.", "We have 1,420 paying clinics.", "Revenue is £1,420 a month.", "We closed 43 hospitals.", "We are raising 2 million.", "We grew 26 times since launch.", "Revenue is $14,200 a month."]) {
      expect(introProblem({ subject: "Acme", body }, facts), body).toBe("figure");
    }
    for (const body of ["4,310 clinics use it.", "Revenue is £14,200 a month.", "Revenue is 14,200 a month.", "4,310 clinics in the 12 weeks to 26 Nov.", "Could we find 20 minutes for a call?"]) {
      expect(introProblem({ subject: "Acme", body }, facts), body).toBeNull();
    }
    expect(introProblem({ subject: "Acme", body: "We raised £1.2 million." }, { ...facts, numbers: ["Raised so far: £1.2m"] })).toBeNull();
  });

  describe("each figure, against a deck of 4,310, £14.2k, 92%, £1.5m and 3x and a fund's £250k", () => {
    const facts: IntroFacts = {
      ...FACTS,
      fund: ["Cheque size: £250k to £1m", "Recent investments: Brightpath (2024)"],
      numbers: ["Clinics active: 4,310 (12 weeks to 26 Nov)", "Monthly recurring revenue: £14.2k a month", "Retention: 92% (12 months to Nov 2026)", "Raising: £1.5m", "Growth: 3x"],
    };
    const allowed = [
      "4,310 clinics use it.",
      "4310 clinics.",
      "MRR is £14.2k.",
      "MRR is £14,200.",
      "MRR is £14.20k.",
      "MRR is £14.2 thousand.",
      "MRR is 14.2k.",
      "Retention is 92%.",
      "Retention is 92 percent.",
      "We are raising £1.5m.",
      "We are raising £1.5 million.",
      "We are raising £1.5M.",
      "We grew 3x.",
      "We grew 3X.",
      "You write cheques from £250k.",
      "You backed Brightpath in 2024.",
      "In the 12 weeks to 26 Nov.",
      "As of November 2026.",
      "We started in May 2025, and 4,310 clinics use it.",
      "Could we find 20 minutes for a call?",
      "Would a 15 minute call work?",
      "We launched in Q3.",
      "We are the 1st clinic tool.",
    ];
    const refused = [
      // B: minutes only for a call, and no bare d/d dates.
      "Clinics save 45 minutes a day with Acme.",
      "It cuts admin by 90 mins per shift.",
      "9/10 clinics renew.",
      "3/4 of clinics renew.",
      "Support is 24/7.",
      // C: a part of a suffixed figure.
      "We signed 14 new clinics last month.",
      "Each booking costs £14.",
      "We have £1 of debt.",
      // D: "may" is not May.
      "Another 30 may sign next quarter.",
      // E: a year only where it reads as one.
      "We now serve 2000 clinics.",
      "Another 2025 may sign next year.",
      // Figures the deck never said.
      "Retention is 92.5%.",
      "We are raising £15m.",
      "We are raising $1.5m.",
      "MRR is €14.2k.",
      "We grew 3 times.",
      "4.3k clinics use it.",
    ];
    for (const body of allowed) it(`allows "${body}"`, () => expect(introProblem({ subject: "Acme", body }, facts)).toBeNull());
    for (const body of refused) it(`refuses "${body}"`, () => expect(introProblem({ subject: "Acme", body }, facts)).toBe("figure"));
  });

  it("write a plain draft from the facts, and ask the introducer when Route in names someone", () => {
    expect(plainIntro(FACTS, "email").body).toBe("Hi Jo,\n\nI'm building Acme: Scheduling for clinics. Could I send you our deck, or find 20 minutes for a call?");
    expect(plainIntro({ ...FACTS, routeIn: "Sam Rivera" }, "email").subject).toBe("Could you introduce me to Meadow Seed Fund?");
  });

  it("cut a LinkedIn note at a sentence so it fits with the privacy line", () => {
    const long = `${"A short sentence here. ".repeat(20)}`;
    const note = fitNote(long, "x".repeat(100));
    expect(note.length).toBeLessThanOrEqual(198);
    expect(note.endsWith(".")).toBe(true);
  });
});

const NOW = new Date("2026-12-07T10:00:00.000Z");
let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  reasonsOn();
});
afterEach(() => vi.unstubAllEnvs());

async function world() {
  const w = await boardWorld(db);
  const slides = preSeedSlides().map((s) => (s.section === "traction" ? { ...s, blocks: [block({ id: "mb_clinic01", name: "Clinics using it", value: 188, display: "188", periodWords: "last 14 days" })] } : s));
  const made = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Acme seed deck", slides, sources: [], outline: "investor_seed", by: "vizzy", note: "First draft by Vizzy." }, { db });
  if (!made.ok) throw new Error(made.error);
  const deps = { db, now: () => NOW, loadTenant: async () => ({ tenantName: "Acme" }) as never, granted: async () => true, limited: async () => false, fund: async () => FACTS.fund };
  return { w, docId: made.value.id, deps };
}

describe("introRequest", () => {
  it("drafts an email from the model when it passes the checks, with the privacy line added by code", async () => {
    const { w, docId, deps } = await world();
    const jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "research", firm: "Meadow Seed Fund" });
    db.seed("contacts", jo, { ...(db.raw("contacts", jo) as object), companyId: "co_0123456789abcdef" });
    const generate = vi.fn(async (prompt: string) => {
      expect(prompt).toContain("Clinics using it: 188");
      expect(prompt).toContain("Sectors: Health");
      return JSON.stringify({ subject: "Acme and Meadow", body: "Hi Jo, 188 clinics use Acme. Could I send you our deck?" });
    });
    const r = await introRequest(w.ctx, { personId: jo, docId, channel: "email" }, { ...deps, generate: generate as never });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ subject: "Acme and Meadow", body: "Hi Jo, 188 clinics use Acme. Could I send you our deck?", to: "jo@example.com", drafted: true });
    expect((r.body as { privacyLine: string }).privacyLine).toContain("If you'd rather not hear from");
  });

  it("says where their details came from: a list for someone pasted, the search for an investor for someone typed in at a firm", async () => {
    const { w, docId, deps } = await world();
    const line = async (addedBy: Record<string, string>) => {
      const id = await w.add({ email: `${addedBy.via}@example.com`, first: "Jo", stage: "research" });
      db.seed("contacts", id, { ...(db.raw("contacts", id) as object), addedBy: { kind: "member", id: "u_admin", at: NOW.toISOString(), ...addedBy } });
      const r = await introRequest(w.ctx, { personId: id, docId, channel: "email" }, { ...deps, generate: (async () => null) as never });
      return [(r.body as { privacyLine: string }).privacyLine, (await introContext(w.ctx, id, deps))!.fromPaste];
    };
    const rest = "If you'd rather not hear from Acme, just say so and I won't contact you again.";
    expect(await line({ via: "paste", source: "An investor directory" })).toEqual([`I found your details in a list of investors. ${rest}`, true]);
    expect(await line({ via: "form", source: "Fund Finder on 1 Dec 2026" })).toEqual([`I found your details while looking for investors. ${rest}`, true]);
    // Typed in with no firm found: the line is there to add, and isn't ticked.
    expect(await line({ via: "form" })).toEqual([`I found your details in a list of investors. ${rest}`, false]);
  });

  it("falls back to the plain draft when the model writes a figure of its own", async () => {
    const { w, docId, deps } = await world();
    const jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "research" });
    const generate = async () => JSON.stringify({ subject: "Acme", body: "Hi Jo, 9,000 clinics love it." });
    const r = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps, generate: generate as never });
    expect(r.body).toMatchObject({ drafted: false, privacyLine: null });
    expect((r.body as { body: string }).body).not.toContain("9,000");
  });

  it("never emails someone with only a LinkedIn profile, and refuses bad input, no plan and other brands' people", async () => {
    const { w, docId, deps } = await world();
    const pat = await w.add({ email: "pat@example.com", stage: "research" });
    db.seed("contacts", pat, { ...(db.raw("contacts", pat) as object), email: null, linkedin: "https://www.linkedin.com/in/pat-example" });
    expect((await introRequest(w.ctx, { personId: pat, channel: "email" }, deps)).body).toEqual({ error: "no_email" });
    const li = await introRequest(w.ctx, { personId: pat, docId, channel: "linkedin" }, { ...deps, generate: (async () => null) as never });
    expect(li.body).toMatchObject({ profile: "https://www.linkedin.com/in/pat-example", to: null, subject: "" });
    expect((await introRequest(w.ctx, { personId: "x", channel: "email" }, deps)).status).toBe(400);
    expect((await introRequest(w.ctx, { personId: pat, channel: "linkedin" }, { ...deps, granted: async () => false })).status).toBe(403);
    expect((await introRequest({ ...w.ctx, tenantId: "ten_b" }, { personId: pat, channel: "linkedin" }, deps)).status).toBe(404);
  });
});

describe("introRequest, keeping intros", () => {
  it("keeps the words offered as the person's draft with RAISE_INTRO_KEEP_ENABLED, and nothing without it", async () => {
    const { w, docId, deps } = await world();
    const jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "research" });
    const generate = async () => JSON.stringify({ subject: "Acme and Meadow", body: "Hi Jo, 188 clinics use Acme." });
    const off = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps, generate: generate as never });
    expect(off.body).not.toHaveProperty("kept");
    expect((db.raw("contacts", jo) as { raiseIntro?: unknown }).raiseIntro).toBeUndefined();
    vi.stubEnv("RAISE_INTRO_KEEP_ENABLED", "true");
    const on = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps, generate: generate as never });
    expect(on.body).toMatchObject({ kept: true });
    expect((db.raw("contacts", jo) as { raiseIntro?: unknown }).raiseIntro).toMatchObject({
      draft: { channel: "email", subject: "Acme and Meadow", body: "Hi Jo, 188 clinics use Acme.", privacyLine: null, offered: { subject: "Acme and Meadow", body: "Hi Jo, 188 clinics use Acme." }, drafted: true, warm: null, at: NOW.toISOString() },
    });
  });
});

describe("a warm intro, when Route in names someone", () => {
  it("is written to the introducer: no investor profile or address, no privacy line, and email works for a LinkedIn only investor", async () => {
    vi.stubEnv("RAISE_INTRO_KEEP_ENABLED", "true");
    const { w, docId, deps } = await world();
    const pat = await w.add({ email: "pat@example.com", first: "Pat", stage: "research", firm: "Meadow Seed Fund" });
    db.seed("contacts", pat, { ...(db.raw("contacts", pat) as object), email: null, linkedin: "https://www.linkedin.com/in/pat-example" });
    const routeKey = w.rf.byPreset["raise.route_in"]!.key;
    expect((await setFieldValues(w.ctx, { object: "person", recordId: pat, changes: { [routeKey]: "Sam Rivera" }, by: { type: "member", id: "u_admin" }, source: "editor" }, { db })).ok).toBe(true);
    const plain = { ...deps, generate: (async () => null) as never };
    const li = await introRequest(w.ctx, { personId: pat, docId, channel: "linkedin" }, plain);
    expect(li.body).toMatchObject({ profile: null, to: null, privacyLine: null, warm: "Sam Rivera" });
    const email = await introRequest(w.ctx, { personId: pat, docId, channel: "email" }, plain);
    expect(email.status).toBe(200);
    expect(email.body).toMatchObject({ to: null, privacyLine: null, warm: "Sam Rivera", subject: "Could you introduce me to Meadow Seed Fund?" });
    // The kept draft says so too, for when Route in has changed.
    expect((db.raw("contacts", pat) as { raiseIntro?: unknown }).raiseIntro).toMatchObject({ draft: { channel: "email", warm: "Sam Rivera" } });
  });
});

describe("someone whose Firm names another firm than their company in Companies, as after they move", () => {
  /** Jo is linked to Teal Ventures, and their Firm says `firm`. */
  async function linkedToTeal(firm: string | undefined) {
    const { w, docId, deps } = await world();
    const teal = deterministicCompanyId("ten_a", "tealventures.example");
    db.seed("companies", teal, { tenantId: "ten_a", domain: "tealventures.example", name: "Teal Ventures" });
    const jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "research", ...(firm ? { firm } : {}) });
    db.seed("contacts", jo, { ...(db.raw("contacts", jo) as object), companyId: teal });
    return { w, docId, deps, jo, teal };
  }
  const promptFor = async (firm: string | undefined) => {
    const { w, docId, deps, jo } = await linkedToTeal(firm);
    let prompt = "";
    const generate = async (p: string) => ((prompt = p), JSON.stringify({ subject: "Acme", body: "Hi Jo, 188 clinics use Acme." }));
    const r = await introRequest(w.ctx, { personId: jo, docId, channel: "email" }, { ...deps, generate: generate as never });
    expect(r.status).toBe(200);
    return prompt;
  };

  it("drafts with nothing about the firm they left", async () => {
    const prompt = await promptFor("Northlight Partners");
    expect(prompt).toContain("Northlight Partners");
    expect(prompt).not.toContain("Sectors: Health");
    expect(prompt).not.toContain("Teal");
  });

  it("drafts with the firm's facts when their Firm is its name another way, or empty", async () => {
    for (const firm of ["Teal VC", undefined]) expect(await promptFor(firm), String(firm)).toContain("Sectors: Health");
  });

  it("drafts with no facts when their company can't be read, rather than ones that may be another firm's", async () => {
    const { w, docId, deps, jo } = await linkedToTeal("Northlight Partners");
    const get = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "companies") throw new Error("unavailable");
      return get(name);
    });
    const fund = vi.fn(async () => FACTS.fund);
    expect((await introRequest(w.ctx, { personId: jo, docId, channel: "email" }, { ...deps, fund, generate: (async () => null) as never })).status).toBe(200);
    expect(fund).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("names a company with no name of its own by its web address", async () => {
    const { w, deps, jo, teal } = await linkedToTeal("Northlight Partners");
    db.seed("companies", teal, { ...(db.raw("companies", teal) as object), name: null });
    expect(await introContext(w.ctx, jo, deps)).toMatchObject({ company: null, otherCompany: { shown: "tealventures.example", named: "tealventures" } });
  });

  it("gives the panel their Firm, no company to make a deck for, and that Firm's own deck first", async () => {
    const { w, docId, deps, jo, teal } = await linkedToTeal("Northlight Partners");
    for (const fund of ["Teal Ventures", "Northlight Partners"]) expect((await copyRaiseDoc(w.ctx, docId, { fund, look: "brand", by: "u_admin" }, deps)).ok).toBe(true);
    const c = (await introContext(w.ctx, jo, deps))!;
    expect(c).toMatchObject({ firm: "Northlight Partners", company: null, otherCompany: { shown: "Teal Ventures", named: "Teal Ventures" } });
    expect(c.decks.map((d) => d.fund)).toEqual(["Northlight Partners", null, "Teal Ventures"]);
    // Back at the firm they're linked to: today's panel.
    await setFieldValues(w.ctx, { object: "person", recordId: jo, changes: { [w.ids.firm]: "Teal Ventures" }, by: { type: "member", id: "u_admin" }, source: "editor" }, { db });
    const back = (await introContext(w.ctx, jo, deps))!;
    expect(back).toMatchObject({ company: { id: teal, name: "Teal Ventures" }, otherCompany: null });
    expect(back.decks[0]!.fund).toBe("Teal Ventures");
  });
});

describe("introContext", () => {
  it("says how they can be reached, their deck choices and whether they came from a paste", async () => {
    const { w, deps } = await world();
    const jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "research", firm: "Meadow Seed Fund" });
    const c = (await introContext(w.ctx, jo, deps))!;
    expect(c).toMatchObject({ firstName: "Jo", email: "jo@example.com", profile: null, fromPaste: false, firm: "Meadow Seed Fund", setUp: true, onBoard: true, canMakeDeck: true });
    expect(c.decks).toEqual([expect.objectContaining({ title: "Acme seed deck", version: 1, fund: null })]);
    expect(await introContext({ ...w.ctx, tenantId: "ten_b" }, jo, deps)).toBeNull();
  });
});

describe("an intro with what was learned from the team's edits (RAISE_INTRO_LEARNING_ENABLED)", () => {
  const RULE = "Keep it to two short sentences and ask about a short call.";

  async function emailRules(ctx: Parameters<typeof appendPatternVersion>[0]) {
    await appendPatternVersion(
      ctx,
      { channel: "intro.email", version: 1, directive: null, perform: [], avoid: [], judgeRationale: "", evidence: [], createdBy: "auto", createdAt: NOW.toISOString(), loop: "intro", setBy: "learned", items: [{ id: "r1", type: "rule", text: RULE, trust: "own_content", from: "edits" }] },
      db,
    );
    await runLoopsTransaction(ctx, async (txn) => writeBrandPointersTx(txn, ctx, { scopes: { "intro.email": { v: 1, setBy: "learned", adoptedAt: NOW.toISOString() } } }, db), db);
  }

  it("puts the channel's rules in the prompt, stamps the kept draft learned, and keeps the draft under the id the holdback read", async () => {
    introLearningOn();
    const { w, docId, deps } = await world();
    await emailRules(w.ctx);
    const jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "research" });
    const prompts: string[] = [];
    const generate = async (prompt: string) => {
      prompts.push(prompt);
      return JSON.stringify({ subject: "Acme", body: "Hi Jo, 188 clinics use Acme. Could I send you our deck?" });
    };
    // One draft written with the rules and one held back (about 1 in 20 is, by the draft's id).
    const idFor = (held: boolean) => {
      for (let i = 0; ; i++) {
        const id = `ind_${String(i).padStart(20, "0")}`;
        if (isHeldBack("intro.email", id) === held) return id;
      }
    };
    for (const held of [false, true]) {
      const id = idFor(held);
      const r = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps, generate: generate as never, newId: () => id });
      expect((r.body as { draftId: string }).draftId).toBe(id);
      // The panel's line: followed the rules, or held back.
      expect((r.body as { learned: unknown }).learned).toEqual({ scope: "intro.email", arm: held ? "holdback" : "learned", rules: held ? 0 : 1 });
      const draft = (db.raw("contacts", jo) as { raiseIntro: { draft: { id: string; made: { arm: string } } } }).raiseIntro.draft;
      expect(draft.id).toBe(id);
      expect(draft.made).toMatchObject({ scope: "intro.email", v: 1, arm: held ? "holdback" : "learned" });
      const prompt = prompts[prompts.length - 1]!;
      if (held) expect(prompt).not.toContain("<team_style>");
      else {
        expect(prompt).toContain("<team_style>");
        expect(prompt).toContain(RULE);
      }
    }
  });

  it("with the switch off, writes the prompt as before, with no team style", async () => {
    reasonsOn(["RAISE_INTRO_KEEP_ENABLED", "RAISE_MESSAGE_HISTORY_ENABLED", "LOOPS_ENABLED"]);
    const { w, docId, deps } = await world();
    await emailRules(w.ctx);
    const jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "research" });
    let prompt = "";
    const generate = async (p: string) => {
      prompt = p;
      return JSON.stringify({ subject: "Acme", body: "Hi Jo, could I send you our deck?" });
    };
    const r = await introRequest(w.ctx, { personId: jo, docId, channel: "email", privacy: false }, { ...deps, generate: generate as never });
    expect(r.body).not.toHaveProperty("learned");
    expect(prompt).not.toContain("team_style");
    expect(prompt).not.toContain(RULE);
    const draft = (db.raw("contacts", jo) as { raiseIntro: { draft: { made: unknown } } }).raiseIntro.draft;
    expect(draft.made).toMatchObject({ kind: "raise_intro", scope: "intro.email", v: 0, arm: "none" });
  });
});
