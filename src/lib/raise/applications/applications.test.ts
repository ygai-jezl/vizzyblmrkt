import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { signCanvasContext } from "@/lib/canvas/auth";
import type { TenantContext } from "@/lib/tenant";
import { authorRaiseApplication } from "@/lib/canvas/kinds/raiseApplication";
import { applicationCreate, applicationDelete, applicationRead, applicationSave, applicationsAgentGate, applicationsAgentRead, applicationsForVizzy, applicationsRead, type ApplicationsRead } from "./api";
import { answerWarnings } from "./checks";
import { isRaiseApplicationsEnabled, isVizzyRaiseApplicationsEnabled } from "./flags";
import { applicationSource } from "./search";
import { createApplication, editedQuestions, listApplications, readApplication, saveApplication, saveVizzyAnswers } from "./store";
import { allAnswersText, answerLength, overLimit, questionFromLine, questionsFromPaste, STARTER_QUESTIONS, type ApplicationView } from "./types";
import { APPLICATION_MESSAGES, APPLICATION_WORDS, WARNING_WORDS } from "./words";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { HELP_PAGES } from "@/lib/help/pages";
import ApplicationDraftsHelp from "@/components/help/pages/application-drafts";

/**
 * Application drafts (RAISE_APPLICATIONS_ENABLED): pasted questions, answers the team writes or Vizzy
 * drafts in the chat, the checks on each answer, and who may change what. Made-up brands, people and
 * figures; the model is never called.
 */

const NOW = new Date("2026-12-12T10:00:00.000Z");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const ACME_MEMBER: TenantContext = { ...ACME, userId: "usr_member", role: "member" };
const OTHER: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const FIGURES = ["Sign ups in the last 12 weeks: 4,310", "MRR: £14.2k (November 2026)"];

let db: FakeFirestore;
const yes = async () => true;
const no = async () => false;
const deps = (extra: Record<string, unknown> = {}) => ({ db, now: () => NOW, granted: yes, limited: no, figures: async () => FIGURES, ...extra });

async function make(ctx: TenantContext = ACME, paste = "1. What does your company do? (300)\n2. How many users do you have?\n3) How much are you raising? (100 words)") {
  const r = await applicationCreate(ctx, { name: "Spring accelerator", paste }, deps());
  expect(r.status).toBe(201);
  return (r.body as { id: string }).id;
}
async function view(id: string, ctx: TenantContext = ACME): Promise<ApplicationView> {
  const r = await applicationRead(ctx, id, deps());
  expect(r.status).toBe(200);
  return (r.body as { application: ApplicationView }).application;
}
const answer = (id: string, version: number, answers: Array<{ questionId: string; answer: string }>, ctx: TenantContext = ACME, extra: Record<string, unknown> = {}) =>
  authorRaiseApplication({ ctx, input: { kind: "raise_application", scope: { applicationId: id }, mode: "answer", baseVersion: version, answers, ...extra }, brief: "", made: { unstamped: "loops_off" } as never }, deps());

beforeEach(() => {
  db = new FakeFirestore();
  for (const k of ["RAISE_KIT_ENABLED", "VIZZY_RAISE_ENABLED", "RAISE_APPLICATIONS_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-canvas-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("the switch", () => {
  it("is on only with the Raise kit and the exact word true, and Vizzy's part needs Vizzy's raise tools", () => {
    expect(isRaiseApplicationsEnabled()).toBe(true);
    expect(isVizzyRaiseApplicationsEnabled()).toBe(true);
    vi.stubEnv("VIZZY_RAISE_ENABLED", "false");
    expect(isRaiseApplicationsEnabled()).toBe(true);
    expect(isVizzyRaiseApplicationsEnabled()).toBe(false);
    vi.stubEnv("RAISE_APPLICATIONS_ENABLED", "yes");
    expect(isRaiseApplicationsEnabled()).toBe(false);
    vi.stubEnv("RAISE_APPLICATIONS_ENABLED", "true");
    vi.stubEnv("RAISE_KIT_ENABLED", "false");
    expect(isRaiseApplicationsEnabled()).toBe(false);
  });

  it("tells Vizzy only with the switch on and the grant, and nothing while Vizzy can't work on decks", async () => {
    expect(await applicationsForVizzy(ACME, { granted: yes })).toBe("1");
    expect(await applicationsForVizzy(ACME, { granted: no })).toBe("");
    const granted = vi.fn(yes);
    vi.stubEnv("RAISE_APPLICATIONS_ENABLED", "");
    expect(await applicationsForVizzy(ACME, { granted })).toBe("");
    expect(granted).not.toHaveBeenCalled();
    vi.stubEnv("VIZZY_RAISE_ENABLED", "");
    expect(await applicationsForVizzy(ACME, { granted })).toBeUndefined();
  });
});

describe("pasted questions", () => {
  it("take off numbering and read each line's limit, in characters or words", () => {
    expect(questionsFromPaste("1. What does your company do? (300)\n\n  2) Who are your customers? (100 words)\nQ3: Why now? [max 500 characters]\n- Team?\n• Funding (1,000 chars)")).toEqual([
      { q: "What does your company do?", limit: { n: 300, unit: "chars" } },
      { q: "Who are your customers?", limit: { n: 100, unit: "words" } },
      { q: "Why now?", limit: { n: 500, unit: "chars" } },
      { q: "Team?" },
      { q: "Funding", limit: { n: 1000, unit: "chars" } },
    ]);
  });

  it("keep a bracket that isn't a limit, drop empty lines, and stop at 30", () => {
    expect(questionFromLine("What is your MRR (monthly recurring revenue)?")).toEqual({ q: "What is your MRR (monthly recurring revenue)?" });
    expect(questionFromLine("   ")).toBeNull();
    expect(questionFromLine("4.")).toBeNull();
    expect(questionsFromPaste(Array.from({ length: 40 }, (_, i) => `Question ${i + 1}?`).join("\n"))).toHaveLength(30);
  });

  it("keep a year in brackets and a number that starts the question, and read more ways of writing a limit", () => {
    expect(questionFromLine("What have you shipped since launch (2019)")).toEqual({ q: "What have you shipped since launch (2019)" });
    expect(questionFromLine("2. Your revenue last year (2024)")).toEqual({ q: "Your revenue last year (2024)" });
    expect(questionFromLine("1.5 million users: how did you get them?")).toEqual({ q: "1.5 million users: how did you get them?" });
    expect(questionFromLine("3) Why now?")).toEqual({ q: "Why now?" });
    expect(questionFromLine("Describe your team (500 characters)")).toEqual({ q: "Describe your team", limit: { n: 500, unit: "chars" } });
    expect(questionFromLine("Describe your team (500 character limit)")).toEqual({ q: "Describe your team", limit: { n: 500, unit: "chars" } });
    expect(questionFromLine("Why now? (up to 300 words)")).toEqual({ q: "Why now?", limit: { n: 300, unit: "words" } });
    expect(questionFromLine("Why now? (max 300 words)")).toEqual({ q: "Why now?", limit: { n: 300, unit: "words" } });
    expect(questionFromLine("Your story (2,000)")).toEqual({ q: "Your story", limit: { n: 2000, unit: "chars" } });
    expect(questionFromLine("Your story (1800)")).toEqual({ q: "Your story", limit: { n: 1800, unit: "chars" } });
    expect(questionFromLine("Your story (max 2000)")).toEqual({ q: "Your story", limit: { n: 2000, unit: "chars" } });
  });

  it("count an answer in the unit its limit uses", () => {
    expect(answerLength("We sell figs to cafés.")).toBe(22);
    expect(answerLength("We sell figs to cafés.", "words")).toBe(5);
    expect(answerLength("   ", "words")).toBe(0);
    expect(overLimit("one two three", { n: 2, unit: "words" })).toBe(true);
    expect(overLimit("one two", { n: 2, unit: "words" })).toBe(false);
    expect(overLimit("anything at all", undefined)).toBe(false);
  });

  it("offers starter questions in our own words, in house style", () => {
    expect(STARTER_QUESTIONS.length).toBeGreaterThanOrEqual(6);
    for (const q of STARTER_QUESTIONS) {
      expect(dashesIn(q)).toEqual([]);
      expect(aiTellsIn(q)).toEqual([]);
    }
  });
});

describe("the checks on an answer", () => {
  it("warn about a figure that isn't in the decks, the brand's numbers or the question", () => {
    const w = answerWarnings("We have 4,310 sign ups and want to raise £400k.", "How much are you raising?", undefined, FIGURES);
    expect(w).toEqual([{ code: "figures", text: WARNING_WORDS.figures(["£400k"]) }]);
    expect(answerWarnings("MRR is £14.2k, and we'd use 50% of it for hiring in 2025.", "What share goes to hiring? 50%", undefined, FIGURES)).toEqual([]);
  });

  it("never read a gap's figure as a claim, and say the gap is there to fill", () => {
    expect(answerWarnings("We plan to raise [Add: amount, such as £500k].", "How much?", undefined, FIGURES)).toEqual([{ code: "gap", text: WARNING_WORDS.gap }]);
  });

  it("warn when it is over the limit, and about dashes and AI tells", () => {
    const codes = answerWarnings("We leverage a seamless tool \u2014 fast.", "What do you do?", { n: 10, unit: "chars" }, FIGURES).map((w) => w.code);
    expect(codes).toEqual(["over_limit", "dashes", "ai_tells"]);
  });

  it("allow terms, since applications ask how much you are raising, and leave an empty answer alone", () => {
    expect(answerWarnings("We're raising a seed round on a SAFE to hire two engineers.", "How much are you raising?", undefined, FIGURES)).toEqual([]);
    expect(answerWarnings("  ", "Anything?", { n: 1, unit: "chars" }, FIGURES)).toEqual([]);
  });
});

describe("the store", () => {
  it("keeps each brand's applications apart", async () => {
    const id = await make();
    expect(await readApplication(OTHER, id, { db })).toBeNull();
    expect(await listApplications(OTHER, { db })).toEqual([]);
    expect((await listApplications(ACME, { db })).map((a) => a.id)).toEqual([id]);
    const r = await applicationRead(OTHER, id, deps());
    expect(r.status).toBe(404);
  });

  it("holds at most 20 applications per brand", async () => {
    for (let i = 0; i < 20; i += 1) expect((await createApplication(ACME, { name: `App ${i}`, questions: [], by: "usr_admin" }, { db, now: () => NOW })).ok).toBe(true);
    const r = await createApplication(ACME, { name: "One more", questions: [], by: "usr_admin" }, { db, now: () => NOW });
    expect(r).toMatchObject({ ok: false, status: 409, error: "application_limit" });
    expect((await createApplication(OTHER, { name: "Theirs", questions: [], by: "usr_other" }, { db, now: () => NOW })).ok).toBe(true);
  });

  it("marks a changed answer as the person's and keeps who wrote one left as it was", () => {
    const was = [
      { id: "aq_aaaaaaaa", q: "One?", answer: "Vizzy's words", by: "vizzy", at: "2026-12-10T00:00:00.000Z" },
      { id: "aq_bbbbbbbb", q: "Two?", answer: "Old", by: "vizzy", at: "2026-12-10T00:00:00.000Z" },
    ];
    const out = editedQuestions(was, [{ id: "aq_aaaaaaaa", q: "One?", answer: "Vizzy's words" }, { id: "aq_bbbbbbbb", q: "Two?", answer: "Mine now" }, { q: "Three?", answer: "" }], "usr_admin", NOW.toISOString());
    expect(out[0]).toMatchObject({ by: "vizzy", at: "2026-12-10T00:00:00.000Z" });
    expect(out[1]).toMatchObject({ answer: "Mine now", by: "usr_admin", at: NOW.toISOString() });
    expect(out[2]).toMatchObject({ q: "Three?" });
    expect(out[2]!.answer).toBeUndefined();
    expect(out[2]!.id).toMatch(/^aq_[a-z0-9]{8}$/);
  });

  it("refuses a save from an older version, with the version now", async () => {
    const id = await make();
    const v = await view(id);
    const first = await saveApplication(ACME, id, { baseVersion: v.version, name: "Spring accelerator, final", by: "usr_admin" }, { db, now: () => NOW });
    expect(first.ok && first.value.saved).toBe(true);
    const stale = await applicationSave(ACME, id, { baseVersion: v.version, name: "Another name" }, deps());
    expect(stale).toEqual({ status: 409, body: { error: "stale_version", version: v.version + 1 } });
  });

  it("never lets Vizzy replace a person's answer unless asked, and refuses a question that isn't there", async () => {
    const id = await make();
    const v = await view(id);
    const [q1, q2] = v.questions;
    const saved = await applicationSave(ACME, id, { baseVersion: v.version, questions: v.questions.map((q) => ({ id: q.id, q: q.q, answer: q.id === q1!.id ? "Our own words." : "" })) }, deps());
    const v2 = (saved.body as { application: ApplicationView }).application;
    const partial = await saveVizzyAnswers(ACME, id, { baseVersion: v2.version, answers: [{ questionId: q1!.id, answer: "Vizzy's words." }, { questionId: q2!.id, answer: "We have 4,310 sign ups." }] }, { db, now: () => NOW });
    expect(partial).toMatchObject({ ok: true, value: { saved: 1, skipped: [{ id: q1!.id, n: 1 }] } });
    const v3 = await view(id);
    expect(v3.questions[0]).toMatchObject({ answer: "Our own words.", by: "You" });
    expect(v3.questions[1]).toMatchObject({ answer: "We have 4,310 sign ups.", by: "Vizzy" });
    const unknown = await saveVizzyAnswers(ACME, id, { baseVersion: v3.version, answers: [{ questionId: "aq_zzzzzzzz", answer: "Hi." }] }, { db, now: () => NOW });
    expect(unknown).toMatchObject({ ok: false, status: 404, error: "question_not_found" });
    const replaced = await saveVizzyAnswers(ACME, id, { baseVersion: v3.version, answers: [{ questionId: q1!.id, answer: "Vizzy's words." }], replace: true }, { db, now: () => NOW });
    expect(replaced).toMatchObject({ ok: true, value: { saved: 1, skipped: [] } });
  });
});

describe("the admin API", () => {
  it("lets any member read, and only an admin with the Raise kit create, save or delete", async () => {
    const id = await make();
    expect((await applicationsRead(ACME_MEMBER, deps())).status).toBe(200);
    expect((await applicationRead(ACME_MEMBER, id, deps())).status).toBe(200);
    expect((await applicationCreate(ACME_MEMBER, { name: "Mine" }, deps())).status).toBe(403);
    expect((await applicationSave(ACME_MEMBER, id, { baseVersion: 1, name: "Mine" }, deps())).status).toBe(403);
    expect((await applicationDelete(ACME_MEMBER, id, deps())).status).toBe(403);
    expect(await applicationCreate(ACME, { name: "Mine" }, deps({ granted: no }))).toEqual({ status: 403, body: { error: "not_included" } });
    expect((await applicationCreate(ACME, { name: "Mine" }, deps({ limited: yes }))).status).toBe(429);
  });

  it("refuses bad input and an empty name", async () => {
    expect((await applicationCreate(ACME, null, deps())).status).toBe(400);
    expect((await applicationCreate(ACME, { name: "x", extra: 1 }, deps())).status).toBe(400);
    expect(await applicationCreate(ACME, { name: "   " }, deps())).toEqual({ status: 400, body: { error: "name_needed" } });
    const id = await make();
    expect((await applicationSave(ACME, id, { baseVersion: 0 }, deps())).status).toBe(400);
  });

  it("lists each application with how many are answered, and adds pasted questions at the end", async () => {
    const id = await make();
    const v = await view(id);
    const r = await applicationSave(ACME, id, { baseVersion: v.version, paste: "Why now? (200)" }, deps());
    const after = (r.body as { application: ApplicationView }).application;
    expect(after.questions.map((q) => q.q)).toEqual(["What does your company do?", "How many users do you have?", "How much are you raising?", "Why now?"]);
    expect(after.questions[3]!.limit).toEqual({ n: 200, unit: "chars" });
    const list = (await applicationsRead(ACME, deps())).body as ApplicationsRead;
    expect(list.applications).toEqual([{ id, name: "Spring accelerator", total: 4, answered: 0, updatedAt: NOW.toISOString() }]);
  });

  it("deletes an application and nothing of another brand's", async () => {
    const mine = await make();
    const theirs = await make(OTHER);
    expect((await applicationDelete(OTHER, mine, deps())).status).toBe(404);
    expect((await applicationDelete(ACME, mine, deps())).status).toBe(200);
    expect(await readApplication(ACME, mine, { db })).toBeNull();
    expect(await readApplication(OTHER, theirs, { db })).not.toBeNull();
  });
});

describe("Vizzy", () => {
  const req = (token?: string) => new Request("https://app.example.test/api/agent/raise/applications", { headers: token ? { "x-canvas-context": token } : {} });

  it("is unavailable while off, needs a token, and takes the brand from the token", async () => {
    vi.stubEnv("RAISE_APPLICATIONS_ENABLED", "false");
    expect(await applicationsAgentGate(req(signCanvasContext(ACME)), deps())).toEqual({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
    vi.stubEnv("RAISE_APPLICATIONS_ENABLED", "true");
    const bad = await applicationsAgentGate(req("nope"), deps());
    expect(bad.ok ? 0 : bad.result.status).toBe(401);
    const good = await applicationsAgentGate(req(signCanvasContext(ACME)), deps());
    expect(good.ok && good.ctx.tenantId).toBe("ten_acme");
    const busy = await applicationsAgentGate(req(signCanvasContext(ACME)), deps({ limited: yes }));
    expect(busy.ok ? 0 : busy.result.status).toBe(429);
  });

  it("reads the list, or one application with the figures an answer may use, and never another brand's", async () => {
    const id = await make();
    expect(await applicationsAgentRead(ACME, null, deps({ granted: no }))).toEqual({ status: 403, body: { error: "not_included" } });
    const list = (await applicationsAgentRead(ACME, null, deps())).body as { applications: unknown[]; canAnswer: boolean };
    expect(list.applications).toHaveLength(1);
    expect(list.canAnswer).toBe(true);
    const one = (await applicationsAgentRead(ACME_MEMBER, id, deps())).body as { application: ApplicationView; figures: string[]; canAnswer: boolean };
    expect(one.figures).toEqual(FIGURES);
    expect(one.canAnswer).toBe(false);
    expect(one.application.questions[0]).toMatchObject({ q: "What does your company do?", limit: { n: 300, unit: "chars" }, answer: "" });
    expect((await applicationsAgentRead(OTHER, id, deps())).status).toBe(404);
  });

  it("saves answers for an admin, marked as Vizzy's, and relays what to check", async () => {
    const id = await make();
    const v = await view(id);
    const r = await answer(id, v.version, [
      { questionId: v.questions[0]!.id, answer: "We help cafés sell more figs." },
      { questionId: v.questions[2]!.id, answer: "We're raising £400k to hire two engineers." },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings).toEqual([`Question 3: ${WARNING_WORDS.figures(["£400k"])}`]);
    expect(r.card).toMatchObject({ kind: "raise_application", id, url: `/admin/raise/applications/${id}`, warnings: 1 });
    expect(r.summary).toContain("Saved 2 answers");
    expect(dashesIn(r.summary)).toEqual([]);
    const after = await view(id);
    expect(after.questions[0]).toMatchObject({ answer: "We help cafés sell more figs.", by: "Vizzy" });
    expect(after.answered).toBe(2);
  });

  it("saves the answers that leave a person's alone, and says which it left and to ask before replacing them", async () => {
    const id = await make();
    const v = await view(id);
    const [q1, q2] = v.questions;
    const mine = await applicationSave(ACME, id, { baseVersion: v.version, questions: v.questions.map((q) => ({ id: q.id, q: q.q, answer: q.id === q2!.id ? "Our own words: we're raising £400k." : "" })) }, deps());
    const v2 = (mine.body as { application: ApplicationView }).application;
    const r = await answer(id, v2.version, [
      { questionId: q1!.id, answer: "We help cafés sell more figs." },
      { questionId: q2!.id, answer: "Vizzy's words." },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.skipped).toEqual([{ id: q2!.id, n: 2 }]);
    // The answer it left isn't Vizzy's, so its warning isn't relayed as one of Vizzy's.
    expect(r.warnings.filter((w) => w.startsWith("Question 2"))).toEqual([]);
    expect(r.summary).toContain("Saved 1 answer as version");
    expect(r.summary).toContain("Left question 2");
    expect(r.summary).toContain("replace true");
    expect(r.card.stats).toContainEqual({ label: "saved", value: 1 });
    expect(r.card.stats).toContainEqual({ label: "version", value: expect.any(Number), labelFirst: true });
    expect(r.card.note).toContain("question 2");
    expect(dashesIn(`${r.summary} ${r.card.note}`)).toEqual([]);
    const after = await view(id);
    expect(after.questions[0]).toMatchObject({ answer: "We help cafés sell more figs.", by: "Vizzy" });
    expect(after.questions[1]).toMatchObject({ answer: "Our own words: we're raising £400k.", by: "You" });

    const none = await answer(id, after.version, [{ questionId: q2!.id, answer: "Vizzy's words." }]);
    expect(none).toMatchObject({ ok: true, skipped: [{ id: q2!.id, n: 2 }] });
    if (!none.ok) return;
    expect(none.summary).toContain("Saved no answers");
    expect(none.summary).not.toContain("already saved");
    expect((await view(id)).version).toBe(after.version);

    const replaced = await answer(id, after.version, [{ questionId: q2!.id, answer: "Vizzy's words." }], ACME, { replace: true });
    expect(replaced).toMatchObject({ ok: true });
    if (!replaced.ok) return;
    expect(replaced.skipped).toBeUndefined();
    expect(replaced.summary).toContain("Saved 1 answer");
    expect((await view(id)).questions[1]).toMatchObject({ answer: "Vizzy's words.", by: "Vizzy" });
  });

  it("refuses while off, for a member, without the Raise kit, with bad input or an older version", async () => {
    const id = await make();
    const v = await view(id);
    const one = [{ questionId: v.questions[0]!.id, answer: "We help cafés." }];
    expect((await answer(id, v.version, one, ACME_MEMBER)) as unknown).toMatchObject({ ok: false, status: 403, error: "forbidden" });
    expect(await authorRaiseApplication({ ctx: ACME, input: { scope: { applicationId: id }, mode: "answer", baseVersion: v.version, answers: one }, brief: "", made: {} as never }, deps({ granted: no }))).toMatchObject({ ok: false, status: 403, error: "not_included" });
    expect(await answer(id, v.version, [])).toMatchObject({ ok: false, status: 400 });
    expect(await answer(id, v.version + 3, one)).toMatchObject({ ok: false, status: 409, error: "stale_version" });
    expect(await answer(id, v.version, one, OTHER)).toMatchObject({ ok: false, status: 404 });
    vi.stubEnv("VIZZY_RAISE_ENABLED", "false");
    expect(await answer(id, v.version, one)).toMatchObject({ ok: false, status: 503, error: "unavailable" });
  });
});

describe("brand search and Copy all", () => {
  it("indexes one part per question with its answer, and copies only answered questions", () => {
    const src = applicationSource({ id: "rap_abcdefghijkl", name: "Spring", version: 2, questions: [{ id: "aq_aaaaaaaa", q: "Why now?", answer: "Cafés want it." }, { id: "aq_bbbbbbbb", q: "Team?" }] });
    expect(src).toMatchObject({ kind: "raise_application", ref: "rap_abcdefghijkl", title: "Spring", url: "/admin/raise/applications/rap_abcdefghijkl" });
    expect(src.parts?.map((p) => p.text)).toEqual(["Why now?\nCafés want it.", "Team?"]);
    expect(allAnswersText([{ q: "Why now?", answer: "Cafés want it." }, { q: "Team?", answer: "" }])).toBe("Why now?\nCafés want it.");
  });
});

describe("what the screens and help say", () => {
  it("promise drafted answers only while Vizzy can answer applications", () => {
    expect(APPLICATION_WORDS.lead(false)).not.toMatch(/Vizzy|draft/i);
    expect(APPLICATION_WORDS.lead(true)).toContain("Vizzy");
    for (const vizzy of [true, false]) {
      expect(dashesIn(APPLICATION_WORDS.lead(vizzy))).toEqual([]);
      expect(aiTellsIn(APPLICATION_WORDS.lead(vizzy))).toEqual([]);
    }
    expect(HELP_PAGES.find((p) => p.slug === "application-drafts")!.summary).not.toMatch(/Vizzy|drafted/i);
  });

  it("say a figure that isn't on the deck or in the numbers is flagged, and list the ways to write a limit", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup(ApplicationDraftsHelp({ applicationsVizzy: true }) as never).replace(/&#x27;/g, "'");
    expect(html).not.toContain("Every figure comes from");
    expect(html).toContain("flagged for you to check");
    for (const form of ["(500)", "(500 characters)", "(100 words)", "(up to 300 words)"]) expect(html).toContain(form);
    expect(html).toContain("(2024)");
  });
});

describe("the words", () => {
  it("keep to house style", () => {
    const plain = Object.values(APPLICATION_WORDS as Record<string, unknown>).filter((w): w is string => typeof w === "string");
    const all = [...plain, ...Object.values(APPLICATION_MESSAGES), WARNING_WORDS.gap, WARNING_WORDS.dashes, WARNING_WORDS.figures(["£1"]), APPLICATION_WORDS.askPrompt("Spring"), APPLICATION_WORDS.counts(6, 8)];
    for (const w of all) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });
});
