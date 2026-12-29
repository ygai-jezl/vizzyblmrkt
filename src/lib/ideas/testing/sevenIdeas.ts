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
}

export const SEVEN_IDEAS: readonly MadeUpIdea[] = [
  { key: "app", name: "Weekly dinner planner", line: "Acme plans a week of dinners for busy households.", people: ["Busy parents", "People who cook for one"] },
  { key: "biscuits", name: "Vegan dog biscuits", line: "Acme bakes biscuits for dogs that can't eat meat.", people: ["Dog owners", "Owners of dogs with allergies"] },
  { key: "milkshakes", name: "Organic milkshakes", line: "Acme makes milkshakes from one farm's organic milk.", people: ["Families at weekend markets", "Café owners"] },
  { key: "shirts", name: "Shirts from old sails", line: "Acme sews shirts from sails that would be thrown away.", people: ["People who buy fewer, better clothes"] },
  { key: "groomer", name: "Dog grooming at your door", line: "Acme washes and trims dogs at their own front door.", people: ["Older dog owners", "Owners of nervous dogs"] },
  { key: "charity", name: "A winter coat for every child", line: "Acme gives good winter coats to children who need one.", people: ["Donors", "School staff"] },
  { key: "festival", name: "Three days of folk music", line: "Acme runs a folk festival in a wood.", people: ["Folk music fans", "Families who camp"] },
];
