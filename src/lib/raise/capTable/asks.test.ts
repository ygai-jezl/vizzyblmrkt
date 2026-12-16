import { describe, expect, it } from "vitest";
import { SITE_LANGS } from "@/lib/site/langs";
import { ASK_LANGS, asksAboutMoney, capLikeSentences } from "./asks";

// Which application questions are offered the cap table's figures: phrases about money, never an
// everyday word on its own, in each language the site and its assets are written in.

describe("which application questions are offered the cap table's figures", () => {
  it("reads every language the site and its assets are written in", () => {
    expect([...ASK_LANGS].sort()).toEqual([...SITE_LANGS].sort());
  });

  it.each([
    "How much have you raised to date?",
    "List your previous funding rounds.",
    "What is your current valuation?",
    "Describe your cap table and the option pool.",
    "Have you raised a SAFE or convertible note?",
    "Who are your investors?",
    "What was your post money valuation at the seed round?",
    "Describe your financing history.",
    "Have you taken any outside capital?",
    "What is your ownership structure?",
    "Describe the shareholding of the company.",
    "What percentage do the founders own?",
    "Are you bootstrapped or venture backed?",
    "How much equity are you offering?",
    "Is this a pre-seed or Series A company?",
    "Who owns the company today?",
  ])("offers them to %s", (q) => expect(asksAboutMoney(q)).toBe(true));

  it.each([
    "Share a demo video of your product.",
    "How do you keep patient data safe?",
    "Is your product safe for children?",
    "What is your market share?",
    "Describe your approach to equity and inclusion.",
    "How many rounds of user testing have you run?",
    "How will you raise awareness of your brand?",
    "How have you invested in team culture?",
    "Is your business year-round or seasonal?",
    "Who owns your customers' data?",
    "What problem are you solving?",
    "Tell us about your team.",
    "How many customers do you have?",
    "What makes you different from competitors?",
    "Describe your traction in the last 12 months.",
    "Do you offer property valuations?",
    "Which series of experiments did you run?",
  ])("never offers them to %s", (q) => expect(asksAboutMoney(q)).toBe(false));

  it.each([
    // German
    "Wie viel Kapital haben Sie bisher aufgenommen?",
    "Beschreiben Sie Ihre bisherigen Finanzierungsrunden.",
    "Wer sind Ihre Investoren?",
    "Wie sieht Ihre Gesellschafterstruktur aus?",
    "Wie hoch ist die Unternehmensbewertung?",
    // French
    "Combien avez-vous levé jusqu'à présent ?",
    "Décrivez vos tours de financement précédents.",
    "Qui sont vos investisseurs ?",
    "Quelle est la répartition du capital ?",
    "Quelle est votre valorisation actuelle ?",
    // Spanish
    "¿Cuánto capital han levantado hasta la fecha?",
    "Describa sus rondas de financiación anteriores.",
    "¿Quiénes son sus inversores?",
    "¿Cuál es la estructura accionarial?",
    "¿Cuál es la valoración actual de la empresa?",
    // Japanese and Arabic
    "これまでの資金調達の状況を教えてください。",
    "ما هي جولات التمويل السابقة؟",
  ])("offers them to %s", (q) => expect(asksAboutMoney(q)).toBe(true));

  it.each([
    // German: a rating is not a valuation.
    "Wie sind Ihre Kundenbewertungen?",
    "Teilen Sie ein Demo-Video.",
    "Wie schützen Sie Patientendaten?",
    // French: recovery of waste is not a valuation.
    "Comment gérez-vous la valorisation des déchets ?",
    "Partagez une vidéo de démonstration.",
    // Spanish: a customer rating is not a valuation.
    "¿Cuál es la valoración de sus clientes?",
    "Comparta un vídeo de demostración.",
    // Japanese and Arabic
    "あなたのチームについて教えてください。",
    "ما هي المشكلة التي تحلها؟",
  ])("never offers them to %s", (q) => expect(asksAboutMoney(q)).toBe(false));
});

describe("the sentences of an answer whose figures may be the cap table's, while its read is late", () => {
  it("keeps sentences about money or a cap table figure, and only those", () => {
    const answer = [
      "We raised $500,000 in SAFEs.",
      "Our valuation is $9,000,000.",
      "The fair market value is $1.20 a share.",
      "There are two classes of shares.",
      "We have 10,000,000 fully diluted shares.",
      "Our team has 14 people.",
      "We serve 7,500 users.",
    ].join(" ");
    expect(capLikeSentences(answer)).toEqual([
      "We raised $500,000 in SAFEs.",
      "Our valuation is $9,000,000.",
      "The fair market value is $1.20 a share.",
      "There are two classes of shares.",
      "We have 10,000,000 fully diluted shares.",
    ]);
  });
});
