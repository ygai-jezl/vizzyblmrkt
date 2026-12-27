import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { forTenant } from "@/lib/tenant";
import { agentPersonFields } from "@/lib/audience/agentFields";
import { createRaiseDoc, saveRaiseVersion } from "@/lib/raise/docs/store";
import { block, preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { boardWorld, type BoardPerson } from "@/lib/raise/pipeline/testing/world";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { FOLLOW_UP_LINKEDIN_MAX } from "./followUp";
import { introRequest } from "./intro";
import { introContext } from "./introContext";
import { readChangedIntros } from "./introPairs";
import { keptOf } from "./kept";
import { LINKEDIN_NOTE_MAX } from "./links";
import { readMessages } from "./messages";
import { sentRequest } from "./sent";
import { reasonsOn } from "./testing/env";

/** Follow-ups drafted for you (RAISE_FOLLOWUP_DRAFTS_ENABLED), from I sent it to the draft. Made-up people only. */

const SENT_AT = new Date("2026-12-01T10:00:00.000Z");
const NOW = new Date("2026-12-16T10:00:00.000Z");
const ON = ["RAISE_INTRO_KEEP_ENABLED", "RAISE_MESSAGE_HISTORY_ENABLED", "RAISE_STALE_INTROS_ENABLED", "RAISE_FOLLOWUP_DRAFTS_ENABLED"];
const FIRST = "Hi Jo, 1,100 people are waiting for Acme. Could I send you our deck?";
const PROFILE = "https://www.linkedin.com/in/jo-example";
let db: FakeFirestore;
beforeEach(() => {
  __resetRateLimitState();
  db = new FakeFirestore();
  reasonsOn(ON);
});
afterEach(() => vi.unstubAllEnvs());

const slides = (display: string | null) =>
  preSeedSlides().map((s) => (s.section === "traction" && display ? { ...s, blocks: [block({ id: "mb_waitlist", name: "People on the waitlist", value: 1100, display, periodWords: "last 12 weeks" })] } : s));

async function world(person: Partial<BoardPerson> = {}) {
  const w = await boardWorld(db);
  const made = await createRaiseDoc(w.ctx, { audience: "investor", stage: "pre_seed", title: "Acme seed deck", outline: "investor_pre_seed", slides: slides("1,100"), sources: [], by: "u_admin", note: "First draft." }, { db });
  if (!made.ok) throw new Error(made.error);
  const docId = made.value.id;
  let base = made.value.version;
  const jo = await w.add({ email: "jo@example.com", first: "Jo", last: "Okafor", firm: "Meadow Seed Fund", stage: "research", ...person });
  await forTenant(w.ctx, db).contacts.claim(jo, () => ({ linkedin: PROFILE }) as never);
  const deps = (now = NOW) => ({ db, now: () => now, loadTenant: async () => ({ tenantName: "Acme", timeZone: "Europe/London" }) as never, granted: async () => true, limited: async () => false, fund: async () => [] });
  const send = async (channel: "email" | "linkedin" = "email", body = FIRST, now = SENT_AT, privacyLine: string | null = null) => {
    const r = await sentRequest(w.ctx, { personId: jo, docId, channel, subject: channel === "email" ? "Acme" : "", body, privacyLine }, deps(now));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  };
  const deck = async (display: string | null) => {
    const r = await saveRaiseVersion(w.ctx, docId, { baseVersion: base, slides: slides(display), by: "u_admin" }, { db });
    if (!r.ok) throw new Error(r.error);
    base = r.value.doc.version;
  };
  /** One follow-up asked for: what the prompt said, and what came back. */
  const follow = async (o: { body?: string | null; news?: string; channel?: "email" | "linkedin"; privacy?: boolean } = {}) => {
    const prompts: string[] = [];
    const generate = (async (p: string) => {
      prompts.push(p);
      return o.body === null ? null : JSON.stringify({ subject: "Following up from Acme", body: o.body ?? "Hi Jo, I wrote on 1 December about Acme. Would a short call be useful?" });
    }) as never;
    const r = await introRequest(w.ctx, { personId: jo, docId, channel: o.channel ?? "email", privacy: o.privacy ?? false, followUp: true, ...(o.news === undefined ? {} : { news: o.news }) }, { ...deps(), generate });
    return { status: r.status, prompt: prompts[0] ?? "", body: r.body as { error?: string; subject: string; body: string; drafted: boolean; followUp?: true; draftId: string; privacyLine: string | null; learned?: unknown } };
  };
  const kept = async () => keptOf(await forTenant(w.ctx, db).contacts.getById(jo)).draft;
  const credits = () => JSON.stringify([...db.dump("usage_months"), ...db.dump("ai_usage")]);
  return { w, jo, docId, deps, send, deck, follow, kept, credits };
}

describe("a follow-up", () => {
  it("is refused with its switch off, with nothing sent, with too much news, and for another brand's person", async () => {
    const { w, jo, docId, deps, send, follow } = await world();
    expect([(await follow()).status, (await follow()).body.error]).toEqual([409, "nothing_sent"]);
    await send();
    vi.stubEnv("RAISE_FOLLOWUP_DRAFTS_ENABLED", "false");
    expect((await follow()).status).toBe(404);
    vi.stubEnv("RAISE_FOLLOWUP_DRAFTS_ENABLED", "true");
    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "false");
    expect((await follow()).status).toBe(404);
    vi.stubEnv("RAISE_MESSAGE_HISTORY_ENABLED", "true");
    const other = await introRequest({ ...w.ctx, tenantId: "ten_other" }, { personId: jo, docId, channel: "email", followUp: true }, deps());
    expect(other.status).toBe(404);
    expect((await introRequest(w.ctx, { personId: jo, channel: "email", followUp: true, news: "x".repeat(301) }, deps())).status).toBe(400);
  });

  it("is refused while Route in names someone: nothing says who the last message went to", async () => {
    const { w, jo, send, follow } = await world();
    await send();
    await forTenant(w.ctx, db).contacts.claim(jo, (c) => ({ fields: { ...c.fields, [w.rf.byPreset["raise.route_in"]!.key]: "Sam Rivera" } }) as never);
    const r = await follow();
    expect([r.status, r.body.error]).toEqual([409, "follow_up_route"]);
  });

  it("is written from what went before, the day, the news and what changed on the deck since", async () => {
    const { send, deck, follow } = await world();
    await send();
    await deck("1,240");
    const r = await follow({ news: "Two shops started  a trial.", body: "Hi Jo, I wrote on 1 December about Acme. Two shops have started a trial since, and 1,240 people are waiting now. Would a short call be useful?" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ drafted: true, followUp: true, subject: "Following up from Acme" });
    for (const part of [FIRST, "1 December", "Two shops started a trial.", "People on the waitlist: 1,240 now, 1,100 then", "This is the first follow-up", "an email in reply to the founder's own earlier one"]) expect(r.prompt).toContain(part);
  });

  it("makes it easy to say no from the second on, and is given the first message and the last", async () => {
    const { send, follow } = await world();
    await send();
    await send("email", "Hi Jo, a short nudge about Acme.", new Date("2026-12-08T10:00:00.000Z"));
    const r = await follow();
    for (const part of [FIRST, "Hi Jo, a short nudge about Acme.", "8 December", "They have had 2 messages"]) expect(r.prompt).toContain(part);
    expect(r.prompt).not.toContain("This is the first follow-up");
  });

  it("is a short plain one, at no cost, when the answer has a figure from nowhere, words on terms, or never came", async () => {
    const { send, deck, follow, credits } = await world();
    await send();
    const before = credits();
    for (const body of ["Hi Jo, 9,000 people are waiting now.", "Hi Jo, we're raising on a SAFE with a valuation cap.", null]) {
      const r = await follow({ body });
      expect(r.body).toMatchObject({ drafted: false, followUp: true, body: "Hi Jo,\n\nI wrote on 1 December about Acme. Would a short call be useful?" });
    }
    expect(credits()).toBe(before);
    // With something new it says it: the news first, else a number that changed.
    await deck("1,240");
    expect((await follow({ body: null })).body.body).toContain("People on the waitlist: 1,240 now, 1,100 then.");
    const plain = (await follow({ body: null, news: "Two shops started a trial" })).body;
    expect(plain.body).toBe("Hi Jo,\n\nI wrote on 1 December about Acme. Two shops started a trial. Would a short call be useful?");
    expect([...dashesIn(plain.body), ...aiTellsIn(plain.body)]).toEqual([]);
  });

  it("says no number changed when it didn't, when it is new on the deck, or when the version that went isn't kept", async () => {
    const { docId, send, deck, follow } = await world();
    await send();
    expect((await follow()).prompt).toMatch(/changed since the last message:\n\(none\)/);
    // A number the deck that went never had is new, not changed.
    await deck(null);
    await send("email", FIRST, new Date("2026-12-08T10:00:00.000Z"));
    await deck("1,240");
    expect((await follow()).prompt).toMatch(/changed since the last message:\n\(none\)/);
    await send("email", FIRST, new Date("2026-12-09T10:00:00.000Z"));
    await deck("1,390");
    expect((await follow()).prompt).toContain("1,390 now, 1,240 then");
    const raw = db.raw("raise_docs", docId) as { versions: Array<{ n: number }> };
    db.seed("raise_docs", docId, { ...raw, versions: raw.versions.slice(-1) });
    const r = await follow();
    expect(r.status).toBe(200);
    expect(r.prompt).toMatch(/changed since the last message:\n\(none\)/);
  });

  it("keeps the numbers it was given, so one the deck changes later is pointed out", async () => {
    const { w, jo, docId, send, deck, follow, kept } = await world();
    await send();
    await deck("1,240");
    await follow({ body: "Hi Jo, 1,240 people are waiting for Acme now. Would a short call be useful?" });
    expect(await kept()).toMatchObject({ followUp: true, numbersFrom: { docId, numbers: [{ id: "mb_waitlist", display: "1,240" }] } });
    await deck("1,390");
    const { intro, note } = (await agentPersonFields(w.ctx, jo, db)).body as { note: string; intro: { draft: Record<string, unknown> } };
    expect(intro.draft).toMatchObject({ followUp: true, oldNumbers: [{ draftSays: "1,240", deckSays: "1,390" }] });
    expect(note).toContain("followUp true on the draft");
  });
});

describe("a LinkedIn follow-up", () => {
  const LONG = `Hi Jo, ${"I wrote about Acme and would love your view. ".repeat(10)}`;

  it("is a message, longer than a connection note, once something went to them there", async () => {
    const { send, follow } = await world();
    await send("linkedin", FIRST);
    const r = await follow({ channel: "linkedin", body: LONG });
    expect(r.prompt).toContain("who has accepted the founder's request");
    expect(r.body.body.length).toBeGreaterThan(LINKEDIN_NOTE_MAX);
    expect(r.body.body.length).toBeLessThanOrEqual(FOLLOW_UP_LINKEDIN_MAX);
    expect(r.body.subject).toBe("");
  });

  it("is a connection note, held to its limit with the privacy line, when they have only been emailed", async () => {
    const { send, follow } = await world();
    await send();
    const r = await follow({ channel: "linkedin", body: LONG, privacy: true });
    expect(r.prompt).toContain("a note with a LinkedIn connection request");
    expect(r.body.body.length + r.body.privacyLine!.length + 2).toBeLessThanOrEqual(LINKEDIN_NOTE_MAX);
  });

  it("is an email to someone only written to on LinkedIn, not a reply", async () => {
    const { send, follow } = await world();
    await send("linkedin");
    const { prompt } = await follow();
    expect(prompt).toContain("only written to on LinkedIn");
    expect(prompt).not.toContain("in reply to the founder's own earlier one");
  });
});

describe("a follow-up that was sent", () => {
  it("is kept as one, and never teaches the intro rules", async () => {
    const { w, jo, docId, deps, send, follow, kept } = await world();
    await send();
    const { draftId, learned } = (await follow()).body;
    expect(learned).toBeUndefined();
    const changed = "Hi Jo, I wrote about Acme two weeks ago and wondered whether you had a view on it yet.";
    await sentRequest(w.ctx, { personId: jo, docId, channel: "email", subject: "Acme", body: changed, privacyLine: null, draftId }, deps());
    expect(await kept()).toBeNull();
    const { messages } = await readMessages(w.ctx, jo, { db });
    expect(messages.map((m) => [m.body, m.drafted, m.followUp ?? false])).toEqual([
      [changed, true, true],
      [FIRST, false, false],
    ]);
    expect(await readChangedIntros(w.ctx, "email", { db })).toEqual([]);
  });
});

describe("the Intro panel's context", () => {
  it("offers follow-ups while the switch is on, to nobody who passed or whose money is in", async () => {
    const { w, jo } = await world();
    const offered = async (id = jo) => (await introContext(w.ctx, id, { db, granted: async () => true }))!.followUps;
    expect(await offered()).toBe(true);
    for (const stage of ["passed", "money_in"] as const) expect(await offered(await w.add({ email: `${stage}@example.com`, first: "Lee", stage })), stage).toBe(false);
    vi.stubEnv("RAISE_FOLLOWUP_DRAFTS_ENABLED", "false");
    expect(await offered()).toBe(false);
  });
});
