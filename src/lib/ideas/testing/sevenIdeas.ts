import type { OfferChange } from "../offer";

/**
 * Seven made-up ideas (Work task 87), from an app to a festival. What YouGrow writes or stores for
 * an idea is tested on all of them, so nothing assumes the idea is software for developers.
 */
export interface MadeUpIdea {
  key: string;
  /** The idea, as its waitlist names it. */
  name: string;
  /** The brand map's sentence about the brand. */
  line: string;
  /** Who the brand map says it's for. */
  people: string[];
  /** What its founder types under What are you making? */
  sentence: string;
  /** Its five lines once they have filled them in. The charity and the festival are no kind of app, shop or service. */
  offer: OfferChange;
}

export const SEVEN_IDEAS: readonly MadeUpIdea[] = [
  {
    key: "app",
    name: "Weekly dinner planner",
    line: "Acme plans a week of dinners for busy households.",
    people: ["Busy parents", "People who cook for one"],
    sentence: "A meal planner app for parents tired of deciding what's for dinner, £4 a month",
    offer: {
      run: "app",
      what: "A meal planner app",
      audience: "Parents tired of deciding what's for dinner",
      price: "£4 a month",
      yes: { count: 50, words: "people plan a second week" },
      then: [{ label: "Signed up" }, { label: "Activated" }],
      claims: [],
    },
  },
  {
    key: "biscuits",
    name: "Vegan dog biscuits",
    line: "Acme bakes biscuits for dogs that can't eat meat.",
    people: ["Dog owners", "Owners of dogs with allergies"],
    sentence: "Biscuits for dogs, baked with peas and oats, for owners whose dogs can't eat meat. £12 a box.",
    offer: {
      run: "shop",
      what: "Biscuits for dogs, baked with peas and oats",
      audience: "Owners whose dogs can't eat meat",
      price: "£12 a box",
      yes: { count: 30, words: "people order a box" },
      then: [{ label: "Ordered" }, { label: "Ordered again" }],
      claims: [{ word: "vegan", proof: "Every ingredient is a plant, and it's on the label." }],
    },
  },
  {
    key: "milkshakes",
    name: "Organic milkshakes",
    line: "Acme makes milkshakes from one farm's organic milk.",
    people: ["Families at weekend markets", "Café owners"],
    sentence: "Organic milkshakes in glass bottles, for cafés",
    offer: {
      run: "shop",
      what: "Organic milkshakes in glass bottles",
      audience: "Cafés",
      price: "£42 a crate",
      yes: { count: 5, words: "cafés take a crate" },
      then: [{ label: "First crate" }, { label: "Reordered" }],
      claims: [{ word: "organic", proof: null }],
    },
  },
  {
    key: "shirts",
    name: "Shirts from old sails",
    line: "Acme sews shirts from sails that would be thrown away.",
    people: ["People who buy fewer, better clothes"],
    sentence: "Sustainable shirts for people who'd rather buy one good shirt",
    offer: {
      run: "shop",
      what: "Sustainable shirts",
      audience: "People who'd rather buy one good shirt",
      price: "£48 a shirt",
      yes: { count: 40, words: "people pre-order" },
      then: [{ label: "Pre-ordered" }, { label: "Bought again" }],
      claims: [{ word: "sustainable", proof: null }],
    },
  },
  {
    key: "groomer",
    name: "Dog grooming at your door",
    line: "Acme washes and trims dogs at their own front door.",
    people: ["Older dog owners", "Owners of nervous dogs"],
    sentence: "A dog groomer who comes to you, for villages with no groomer",
    offer: {
      run: "service",
      what: "A dog groomer who comes to you",
      audience: "Owners in villages with no groomer",
      price: "£38 a visit",
      yes: { count: 10, words: "people book" },
      then: [{ label: "Booked" }, { label: "Came back" }],
      claims: [],
    },
  },
  {
    key: "charity",
    name: "A winter coat for every child",
    line: "Acme gives good winter coats to children who need one.",
    people: ["Donors", "School staff"],
    sentence: "We collect outgrown winter coats and give them to children who need one",
    offer: {
      run: null,
      what: "We collect outgrown winter coats and give them to children who need one",
      audience: "Children who need a coat",
      price: null,
      yes: { count: 100, words: "families ask for a coat" },
      then: [{ label: "Asked" }, { label: "Collected" }],
      claims: [],
    },
  },
  {
    key: "festival",
    name: "Three days of folk music",
    line: "Acme runs a folk festival in a wood.",
    people: ["Folk music fans", "Families who camp"],
    sentence: "Three days of folk music in a wood in June",
    offer: {
      run: null,
      what: "Three days of folk music in a wood in June",
      audience: null,
      price: "£90 for the weekend",
      yes: { count: 200, words: "people say they'll come" },
      then: [{ label: "Said yes" }, { label: "Came" }],
      claims: [],
    },
  },
];

/** One of them, by its key. */
export function madeUp(key: string): MadeUpIdea {
  return SEVEN_IDEAS.find((i) => i.key === key)!;
}
