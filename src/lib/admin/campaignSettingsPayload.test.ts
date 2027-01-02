import { describe, it, expect } from "vitest";
import { buildSettingsPayload, questionErrors, toUiQuestion, type UiQuestion } from "./campaignSettingsPayload";
import { defaultCampaignSettings, type CampaignSettings } from "./campaignSettings";

const row = (over: Partial<UiQuestion> = {}): UiQuestion => ({ ...toUiQuestion(null, "row"), question_value: "What would you pay?", ...over });
const priced = (pricesText: string, currency = "GBP") => row({ how: "price", currency, pricesText });

function form(overrides: Partial<CampaignSettings> = {}): CampaignSettings {
  return { ...defaultCampaignSettings(), ...overrides };
}

describe("buildSettingsPayload", () => {
  it("sends an explicit '' (never undefined) for a cleared/unset productName", () => {
    // defaultCampaignSettings omits productName → undefined.
    const unset = buildSettingsPayload(form(), [], "");
    expect("productName" in unset).toBe(true);
    expect(unset.productName).toBe("");

    // Whitespace-only clears to "" too (so the Firestore merge overwrites).
    const blank = buildSettingsPayload(form({ productName: "   " }), [], "");
    expect(blank.productName).toBe("");
  });

  it("trims a set productName", () => {
    const payload = buildSettingsPayload(form({ productName: "  Acme Pro  " }), [], "");
    expect(payload.productName).toBe("Acme Pro");
  });

  it("applies the same explicit-'' clearing to the other optional text fields", () => {
    const payload = buildSettingsPayload(
      form({
        waitlistName: "  Acme Beta  ",
        twitterMessage: "   ",
        waitlistUrlLocation: "   ",
        strategy: { ...defaultCampaignSettings().strategy, customToneInstructions: "  " },
        offboardingEmail: { enabled: true, subject: "  ", body: "  " },
      }),
      [],
      "",
    );
    expect(payload.waitlistName).toBe("Acme Beta");
    expect(payload.twitterMessage).toBe("");
    expect(payload.waitlistUrlLocation).toBeNull(); // blank URL → null, not ""
    expect(payload.strategy.customToneInstructions).toBe("");
    expect(payload.offboardingEmail.subject).toBe("");
    expect(payload.offboardingEmail.body).toBe("");
  });

  it("sends who it's for and the tone only when a person picked them, with the mark", () => {
    const { strategy } = defaultCampaignSettings();
    const none = buildSettingsPayload(form(), [], "").strategy;
    for (const field of ["targetAudience", "brandTone", "chosen"]) expect(none).not.toHaveProperty(field);
    const picked = buildSettingsPayload(form({ strategy: { ...strategy, targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", chosen: ["audience"] } }), [], "").strategy;
    expect(picked).toMatchObject({ targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", chosen: ["audience"] });
    expect(picked).not.toHaveProperty("brandTone");
  });

  it("normalises questions and probe topics (trims, drops blanks)", () => {
    const questions: UiQuestion[] = [
      row({ question_value: "  Why?  " }),
      row({ question_value: "Pick", optional: false, how: "one", optionsText: "A\n  \nB " }),
    ];
    const payload = buildSettingsPayload(form(), questions, "budget\n\n  timeline  ");
    expect(payload.questions).toEqual([
      { question_value: "Why?", optional: true, answer_value: null },
      { question_value: "Pick", optional: false, answer_value: ["A", "B"] },
    ]);
    expect(payload.aiConversation.probeTopics).toEqual(["budget", "timeline"]);
  });
});

describe("how a question is answered (IDEA_SIGNALS_ENABLED)", () => {
  const sends = (...questions: UiQuestion[]) => buildSettingsPayload(form(), questions, "").questions;

  it("sends a question back as it came, whichever way it is answered", () => {
    const stored = [
      { id: "q_aaaaaaaa", question_value: "What breed is your dog?", optional: true, answer_value: null },
      { id: "q_bbbbbbbb", question_value: "Where do you shop?", optional: false, answer_value: ["Online", "In town"] },
      { id: "q_cccccccc", question_value: "Which treats?", optional: true, answer_value: ["Chews", "Biscuits"], ask: "several" as const },
    ];
    expect(sends(...stored.map((q, i) => toUiQuestion(q, String(i))))).toEqual(stored);
  });

  it("sends a price as amounts, and leaves its labels to the server", () => {
    const stored = { id: "q_dddddddd", question_value: "What would you pay?", optional: true, answer_value: ["£7.50", "£12"], ask: "price" as const, currency: "GBP", amounts: [750, 1200] };
    const ui = toUiQuestion(stored, "1");
    expect(ui).toMatchObject({ how: "price", currency: "GBP", pricesText: "7.50\n12", optionsText: "" });
    expect(sends(ui)).toEqual([{ ...stored, answer_value: null }]);
    expect(sends(priced("£8\n\n 12 \n£12.00"))).toEqual([{ question_value: "What would you pay?", optional: true, answer_value: null, ask: "price", currency: "GBP", amounts: [800, 1200] }]);
  });

  it("starts a new price in the currency the idea's own price is in", () => {
    expect(toUiQuestion(null, "1", "€35 a person").currency).toBe("EUR");
    expect(toUiQuestion(null, "1", "£12 a box").currency).toBe("GBP");
    expect(toUiQuestion(null, "1", null).currency).toBe("GBP");
    // Also one that was asked another way and is turned into a price.
    expect(toUiQuestion({ question_value: "What would you pay?", optional: true, answer_value: null }, "1", "€35 a person").currency).toBe("EUR");
  });

  it("sends a choice typed twice once, where several can be picked", () => {
    expect(sends(row({ how: "several", optionsText: "Chews\nBiscuits\n Chews " }))[0]!.answer_value).toEqual(["Chews", "Biscuits"]);
    expect(questionErrors([row({ how: "several", optionsText: "Chews\n Chews " })])).toEqual(["“What would you pay?”: Add at least two choices, one per line."]);
    // One the founder already has, which has always saved as typed.
    expect(sends(row({ how: "one", optionsText: "Chews\nChews" }))[0]!.answer_value).toEqual(["Chews", "Chews"]);
  });

  it("says what stops a save, naming the question, and nothing where all is well", () => {
    expect(questionErrors([row(), row({ how: "one", optionsText: "" }), row({ how: "several", optionsText: "A\nB" }), priced("8\n12")])).toEqual([]);
    expect(questionErrors([row({ how: "several", optionsText: "A" })])).toEqual(["“What would you pay?”: Add at least two choices, one per line."]);
    expect(questionErrors([priced("8\nabout twelve")])).toEqual(["“What would you pay?”: “about twelve” isn't a price we can read. Type a number, such as 12 or 7.50."]);
    // The same price written twice is one price.
    expect(questionErrors([{ ...priced("12\n£12.00"), question_value: " " }])).toEqual(["A question: Add at least two prices, one per line."]);
    expect(questionErrors([priced(Array.from({ length: 11 }, (_, i) => i + 1).join("\n"))])[0]).toContain("up to 10 prices");
    expect(questionErrors([row({ how: "several", optionsText: Array.from({ length: 21 }, (_, i) => `C${i}`).join("\n") })])[0]).toContain("up to 20 choices");
  });
});
