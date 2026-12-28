import { describe, expect, it } from "vitest";
import type { FollowUpFacts } from "./followUp";
import { followUpProblem, followUpWords } from "./followUpChecks";

/** What a drafted follow-up may not say (RAISE_FOLLOWUP_DRAFTS_ENABLED). Made-up people only. */

const f = (o: Partial<FollowUpFacts> = {}): FollowUpFacts => ({ waiting: true, says: [], sent: 1, lastDay: "1 December", emailed: true, onLinkedIn: false, first: null, last: null, news: "", changed: [], numbers: undefined, ...o });
const problem = (body: string, news = "", cover = "Planting plans for small nurseries") => followUpProblem({ subject: "Acme", body }, f({ news }), { cover });
const all = (bodies: string[], is: string | null, news = "") => {
  for (const body of bodies) expect(problem(body, news), body).toBe(is);
};

describe("that they answered, met the founder or did something with it", () => {
  it("is refused when nothing says so", () => {
    all(
      [
        "Hi Jo, thanks for getting back to me.",
        "Thank you for your feedback.",
        "Thanks for your very kind reply.",
        "Thanks again for the chat.",
        "Thank you for taking the time.",
        "Thanks for reading my note.",
        "Thanks for accepting my request.",
        "Great speaking with you.",
        "Hi Jo,\n\nGood to meet you.",
        "It was lovely to meet you.",
        "It was a pleasure to meet you.",
        "After speaking with you, two shops joined.",
        "Picking up our conversation from 1 December.",
        "As discussed, here is the deck.",
        "As you know, we help nurseries.",
        "As promised, the deck is ready.",
        "I saw you opened the deck.",
        "You mentioned pricing.",
        "You\u2019ve asked about churn.",
        "You've already read the deck.",
        "You kindly shared some thoughts.",
        "You got back to me on 1 December.",
        "Glad you found the deck useful.",
        "The deck was viewed on 1 December.",
        "Our last call was useful.",
        "Following on from our call.",
        "Since our last chat, two shops joined.",
        "Since we last spoke, two shops joined.",
        "When we met, two shops were on trial.",
        "We spoke about nurseries.",
        "Following your feedback, we changed the plan and would love a call.",
        "In answer to your question, we have two shops.",
        "Your feedback was helpful.",
        "I appreciated your reply.",
        "Your interest means a lot.",
      ],
      "answered",
    );
  });

  it("leaves ordinary words alone", () => {
    all(
      [
        "It would be great to meet. Would a short call be useful?",
        "It would be a pleasure to meet you.",
        "Could we have a short call?",
        "Do say if you'd like the deck.",
        "I'd love your feedback.",
        "I'd be glad of your view, and your advice would help.",
        "I look forward to your reply.",
        "Shall I send the deck to your email?",
        "Not sure if you saw my note of 1 December.",
        "Have you seen the deck?",
        "Did you get a chance to look?",
        "If you've read it and it isn't a fit, just say so.",
        "In case you missed it, I wrote on 1 December about Acme.",
        "Hope you enjoyed the holidays.",
        "Happy to answer your questions.",
        "Is there anything you need to see from me?",
        "Thanks for your time.",
        "Thanks for reading.",
        "Our chat widget is live in two shops.",
        "Our call centre customers love it.",
        "We talked to 40 shops this month.",
        "It would be good to hear what you think.",
        "Would a short call be useful?",
      ],
      null,
    );
  });

  it("is let through only as far as the founder's own news goes", () => {
    all(["Hi Jo, great speaking with you at the fair."], null, "Great speaking at the fair");
    all(["You asked about churn. It is 4%."], null, "They replied asking for our churn. It is 4%");
    all(["Thanks for your reply."], null, "Jo replied and wants the forecast");
    all(["It was great to meet you."], null, "We met at the plant fair");
    // One thing they did says nothing of another.
    all(["You asked about churn, and you said you liked the deck."], "answered", "They asked about churn");
  });
});

describe("a file with it", () => {
  it("is refused unless the news has one; an offer to attach it isn't one", () => {
    all(["I've attached the deck.", "The deck is attached.", "I attach the deck.", "See the attachment.", "Deck enclosed."], "attached");
    all(["Happy to attach the deck if useful.", "Shall I attach it?"], null);
    all(["See the attachment."], null, "New attachment for the plough");
  });
});

describe("a day", () => {
  it("is the one the founder last wrote on, or one in their news", () => {
    all(["I wrote on 14 November about Acme.", "I wrote on the 3rd of December.", "We open on 9 January."], "day");
    all(["I wrote on 1 December about Acme.", "I wrote on December 1st about Acme.", "I wrote on the 1st of December.", "My note of 1 Dec said more.", "We may open 3 more."], null);
    all(["We open on 9 January.", "We open on the 9th of January."], null, "The shop opens 9 Jan");
  });

  it("for when they wrote is only ever that one, whatever their news says happened when", () => {
    const news = "Two shops started a trial last week, on Monday 7 December";
    all(["Two shops started a trial last week."], null, news);
    all(["I wrote on 1 December about Acme, and two shops started a trial last week."], null, news);
    all(["I wrote last week about Acme.", "Last week I wrote about Acme.", "I wrote on Monday about Acme.", "I wrote on 7 December about Acme.", "I sent you a note last week."], "day", news);
    all(["I wrote on Monday.", "I emailed you in November.", "I wrote early December."], "day");
    all(["We sent 40 trays in November.", "Could we talk on Monday?"], null);
  });

  it("counted back from today is refused unless the news has it", () => {
    all(["I wrote two weeks ago.", "I wrote yesterday.", "We opened a few days ago.", "We opened ten days ago.", "We opened a fortnight ago.", "We opened last month."], "day");
    all(["We opened last week."], null, "The shop opened last week");
    all(["We opened last month."], "day", "The shop opened last week");
  });
});

describe("the round's size", () => {
  it("is refused, unless the news has it", () => {
    all(["We're raising £750k, up from £500k.", "It's a £500k round.", "We've opened a seed round of £1.2m.", "Raising £750k now.", "Seed Round of £1.2m is open.", "We are seeking £750k.", "We're raising 750k.", "We've raised £200k so far."], "terms");
    all(["We're raising our seed round. Would a call be useful?", "We're raising our seed round and revenue has gone from £12k to £14k."], null);
    all(["We've raised £200k so far."], null, "We've raised £200k from local shops");
  });

  it("isn't what a brand that helps others raise does, and its own is never let out by its cover", () => {
    expect(problem("Schools raise £2m a year with Acme.", "", "Acme helps schools raise £1m")).toBeNull();
    expect(problem("We're raising £750k.", "", "Acme helps schools raise £1m")).toBe("terms");
    expect(problem("We're raising £750k.", "", "Planting plans. Raising £750k.")).toBe("terms");
  });
});

describe("words that aren't figures", () => {
  const plain = (t: string) => followUpWords(t, { lastDay: "1 December" });

  it("are the day with its year, and how long a call they ask for", () => {
    expect(plain("I wrote on 1 December 2026.")).toBe("I wrote on 1 December.");
    for (const t of ["Would 20 minutes next week be useful?", "Could we find 15 to 20 minutes?", "I'd love 15 minutes to walk you through it.", "Can you spare just 20 minutes.", "20 minutes of your time would help."]) expect(plain(t), t).not.toMatch(/\d/);
    for (const t of ["Acme saves nurseries 20 minutes a day.", "Nurseries love saving 20 minutes a day."]) expect(plain(t), t).toBe(t);
  });
});

describe("that there is no news", () => {
  it("is refused, as it gives an investor no reason to read on", () => {
    all(
      [
        "I have no new updates, so this is just a short follow-up.",
        "With no new updates to report, this is simply a follow-up.",
        "No news since then.",
        "I don't have any news yet.",
        "I don\u2019t have an update.",
        "There's nothing new to report.",
        "Not much has changed.",
        "Nothing to add on my side.",
        "Nothing new since then.",
        "Little has changed since December.",
      ],
      "nothing_new",
    );
  });

  it("leaves a plain follow-up, real news and what the brand does alone", () => {
    all(["I'm following up on my note of 1 December.", "One new thing: two shops joined.", "Shops run it with no new staff.", "Nothing gets lost between seasons.", "It takes little time to set up.", "There is no need to update spreadsheets.", "It keeps stock right without manual updates.", "There is nothing new to install.", "Nurseries buy little new stock in winter.", "Happy to share news as it comes."], null);
    expect(problem("No news on the pilot yet, and two shops joined.", "No news on the pilot yet")).toBeNull();
  });
});

it("reads a long hostile message quickly", () => {
  const started = performance.now();
  for (const bit of ["your ", "you really ", "thanks so ", "we're raising ", "a b c ", "our last ", "1 to ", "no a ", "nothing a "]) problem(bit.repeat(Math.ceil(4000 / bit.length)));
  expect(performance.now() - started).toBeLessThan(3000);
});
