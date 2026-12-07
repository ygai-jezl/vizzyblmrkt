import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { createRaiseDoc } from "@/lib/raise/docs/store";
import { block, preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { fitNote, introProblem, introRequest, plainIntro, type IntroFacts } from "./intro";
import { introContext } from "./introContext";
import { reasonsOn } from "./testing/env";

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
    expect(introProblem({ subject: "Acme", body: "Hi Jo — quick one." }, FACTS)).toBe("dashes");
    expect(introProblem({ subject: "Acme", body: "We unlock scheduling." }, FACTS)).toBe("ai_tells");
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
