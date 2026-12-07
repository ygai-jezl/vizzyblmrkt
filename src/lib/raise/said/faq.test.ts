import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { listRaiseDocs } from "@/lib/raise/docs/store";
import { ACME, ACME_MEMBER, FERNHILL, NOW } from "@/lib/raise/docs/testing/fixtures";
import { cleanQuestion, faqDocId, readFaq, withAsked } from "./faq";
import { faqAdminChange, faqAgentChange, faqRead } from "./faqApi";
import { reasonsOn } from "./testing/env";

/** The FAQ: questions investors asked, counted, answered, and never who asked. */

let db: FakeFirestore;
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
    await faqAgentChange(ACME, { op: "add", questions: ["Why now?"] }, { db, now: () => NOW });
    expect(await listRaiseDocs(ACME, { db })).toEqual([]);
    expect(await readFaq(FERNHILL, db)).toEqual([]);
  });
});

describe("the FAQ APIs", () => {
  it("lets Vizzy add questions and draft an answer, admins only, and a member read them", async () => {
    expect((await faqAgentChange(ACME_MEMBER, { op: "add", questions: ["Why now?"] }, { db })).status).toBe(403);
    const added = await faqAgentChange(ACME, { op: "add", questions: ["Why now?", "Why now"] }, { db, now: () => NOW });
    expect(added.body).toMatchObject({ added: 1, askedAgain: 1 });
    const id = (added.body as { questions: Array<{ id: string }> }).questions[0]!.id;
    expect((await faqAgentChange(ACME, { op: "answer", id, answer: "Clinics moved online this year." }, { db })).status).toBe(200);
    expect((await faqRead(ACME_MEMBER, { db })).body).toEqual({ questions: [{ id, question: "Why now?", asked: 2, answer: "Clinics moved online this year.", answerBy: "Vizzy" }] });
    expect((await faqAgentChange(ACME, { op: "answer", id: "fq_00000000", answer: "x" }, { db })).status).toBe(404);
    expect((await faqAgentChange(ACME, { op: "add", questions: [] }, { db })).status).toBe(400);
  });

  it("lets an admin write an answer and remove a question, and never another brand's", async () => {
    const added = await faqAgentChange(ACME, { op: "add", questions: ["Why clinics first?"] }, { db, now: () => NOW });
    const id = (added.body as { questions: Array<{ id: string }> }).questions[0]!.id;
    const answered = await faqAdminChange(ACME, { op: "answer", id, answer: "They buy fastest." }, { db });
    expect((answered.body as { questions: Array<{ answerBy: string }> }).questions[0]!.answerBy).toBe("You");
    expect((await faqAdminChange(FERNHILL, { op: "remove", id }, { db })).status).toBe(404);
    expect((await faqAdminChange(ACME, { op: "remove", id }, { db })).body).toEqual({ questions: [] });
    expect((await faqAdminChange(ACME, { op: "rename", id }, { db })).status).toBe(400);
  });
});
