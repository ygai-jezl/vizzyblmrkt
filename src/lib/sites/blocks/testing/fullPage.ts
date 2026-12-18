import type { PagePictures } from "../pictures";
import { BLOCK_LIMITS, PageDraftSchema, type PageDraft } from "../schema";

/** The made-up page's two pictures, as the brand's page pictures would answer for them. */
export const FULL_PAGE_PICTURE_IDS = { hero: "0b4e8a52-3f0e-4b8e-9d55-1c2f3a4b5c6d", band: "7d6c5b4a-3f2e-4d1c-8b0a-9e8f7d6c5b4a" } as const;
export const FULL_PAGE_PICTURES: PagePictures = {
  [FULL_PAGE_PICTURE_IDS.hero]: { src: `/api/brand-asset/page/ten_fern/${FULL_PAGE_PICTURE_IDS.hero}.jpg`, width: 1600, height: 900, byteSize: 240_000 },
  [FULL_PAGE_PICTURE_IDS.band]: { src: `/api/brand-asset/page/ten_fern/${FULL_PAGE_PICTURE_IDS.band}.webp`, width: 2000, height: 800, byteSize: 140_000 },
};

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
        picture: { id: FULL_PAGE_PICTURE_IDS.hero, description: pad("A fern on a windowsill with a small sensor in its pot", BLOCK_LIMITS.pictureDescription) },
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
      {
        id: "image_band",
        kind: "image_band",
        hidden: false,
        picture: { id: FULL_PAGE_PICTURE_IDS.band, description: pad("A shelf of houseplants, each with a sensor", BLOCK_LIMITS.pictureDescription) },
        caption: pad("Every pot on the shelf, watched", BLOCK_LIMITS.caption),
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
