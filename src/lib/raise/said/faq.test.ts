import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { createRaiseDoc, listRaiseDocs } from "@/lib/raise/docs/store";
import { ACME, ACME_MEMBER, FERNHILL, NOW, block, preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { addFaqQuestions, answerFaqQuestion, cleanQuestion, faqDocId, readFaq, withAsked } from "./faq";
import { CAP_MATCH_WORDS, CAP_NOTICE, CAP_READ, capTable } from "@/lib/raise/testing/capTable";
import { faqAdminChange, faqAgentChange, faqAgentRead, faqRead } from "./faqApi";
import { reasonsOn } from "./testing/env";
import { SAID_MESSAGES } from "./words";

/** The FAQ: questions investors asked, counted, answered, and never who asked. */

let db: FakeFirestore;
const yes = async () => true;
beforeEach(() => {
  db = new FakeFirestore();
  reasonsOn(["VIZZY_RAISE_ENABLED"]);
});
afterEach(() => vi.unstubAllEnvs());

describe("FAQ questions", () => {
  it("count a question asked again in any case or punctuation, and take out an email or a link", () => {
    const at = NOW.toISOString();
    const one = withAsked([], ["How do you beat the big platforms?"], at);
    const two = withAsked(one.questions, ["how do you beat the BIG platforms", "Why clinics first?"], at);
    expect(two.questions.map((q) => [q.q, q.count])).toEqual([
      ["How do you beat the big platforms?", 2],
      ["Why clinics first?", 1],
    ]);
    expect(cleanQuestion("Jo (jo@example.com) asked: see https://example.com why now?")).toBe("Jo asked: see why now?");
  });

  it("are one doc per brand that no deck list counts", async () => {
    expect(faqDocId("ten_acme")).toMatch(/^rq_[0-9a-f]{12}$/);
    await faqAgentChange(ACME, { op: "add", questions: ["Why now?"] }, { db, now: () => NOW, granted: yes });
    expect(await listRaiseDocs(ACME, { db })).toEqual([]);
    expect(await readFaq(FERNHILL, db)).toEqual([]);
  });
});

describe("the FAQ APIs", () => {
  it("lets Vizzy add questions and draft an answer, admins only, and a member read them", async () => {
    expect((await faqAgentChange(ACME_MEMBER, { op: "add", questions: ["Why now?"] }, { db, granted: yes })).status).toBe(403);
    const added = await faqAgentChange(ACME, { op: "add", questions: ["Why now?", "Why now"] }, { db, now: () => NOW, granted: yes });
    expect(added.body).toMatchObject({ added: 1, askedAgain: 1 });
    const id = (added.body as { questions: Array<{ id: string }> }).questions[0]!.id;
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "Clinics moved online this year." }, { db, granted: yes })).status).toBe(200);
    expect((await faqRead(ACME_MEMBER, { db })).body).toEqual({ questions: [{ id, question: "Why now?", asked: 2, answer: "Clinics moved online this year.", answerBy: "Vizzy" }] });
    expect((await faqAgentChange(ACME, { op: "answer", id: "fq_00000000", answer: "x" }, { db, granted: yes })).status).toBe(404);
    expect((await faqAgentChange(ACME, { op: "add", questions: [] }, { db, granted: yes })).status).toBe(400);
  });

  it("lets an admin write an answer and remove a question, and never another brand's", async () => {
    const added = await faqAgentChange(ACME, { op: "add", questions: ["Why clinics first?"] }, { db, now: () => NOW, granted: yes });
    const id = (added.body as { questions: Array<{ id: string }> }).questions[0]!.id;
    const answered = await faqAdminChange(ACME, { op: "answer", id, answer: "They buy fastest." }, { db });
    expect((answered.body as { questions: Array<{ answerBy: string }> }).questions[0]!.answerBy).toBe("You");
    expect((await faqAdminChange(FERNHILL, { op: "remove", id }, { db })).status).toBe(404);
    expect((await faqAdminChange(ACME, { op: "remove", id }, { db })).body).toEqual({ questions: [] });
    expect((await faqAdminChange(ACME, { op: "rename", id }, { db })).status).toBe(400);
  });
});

describe("Vizzy's FAQ answers", () => {
  async function asked() {
    const slides = preSeedSlides().map((x) => (x.section === "traction" ? { ...x, blocks: [block({ id: "mb_clinic01", name: "Clinics using it", value: 188, display: "188", periodWords: "last 14 days" })] } : x));
    const made = await createRaiseDoc(ACME, { audience: "investor", stage: "seed", title: "Acme seed deck", slides, sources: [], outline: "investor_seed", by: "vizzy", note: "First." }, { db });
    if (!made.ok) throw new Error(made.error);
    const added = await faqAgentChange(ACME, { op: "add", questions: ["Do you have 100 clinics yet?"] }, { db, now: () => NOW, granted: yes });
    return (added.body as { questions: Array<{ id: string }> }).questions[0]!.id;
  }

  it("keep to the deck's figures and the question's, in house style", async () => {
    const id = await asked();
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "We have 4,000 clinics." }, { db, granted: yes })).body).toMatchObject({ error: "figures" });
    // The intro's figure rules: minutes saved and a share like 9/10 are figures too.
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "Clinics save 45 minutes a day." }, { db, granted: yes })).body).toMatchObject({ error: "figures" });
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "9/10 clinics renew." }, { db, granted: yes })).body).toMatchObject({ error: "figures" });
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "Not 100 yet \u2014 close." }, { db, granted: yes })).body).toMatchObject({ error: "dashes" });
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "We unlock scheduling for clinics." }, { db, granted: yes })).body).toMatchObject({ error: "ai_tells" });
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "Not 100 yet: 188 clinics used it in the last 14 days." }, { db, granted: yes })).status).toBe(200);
    // One of the brand's own cap table figures, even in words, never goes in Vizzy's answer or question.
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "We were valued at twenty million dollars." }, { db, granted: yes, capTable: capTable() })).body).toEqual({ error: "cap_table", issues: [`answer: ${CAP_MATCH_WORDS}`] });
    expect((await faqAgentChange(ACME, { op: "add", questions: ["Is the post money twenty million dollars?"] }, { db, granted: yes, capTable: capTable() })).body).toEqual({ error: "cap_table", issues: [`questions.1: ${CAP_MATCH_WORDS}`] });
    // A question is an investor's words, never the brand's: one the FAQ holds lets no figure through,
    // neither in a question asked again in other words nor in an answer to it.
    await addFaqQuestions(ACME, ["Is the post money twenty million dollars?"], { db, now: NOW });
    expect((await faqAgentChange(ACME, { op: "add", questions: ["Was the post money twenty million dollars?"] }, { db, granted: yes, capTable: capTable() })).body).toEqual({ error: "cap_table", issues: [`questions.1: ${CAP_MATCH_WORDS}`] });
    const named = (await readFaq(ACME, db)).find((q) => q.q === "Is the post money twenty million dollars?")!;
    expect((await faqAgentChange(ACME, { op: "answer", id: named.id, answer: "Yes, twenty million dollars." }, { db, granted: yes, capTable: capTable() })).body).toEqual({ error: "cap_table", issues: [`answer: ${CAP_MATCH_WORDS}`] });
    // The brand's own answer before is: a rewrite that keeps its figure goes through.
    await answerFaqQuestion(ACME, { id: named.id, answer: "Yes, twenty million dollars.", by: "usr_admin", made: null }, { db, now: NOW });
    expect((await faqAgentChange(ACME, { op: "answer", id: named.id, answer: "Yes, it was twenty million dollars." }, { db, granted: yes, capTable: capTable() })).status).toBe(200);
    // A person's answer that named it before, too.
    expect((await faqAdminChange(ACME, { op: "answer", id, answer: "Our post money was twenty million dollars." }, { db })).status).toBe(200);
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "Not yet. Our post money was twenty million dollars." }, { db, granted: yes, capTable: capTable() })).status).toBe(200);
    // A person's own answer is theirs: no checks.
    expect((await faqAdminChange(ACME, { op: "answer", id, answer: "About 4,000 by spring." }, { db })).status).toBe(200);
  });

  it("say Vizzy's answer or question went unchecked when Carta couldn't be read in part, and nothing when read whole", async () => {
    const id = await asked();
    // Carta failed the stream with the post money, so money in words goes through unchecked.
    const postFailed = capTable({ read: async () => ({ reads: [CAP_READ.reads[1]!], failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "provider_error", stream: "round_values" }] }) });
    const answered = await faqAgentChange(ACME, { op: "answer", id, answer: "Our post money was thirty million dollars." }, { db, granted: yes, capTable: postFailed });
    expect(answered).toMatchObject({ status: 200, body: { capNotice: CAP_NOTICE } });
    const added = await faqAgentChange(ACME, { op: "add", questions: ["Was the post money thirty million dollars?"] }, { db, granted: yes, capTable: postFailed });
    expect(added).toMatchObject({ status: 200, body: { capNotice: CAP_NOTICE } });
    // Read whole: saved, and no notice.
    for (const r of [
      await faqAgentChange(ACME, { op: "answer", id, answer: "Our post money was forty million dollars." }, { db, granted: yes, capTable: capTable() }),
      await faqAgentChange(ACME, { op: "add", questions: ["Was the post money forty million dollars?"] }, { db, granted: yes, capTable: capTable() }),
    ]) {
      expect(r.status).toBe(200);
      expect(r.body).not.toHaveProperty("capNotice");
    }
  });

  it("are for brands with the Raise kit only", async () => {
    const id = await asked();
    const no = { db, granted: async () => false };
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "Soon." }, no)).body).toEqual({ error: "not_included" });
    expect((await faqAgentChange(ACME, { op: "add", questions: ["Why now?"] }, no)).status).toBe(403);
    expect((await faqAgentRead(ACME, no)).status).toBe(403);
  });
});

describe("a gap Vizzy left in an FAQ answer (review of the polish)", () => {
  it("is never a figure claim in a draft, and a person's save with one is refused", async () => {
    const slides = preSeedSlides();
    const made = await createRaiseDoc(ACME, { audience: "investor", stage: "seed", title: "Acme seed deck", slides, sources: [], outline: "investor_seed", by: "vizzy", note: "First." }, { db });
    if (!made.ok) throw new Error(made.error);
    const added = await faqAgentChange(ACME, { op: "add", questions: ["What is your ARR?"] }, { db, now: () => NOW, granted: yes });
    const id = (added.body as { questions: Array<{ id: string }> }).questions[0]!.id;
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "Our ARR is [Add: ARR for 2025]." }, { db, granted: yes })).status).toBe(200);
    expect(await faqAdminChange(ACME, { op: "answer", id, answer: "Our ARR is [Add: ARR for 2025]." }, { db })).toEqual({ status: 400, body: { error: "gap_left" } });
    expect(SAID_MESSAGES.gap_left).toBe("Fill in each [Add: ] part Vizzy left, or take it out, then save.");
    expect((await faqAdminChange(ACME, { op: "answer", id, answer: "Our ARR is 1.2m." }, { db })).status).toBe(200);
  });
});
