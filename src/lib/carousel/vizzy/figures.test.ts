import { expect, it } from "vitest";
import { unfounded } from "./figures";

it.each([
  ["a figure nobody gave, as it's written", "Loved by 12,000 cafes, and 40% more", ["310 loaves"], ["12,000", "40%"]],
  ["one in other digits, or with no space before its unit", "売上が40%増えました。毎日500人。٤٠٪ 48h 500g", [""], ["40%", "500", "٤٠٪", "48"]],
  ["a sum in another currency", "A loaf is €3.50", ["It costs £3.50"], ["€3.50"]],
  ["a sum with its sign after it", "Ein Brot kostet 4,20 €", ["310"], ["4,20 €"]],
  ["a count that was made a share", "40% of them", ["40 of them"], ["40%"]],
])("%s is unfounded", (_, words, sources, found) => expect(unfounded(words, sources)).toEqual(found));

it.each([
  ["the same figure written another way", "From 4 am, 1,000 loaves", "We start at 4am and bake 1000"],
  ["a sum as it was given, or with no sign", "£3.50, or 3.50 for two", "It costs £3.50"],
  ["the number of a share", "40 in every 100", "40% of 100"],
  ["a number in a name", "B2B sales in Q4 with GPT4", "nothing"],
  ["round the clock", "Open 24/7", "nothing"],
])("%s is fine", (_, words, source) => expect(unfounded(words, [source])).toEqual([]));
