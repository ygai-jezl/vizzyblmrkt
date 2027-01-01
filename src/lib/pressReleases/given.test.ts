import { describe, expect, it } from "vitest";
import { addressesIn, givesDay, isNamed, isPlaceGiven, withoutDay } from "./given";

/** What a release was written from, asked one thing at a time. Every name and place here is made up. */

describe("a name in it", () => {
  const GIVEN = "Ida Marsh, founder of Wrenfold Cycles, said so. So did Seán O’Brien-Walsh and Zoë Quill. Jana Kellers Laden öffnet am Montag.";

  it("is there whole, however it is written", () => {
    for (const name of ["Ida Marsh", "ida  marsh", "IDA MARSH,", "Seán O'Brien-Walsh", "Zoë Quill", "Jana Keller", "Marsh"]) expect(isNamed(name, GIVEN), name).toBe(true);
    expect(isNamed("Ida Marsh", "It was Ida Marsh's idea.") && isNamed("Ida Marsh", "**Ida\nMarsh**")).toBe(true);
  });

  it("isn't there in part, or because somebody else is", () => {
    for (const name of ["Ida Mar", "Da Marsh", "Ida Quill", "Tom Reyes", "Sean O'Brien-Walsh", "", " ", "-"]) expect(isNamed(name, GIVEN), name || "nothing").toBe(false);
  });

  it("is found where no spaces stand between words", () => {
    const given = "店主の井田真里は言う。ร้านของมาลีเปิดวันจันทร์";
    expect(["井田真里", "井田 真里", "มาลี"].map((name) => isNamed(name, given))).toEqual([true, true, true]);
    expect(isNamed("井田真美", given)).toBe(false);
    expect([isNamed("이다 마쉬", "이다 마쉬는 창업자입니다."), isNamed("이다 마수", "이다 마쉬는 창업자입니다.")]).toEqual([true, false]);
  });
});

describe("a place in it", () => {
  it("is there when each of its parts is", () => {
    const given = "The shop is in Hexley. It serves all of Northumberland from Hexley-on-Wold.";
    for (const place of ["Hexley", "HEXLEY", "Hexley, Northumberland", "Hexley (Northumberland)", "Hexley-on-Wold"]) expect(isPlaceGiven(place, given), place).toBe(true);
    for (const place of ["London", "Hexley, Kent", "", ",", "Hex"]) expect(isPlaceGiven(place, given), place || "nothing").toBe(false);
    expect(isPlaceGiven("東京、品川", "品川の店は東京にある。")).toBe(true);
  });
});

describe("a day in it", () => {
  const gives = (text: string, language = "en", day = "2027-02-03") => givesDay(day, text, language);

  it("is there by its number and its month, in the brand's language or in English", () => {
    for (const text of ["Send it on 3 February.", "February 3rd", "on Feb. 3", "3rd of Feb", "3/2/2027", "2/3/27", "2027-02-03", "03.02."]) expect(gives(text), text).toBe(true);
    for (const [text, language] of [["am 3. Februar", "de"], ["le 3 février", "fr"], ["3 lutego", "pl"], ["el 3 de febrero", "es"], ["2月3日", "ja"], ["٣ فبراير", "ar"], ["3 February", "de"]] as const) expect(gives(text, language), text).toBe(true);
  });

  it("isn't there when only half of it is, or another day is", () => {
    for (const text of ["3 vans, from February", "13 February", "February 30", "on the 3rd", "in February", "3 March", "next Wednesday", "3 febrile riders", "1.13.2.35", ""]) expect(gives(text), text || "nothing").toBe(false);
    expect(gives("3 Februar", "fr")).toBe(false);
    expect(gives("3 vans on 12 February") || gives("3 or 4 vans, 12 February")).toBe(false);
    // A month written as a figure needs its own sign beside it.
    expect(gives("2台のバンが3つの村へ", "ja") || gives("12月3日", "ja")).toBe(false);
  });

  it("is there when it is the first of two, and when its month is shortened the way Britain does", () => {
    for (const text of ["on 3 and 4 February", "3. und 4. Februar", "3-5 February"]) expect(gives(text, "de"), text).toBe(true);
    expect(gives("Out on 9 Sept.", "en", "2027-09-09")).toBe(true);
  });

  it("comes out of a text, and every other number stays", () => {
    const left = (text: string, language = "en") => withoutDay(text, "2027-02-03", language).match(/\p{Nd}+/gu);
    expect(left("On 3 February 2027 the van visits 3 villages, and 13 on 13 February.")).toEqual(["2027", "3", "13", "13"]);
    expect([left("Am 3. Februar in 3 Orten.", "de"), left("2月3日に3つの村", "ja"), left("From February 3rd, 7 vans."), left("On 2 and 3 February.")]).toEqual([["3"], ["3"], ["7"], ["2"]]);
    // A number with a mark in it is a price, or a lot of riders.
    expect(left("It costs £3.20, or 3.2 million.")).toEqual(["3", "20", "3", "2"]);
  });
});

describe("an address in it", () => {
  it("is found bare or whole, with the site it is on", () => {
    const given = addressesIn("Book at https://www.wrenfold.example/van/, or see [the map](https://maps.example/hexley). Write to press@wrenfold.example. More at wrenfold.example.");
    expect([...given].sort()).toEqual(["maps.example", "maps.example/hexley", "press@wrenfold.example", "wrenfold.example", "wrenfold.example/van"]);
    expect(addressesIn("A van, and no address at all. It costs 3.50.").size).toBe(0);
  });
});
