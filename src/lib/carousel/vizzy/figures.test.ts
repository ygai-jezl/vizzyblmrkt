import { expect, it } from "vitest";
import { unfounded } from "./figures";

it.each([
  ["a figure nobody gave, as it's written", "Loved by 12,000 cafes, and 40% more", ["310 loaves"], ["12,000", "40%"]],
  ["one in other digits, or with no space before its unit", "売上が40%増えました。毎日500人。٤٠٪ 48h 500g", [""], ["40%", "500", "٤٠٪", "48"]],
  ["a sum in another currency", "A loaf is €3.50", ["It costs £3.50"], ["€3.50"]],
  ["a sum with its sign after it", "Ein Brot kostet 4,20 €", ["310"], ["4,20 €"]],
  ["a count that was made a share", "40% of them", ["40 of them"], ["40%"]],
  ["a count that was made larger", "310k loaves, 310 million, 4.2M", ["310 loaves, 4.2k"], ["310k", "310 million", "4.2M"]],
  ["a count that was made money", "$310 a day, or US$310", ["310 loaves a day"], ["$310"]],
  ["a sum in letters, which is no name", "Rs500, USD 500, R500 and RM50", [""], ["Rs500", "USD 500", "R500", "RM50"]],
  ["millions of money", "£5m raised", ["We raised £5,000"], ["£5m"]],
])("%s is unfounded", (_, words, sources, found) => expect(unfounded(words, sources)).toEqual(found));

it.each([
  ["the same figure written another way", "From 4 am, 1,000 loaves", "We start at 4am and bake 1000"],
  ["a sum as it was given, or with no sign", "£3.50, or 3.50 for two", "It costs £3.50"],
  ["the number of a share", "40 in every 100", "40% of 100"],
  ["a number in a name", "B2B sales in Q4 with GPT4", "nothing"],
  ["round the clock", "Open 24/7", "nothing"],
  ["what the post spells out", "3 ovens, 25 shops and 5,000 loaves", "Three ovens, twenty-five shops and five thousand loaves"],
  ["the same in another language", "3 fours et 12 boutiques", "Trois fours et douze boutiques"],
  ["the same size in other words", "1.5 million, 310k, £5m and 40%", "1,500,000 and 310,000, £5 million, 40 percent"],
  ["the same size in German", "5.000.000 Menschen, 2 Mio. €", "5 Millionen Menschen und 2.000.000 €"],
  ["the same size in characters", "31万人", "310,000人"],
  ["a currency by its name or its sign", "€3.50 and $20", "3.50 euros, or 20 dollars"],
  ["a weight, which is no money", "5 kg of flour, 5m long", "5kg of flour on a table 5 m long"],
])("%s is fine", (_, words, source) => expect(unfounded(words, [source])).toEqual([]));
