import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Campaign, Question } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import { evaluateCondition } from "@/lib/journey/conditions";
import { personReadOnly } from "@/lib/audience/readOnlyFields";
import { PageSignupInputSchema, SignupInputSchema, validateSignupAgainstCampaign } from "./signupInput";
import { createSignup } from "./signupService";

// Work task 87: from what a visitor sends, through the check and the sign-up, to a journey and the person's page.
const TREATS: Question = { question_value: "Which treats?", optional: false, answer_value: ["Chews", "Biscuits", "Bones"], id: "q_aaaaaaaa", ask: "several", was: ["Treats?"] };
const PAY: Question = { question_value: "What would you pay?", optional: true, answer_value: ["£8", "£12"], id: "q_bbbbbbbb", ask: "price", currency: "GBP", amounts: [800, 1200] };
const campaign = { id: "biscuits", tenantId: "ten_A", waitlistName: "Biscuits", requiredContactDetail: "EMAIL", usesFirstnameLastname: false, usesSignupVerification: false, spotsToMoveUponReferral: 10, questions: [TREATS, PAY] } as unknown as Campaign;
const ctx = { tenantId: "ten_A", region: "us", source: "idtoken" } as never;
const ask = (answers: object[]) => validateSignupAgainstCampaign(campaign, SignupInputSchema.parse({ email: "ana@example.com", answers }));

describe("the answers a sign-up may send", () => {
  it("takes several to one question, by its id or by any words it had", () => {
    expect(ask([{ question_value: "Which treats?", answer_value: "Chews" }, { question_value: "Which treats?", answer_value: "Bones" }]).ok).toBe(true);
    // A page opened before the question was reworded, and one built elsewhere that sends the id.
    expect(ask([{ question_value: "Treats?", answer_value: "Chews" }]).ok).toBe(true);
    expect(ask([{ question_value: "anything", question_id: "q_aaaaaaaa", answer_value: "Chews" }]).ok).toBe(true);
  });
  it("still refuses what the form never asked", () => {
    expect(ask([{ question_value: "Which treats?", answer_value: "Steak" }]).errors).toEqual(["invalid option for: Which treats?"]);
    expect(ask([{ question_value: "Your age?", answer_value: "40" }]).errors).toEqual(["unknown question: Your age?", "missing answer for: Which treats?"]);
    expect(ask([{ question_value: "What would you pay?", answer_value: "£9" }]).errors).toContain("invalid option for: What would you pay?");
  });
  it("lets people join where two questions say the same words", () => {
    const name = (over: object) => ({ question_value: "Pet's name?", optional: false, answer_value: null, ...over }) as Question;
    const send = (questions: Question[], answers: object[]) => validateSignupAgainstCampaign({ ...campaign, questions } as Campaign, SignupInputSchema.parse({ email: "ana@example.com", answers })).errors;
    const said = (answer_value: string, over: object = {}) => ({ question_value: "Pet's name?", answer_value, ...over });
    // From before ids, and from a page that sends none.
    expect(send([name({}), name({})], [said("Rex"), said("Mo")])).toEqual([]);
    expect(send([name({ id: "q_cccccccc" }), name({ id: "q_dddddddd" })], [said("Rex"), said("Mo")])).toEqual([]);
    expect(send([name({ answer_value: ["Rex"] }), name({})], [said("Rex"), said("Mo")])).toEqual([]);
    expect(send([name({ answer_value: ["Rex"] }), name({ answer_value: ["Mo"] })], [said("Jip")])).toEqual(["invalid option for: Pet's name?"]);
    // With its id, an answer is to that one alone.
    expect(send([name({ id: "q_cccccccc" }), name({ id: "q_dddddddd" })], [said("Rex", { question_id: "q_cccccccc" })])).toEqual(["missing answer for: Pet's name?"]);
  });
  it("has room for ten questions that take every one of twenty choices, on a page with a key too", () => {
    const answers = Array.from({ length: 200 }, (_, i) => ({ question_value: "Q", answer_value: String(i) }));
    for (const schema of [SignupInputSchema, PageSignupInputSchema]) {
      expect(schema.safeParse({ email: "ana@example.com", answers }).success).toBe(true);
      expect(schema.safeParse({ email: "ana@example.com", answers: [...answers, answers[0]] }).success).toBe(false);
    }
  });
});

it("keeps them on the sign-up, where a journey and the person's page read them", async () => {
  const db = new FakeFirestore();
  const input = SignupInputSchema.parse({
    email: "ana@example.com",
    answers: [
      { question_value: "Treats?", answer_value: "Chews" },
      { question_value: "Treats?", answer_value: "Bones" },
      { question_value: "What would you pay?", answer_value: "£12" },
    ],
  });
  const { signup } = await createSignup(ctx, campaign, input, { db });
  expect(signup.answers).toEqual([
    { question_value: "Treats?", optional: false, answer_value: "Chews", question_id: "q_aaaaaaaa" },
    { question_value: "Treats?", optional: false, answer_value: "Bones", question_id: "q_aaaaaaaa" },
    { question_value: "What would you pay?", optional: true, answer_value: "£12", question_id: "q_bbbbbbbb", amount: 1200, currency: "GBP" },
  ]);

  // "is" is any of them, "is not" is none of them, whichever words the rule was made with.
  const rule = (operator: "eq" | "neq" | "contains", value: string, questionValue = "Which treats?", s: Partial<Signup> = signup) =>
    evaluateCondition({ field: "surveyAnswer", operator, value, questionValue }, { signup: s as Signup, campaign });
  expect([rule("eq", "Bones"), rule("eq", "Biscuits"), rule("neq", "Bones"), rule("neq", "Biscuits"), rule("contains", "bone")]).toEqual([true, false, false, true, true]);
  expect(rule("eq", "Bones", "Treats?")).toBe(true);
  // Somebody who didn't answer "is not" anything, as before.
  expect([rule("neq", "Bones", "Which treats?", {}), rule("eq", "Bones", "Which treats?", {})]).toEqual([true, false]);

  const { values } = personReadOnly({ signups: [{ signup, launchName: "Biscuits" }], products: [], users: [], connections: new Map(), company: null });
  expect(values.map((v) => [v.label, v.value])).toEqual([
    ["Treats?", "Chews, Bones"],
    ["What would you pay?", "£12"],
  ]);
});
