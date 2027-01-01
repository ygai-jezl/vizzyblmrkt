import { describe, expect, it } from "vitest";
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
  ["the same number in another currency the post uses", "€3.50 a loaf", ["£3.50 a loaf, and €20 for the post"], ["€3.50"]],
  ["one that is spelled out", "Ten thousand cafes. Trois mille clients", ["12 cafes"], ["Ten thousand", "Trois mille"]],
  ["a length of time in words", "Six days a week, in ten minutes. Sechs Tage, trois fois, a twelve-hour rest", ["310 loaves"], ["Six days", "ten minutes", "Sechs Tage", "trois fois", "twelve-hour"]],
  ["a length of time that stars or a line break run through", "*Six* days a week, ten\nminutes, *twelve hours*, *40*% off", ["310 loaves"], ["40%", "Six days", "ten minutes", "twelve hours"]],
  ["a length of time beside another number", "Three ten-minute walks, between two and nine days", ["3 walks of 12 minutes, 2 days"], ["ten-minute", "nine days"]],
  ["a number of times", "x3 more orders, 4x faster", ["310"], ["3", "4"]],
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
  ["money written another way", "5 M€, 12 000 €, 1,5 M€, 2 Mio. € und 20 £", "5 millions d'euros, 12.000 €, 1 500 000 €, 2 Mio € and £10-20"],
  ["money in other words", "$5M, $2B and £5", "5 million US dollars, $2b, and £5.00"],
  ["a small letter for millions", "2 million people", "2m people"],
  ["numbers that are spelled out in full", "18 months, 300 cafes, 25 shops, 1,000,000 loaves, 1000 clients", "Eighteen months, three hundred cafes, vingt-cinq shops, a million loaves, mille clients"],
  ["a length of time the post gives, and a small count that is only how people talk", "Twenty hours, ten minutes, one day. Two ovens, three steps", "20 hours and 10 minutes"],
  ["two numbers in words beside each other", "Three ten-minute walks, seven one-hour sessions, between two and three days", "3 walks of 10 minutes, 7 sessions of 1 hour, 2 to 3 days"],
  ["a number of several words in French", "Quatre-vingt-dix minutes, soixante-quinze jours, dix-sept ans, vingt et une nuits, quatre-vingts heures", "90 minutes, 75 jours, 17 ans, 80 heures, 20"],
  ["a number of several words in Portuguese and Spanish", "Vinte e quatro horas, cento e vinte minutos, treinta y seis horas", "24 horas, 120 minutos, 36 horas"],
  ["a large number in words", "Two hundred and ten thousand, mille deux cents", "210,000 and 1,200"],
  ["a share in words", "40%, and 30 percent", "40 per cent, 30 %"],
  ["a version", "Crumbwick v2.0 with GPT4.5", "nothing"],
  ["one number in Japanese", "12,000人", "1万2000人"],
  ["a weight, which is no money", "5 kg of flour, 5m long", "5kg of flour on a table 5 m long"],
])("%s is fine", (_, words, source) => expect(unfounded(words, [source])).toEqual([]));

describe("a figure only a skill gives", () => {
  const skill = "Write 6 to 8 slides. Keep headlines under 60 characters, 150 words in all. Example: We saved Cafe Sol 40% in 3 weeks. We open six days a week, 8am to 2pm. A loaf is £3.50. End on: Call 020 7946 0991 before noon, and join 310 bakers.";
  it.each(["Call 020 7946 0991 before noon.", "Ring *020 7946 0991*", "£3.50 a loaf", "Open *six days* a week", "From 8am to 2pm", "Join 310 bakers"])("holds as it stands there: %s", (words) => expect(unfounded(words, [""], skill)).toEqual([]));
  it.each([
    ["We deliver to 60 cafes", ["60"]],
    ["150 bakers, 8 ovens", ["150", "8"]],
    ["40% less waste in 3 days", ["40%", "3"]],
    ["£3 a loaf, or €3.50", ["£3", "€3.50"]],
    ["Call 020 7946 0992", ["020", "7946", "0992"]],
    ["Only 60", ["60"]],
  ])("is no figure for anything else: %s", (words, made) => expect(unfounded(words, [""], skill)).toEqual(made));
});

it.each([
  "Once 100 founders had joined", "On day one 300 people came", "One 200-page book", "Payment due 500 euros", "Il reste dix 100 euros", "A loaf is £3.50, or £10-20 a box", "5 millions d'euros", "2 Mio. €", "$2b in sales",
  "From 9:30 to 17:00 on 12/05/2027", "2024-2026: up 12.5%", "Call 24/7, 365 days", "売上は1万2000円、3割増", "6 330ml bottles", "1.234,56 €", "Rs. 500 or R500", "40 pour cent des clients", "A 5k run and a 4K screen", "½ price, 3.0 GPA",
])("what a post says itself is never refused: %s", (post) => expect(unfounded(post, [post])).toEqual([]));
