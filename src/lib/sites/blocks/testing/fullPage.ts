import { BLOCK_LIMITS, PageDraftSchema, type PageDraft } from "../schema";

/**
 * A made-up page with every block this build knows, every field at its limit and every list at
 * its longest: what the weight and body limits are measured against, and what the accessibility
 * tests draw. A plant shop's words, padded to each limit.
 */
export function fullPage(look: string): PageDraft {
  const pad = (text: string, max: number) => text.padEnd(max, ".").slice(0, max);
  const many = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));
  return PageDraftSchema.parse({
    look,
    blocks: [
      {
        id: "hero",
        kind: "hero",
        eyebrow: pad("Fernhill Sensor", BLOCK_LIMITS.eyebrow),
        heading: pad("Plants that tell you when they're thirsty", BLOCK_LIMITS.heading),
        lede: pad("A small sensor for each pot", BLOCK_LIMITS.lede),
        button: pad("Save my place", BLOCK_LIMITS.button),
      },
      { id: "waitlist", kind: "waitlist", heading: pad("Be first in line", BLOCK_LIMITS.waitlistHeading), line: pad("We'll tell you when it's ready", BLOCK_LIMITS.waitlistLine) },
      { id: "problem", kind: "problem", hidden: false, heading: pad("Plants die of guesswork", BLOCK_LIMITS.sectionHeading), body: pad("Most houseplants are watered too much or too little", BLOCK_LIMITS.paragraph) },
      {
        id: "how_it_works",
        kind: "how_it_works",
        hidden: false,
        heading: pad("How it works", BLOCK_LIMITS.sectionHeading),
        steps: many(BLOCK_LIMITS.steps, (i) => ({ title: pad(`Step ${i + 1}`, BLOCK_LIMITS.stepTitle), line: pad("Push the sensor into the soil", BLOCK_LIMITS.stepLine) })),
      },
      {
        id: "benefits",
        kind: "benefits",
        hidden: false,
        heading: pad("What you get", BLOCK_LIMITS.sectionHeading),
        items: many(BLOCK_LIMITS.benefits, (i) => ({ title: pad(`Benefit ${i + 1}`, BLOCK_LIMITS.benefitTitle), line: pad("A nudge on your phone before the leaves droop", BLOCK_LIMITS.benefitLine) })),
      },
      { id: "count", kind: "count", hidden: false, line: pad("Join {count} others", BLOCK_LIMITS.countLine) },
      {
        id: "proof",
        kind: "proof",
        hidden: false,
        quotes: many(BLOCK_LIMITS.quotes, (i) => ({ quote: pad("My fern finally made it through winter", BLOCK_LIMITS.quote), name: pad(`Grower ${i + 1}`, BLOCK_LIMITS.quoteName), from: pad("Leeds", BLOCK_LIMITS.quoteFrom) })),
      },
      {
        id: "faq",
        kind: "faq",
        hidden: false,
        items: many(BLOCK_LIMITS.questions, (i) => ({ question: pad(`Question ${i + 1}`, BLOCK_LIMITS.question), answer: pad("Yes, it runs for a year on one battery", BLOCK_LIMITS.answer) })),
      },
      { id: "leaderboard", kind: "leaderboard", hidden: false, heading: pad("Top inviters", BLOCK_LIMITS.shortHeading), line: pad("Invite friends to move up the list", BLOCK_LIMITS.shortLine) },
      { id: "status_check", kind: "status_check", hidden: false, heading: pad("Already on the list?", BLOCK_LIMITS.shortHeading), line: pad("Check your place with your email", BLOCK_LIMITS.shortLine) },
      { id: "footer", kind: "footer", line: pad("Fernhill Plants", BLOCK_LIMITS.footerLine), contact: "hello@fernhill.example" },
    ],
  });
}
