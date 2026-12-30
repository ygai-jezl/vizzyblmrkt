import { describe, expect, it } from "vitest";
import { introProblem } from "./intro";

// What an intro may take from the brand's skills (BRAND_SKILLS_WRITERS_ENABLED, Work task 86): a
// length of time the skill offers or asks for, offered or asked for, and never a claim about the business.

const FACTS = { brand: "Acme", firstName: "Jo", firm: "Oak Fund", routeIn: "", fund: [], deckTitle: "Acme seed", cover: "Fewer missed appointments", numbers: ["Clinics: 40"] };
const problem = (body: string, skill: string, subject = "") => introProblem({ subject, body }, FACTS, [], skill);

describe("a length of time in an investor intro", () => {
  it("may be offered or asked for as the skill says, however either writes it", () => {
    for (const [skill, body] of [
      ["Offer 6 weeks of updates before any call.", "Could I send you 6 weeks of updates?"],
      ["Offer six weeks of updates.", "I can send you 6 weeks of updates."],
      ["Offer 4\u20136 weeks of updates.", "I'd love to send updates for 4 to 6 weeks."],
      ["Offer 4-6 weeks of updates.", "Happy to send you 4-6 weeks of updates."],
      ["Send updates for between 4 and 6 weeks.", "May I send you updates for between 4 and 6 weeks?"],
      ["Offer a 90 second demo.", "Could I send you a 90-second demo?"],
      ["Say you reply within 2 working days.", "I'll reply within 2 business days."],
      ["Ask for a 1.5 hour session.", "Would you join us for a 1.5 hour session?"],
      ["Reply within 48 hrs.", "We'll always reply within 48 hours."],
      ["Ask for twenty-minute slots.", "Are you free for 20 minutes next week?"],
      ["Offer ninety days of updates.", "Let me send you 90 days of updates."],
      ["Ask for forty-five minutes.", "Do you have 45 minutes this week?"],
      ["End by asking if they'd take a monthly update for 6 months.", "Would you take a monthly update for 6 months?"],
      ["Invite them to visit a bakery for half a day.", "Would you like to spend half a day at a bakery?"],
      ["Suggest a 10\u201315 minute call.", "Would a 10 to 15 minute call suit you?"],
      ["Offer an hour on site.", "If you have 1 hour, come and see a clinic."],
      ["End with a small ask, for example 20 minutes next week.", "Could we find 20 minutes next week?"],
      ["Ask for 20 minutes.", "Is there a good time for 20 minutes next week?"],
      ["Offer 6 weeks of updates.", "Would 6 weeks of short updates be useful?"],
      ["Offer 6 weeks of updates.", "You'd get one short email a week for 6 weeks."],
      ["Ask for 20 minutes next week.", "20 minutes next week?"],
      ["Ask for 20 minutes next week.", "Let's find 20 minutes next week."],
      ["Ask for 20 minutes next week.", "How about 20 minutes next week?"],
      ["Ask for one small thing: 20 minutes next week.", "Any chance of 20 minutes next week?"],
      ["Ask for 20 minutes.", "Could we talk next week? 20 minutes is plenty."],
      ["Ask for half an hour.", "Could we find 30 minutes next week?"],
      ["Link our 90 second demo.", "Here is our 90-second demo."],
      ["Offer 6 weeks of updates.", "We send investors 6 weeks of updates before we ask for anything."],
      ["Offer 6 weeks of updates.", "I'm offering 6 weeks of short updates."],
      ["Say we reply within 2 working days.", "We reply within 2 working days."],
      // What rules a length out has to be about that length.
      ["Never ask for more than 20 minutes.", "Could I have 20 minutes next week?"],
      ["Don't ask for a call, offer 6 weeks of updates.", "Could I send you 6 weeks of updates?"],
      ["Do not push but offer 6 weeks of updates.", "Could I send you 6 weeks of updates?"],
      ["Don't forget to offer 6 weeks of updates.", "Could I send you 6 weeks of updates?"],
      ["Don't ask for a call: offer 6 weeks of updates.", "Could I send you 6 weeks of updates?"],
      ["Don't ask for a call and offer 6 weeks of updates.", "Could I send you 6 weeks of updates?"],
      ["If they can't meet offer 6 weeks of updates.", "Could I send you 6 weeks of updates?"],
      ["Investors who don't know us get 6 weeks of updates.", "Could I send you 6 weeks of updates?"],
      ["The call must not exceed 20 minutes.", "Could we find 20 minutes next week?"],
      ["Never go above 20 minutes.", "Could we find 20 minutes next week?"],
      ["Offer 6 weeks of updates, never a call.", "Could I send you 6 weeks of updates?"],
      ["Tell the client what they get: 6 weeks of updates.", "Could I send you 6 weeks of updates?"],
    ] as const) expect.soft(problem(body, skill), `${skill} / ${body}`).toBeNull();
    expect(problem("Could I send you 6 weeks of updates?", "Offer 6 weeks of updates.", "6 weeks of updates from Acme")).toBeNull();
  });

  it("is a claim like any other when it is about the business, wherever the skill has it", () => {
    for (const [skill, body] of [
      ["Never say we save clinics 10 hours a week, that was one pilot.", "We save clinics 10 hours a week."],
      ["Never say we save clinics 10 hours a week, that was one pilot.", "Could I show you how we save clinics 10 hours a week?"],
      ["Don't mention we have 18 months of runway.", "We have 18 months of runway."],
      ["What not to say\n- We have 18 months of runway", "We have 18 months of runway."],
      ["Never say we close in 3 weeks.", "We close the round in 3 weeks."],
      ["Never say: we close in 3 weeks.", "Could we talk before we close in 3 weeks?"],
      ["Example: customers pay back in 3 months.", "Customers pay back in 3 months."],
      // A length the skill only states is no offer, however the draft words it.
      ["Say what we do: we save clinics 10 hours a week.", "I'd love to show you how we save clinics 10 hours a week."],
      ["Example: customers pay back in 3 months.", "Could I show you how customers pay back in 3 months?"],
      ["Example: customers pay back in 3 months.", "Customers pay back in 3 months, and I'd love to send you our deck."],
      ["Never mention our runway, which is 18 months.", "I'd love to talk while we have 18 months of runway."],
      ["Don't say:\n- We save clinics 10 hours a week", "Could I show you how we save clinics 10 hours a week?"],
      ["18 months of runway: never mention it.", "I'd love to talk while we have 18 months of runway."],
      ["Leave out the pilot result (10 hours a week saved).", "Could I show you how we save clinics 10 hours a week?"],
      ["Never say we save more than 10 hours a week.", "Could I show you how we save clinics 10 hours a week?"],
      ["Each call saves a clinic 10 minutes.", "Could I show you how each call saves a clinic 10 minutes?"],
      ["Average booking takes 2 minutes.", "Could I show you a booking that takes 2 minutes?"],
      ["Mention that we launched 6 months ago.", "I'd love to tell you how we launched 6 months ago."],
      ["Say we close in 3 weeks and ask for a call.", "Could we talk before we close in 3 weeks?"],
      ["Never offer 8 weeks of updates.", "Could I send you 8 weeks of updates?"],
      ["We don't offer 8 weeks of updates any more.", "Could I send you 8 weeks of updates?"],
      ["Offer 6 weeks of updates.", "Clinics wait 6 weeks less."],
      ["Offer 6 weeks of updates.", "We can cut waiting by 6 weeks."],
      ["Offer 6 weeks of updates.", "Could I send you updates? Clinics wait 6 weeks less."],
    ] as const) expect.soft(problem(body, skill), `${skill} / ${body}`).toBe("figure");
    // The subject is a sentence like the others, whatever the body offers.
    expect(problem("Could I send you 6 weeks of updates?", "Offer 6 weeks of updates.", "Clinics wait 6 weeks less")).toBe("figure");
  });

  it("is only the one the skill has, and leaves every other figure to the deck", () => {
    for (const [skill, body] of [
      ["Offer 6 weeks of updates.", "Could I send you 60 weeks of updates?"],
      ["Offer 6 weeks of updates.", "Could I send you 6 months of updates?"],
      ["Offer 6 weeks of updates.", "Could I send you updates for 4 to 6 weeks?"],
      ["Offer 6 weeks of updates.", "Could I show you 6 clinics?"],
      ["Offer 6 weeks of updates.", "Could I tell you how we made £1.6 weeks in?"],
      // The length goes, and what is left never turns a count into a year.
      ["Offer 6 weeks of updates.", "Could I show you how in 6 weeks 2000 clinics joined?"],
      ["Offer 6 weeks of updates for £2m.", "Could I send you 6 weeks of updates on our £2m?"],
    ] as const) expect.soft(problem(body, skill), `${skill} / ${body}`).toBe("figure");
    expect(problem("Could I send you 6 weeks of updates from our 40 clinics?", "Offer 6 weeks of updates.")).toBeNull();
    expect(problem("Could I send you 6 weeks of updates \u2014 all short?", "Offer 6 weeks of updates.")).toBe("dashes");
    expect(problem("Could I send you 6 weeks of updates?", "")).toBe("figure");
  });

  it("reads a long skill with no full stops quickly", () => {
    const began = performance.now();
    expect(problem("Could I send you 6 weeks of updates?", `${"never ".repeat(2500)}, ${"offer 6 weeks ".repeat(2500)}`)).toBeNull();
    expect(performance.now() - began).toBeLessThan(2000);
  });
});
