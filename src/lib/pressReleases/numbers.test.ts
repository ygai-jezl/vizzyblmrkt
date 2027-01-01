import { describe, expect, it } from "vitest";
import { numbersGiven, numbersSaid } from "./numbers";

/** What each number in a text comes to, and how it is shown. All of them are made up. */

const is = (text: string, language = "en") => numbersSaid(text, language).flatMap((n) => n.is);
const shown = (text: string, language = "en") => numbersSaid(text, language).map((n) => n.said);

describe("a number in figures", () => {
  it("is what it comes to, whatever stands between its digits", () => {
    expect(is("1,200 and 1.200 and 1 200 and 1'200 and 1200")).toEqual(Array(5).fill("1200"));
    expect(is("3.5 or 3,5, £35.00, 0.125, 1,234.50, 1.234,50, 1,500,000 and 12,50,000")).toEqual(["3.5", "3.5", "35", "0.125", "1234.5", "1234.5", "1500000", "1250000"]);
    expect(is("١٢ and ３００ and 09")).toEqual(["12", "300", "9"]);
  });

  it("counts with a currency's letters or a unit on it, and not inside a name", () => {
    expect(is("R350, RM50, Rs500, CHF900, EUR1.2m, US$5m, R5k, 330ml, 12th, Q1")).toEqual(["350", "50", "500", "900", "1200000", "5000000", "5000", "330", "12", "1"]);
    expect(is("B2B, H2O, W3C and B2C")).toEqual([]);
  });

  it("is a thousand or a million times as much where a word or a letter says so, in any language", () => {
    expect(is("1.2 million, £1.2m, £1.2 m, 1.2bn, 5k, £5k-£10k, 1.2-million-pound, 3 dozen")).toEqual(["1200000", "1200000", "1200000", "1200000000", "5000", "5000", "10000", "1200000", "36"]);
    for (const [language, text] of [["de", "1,2 Mio. €"], ["de", "1,2 Millionen"], ["fr", "1,2 M€"], ["es", "1,2 millones"], ["pl", "1,2 mln"], ["ja", "120万"], ["ko", "120만"], ["ar", "١٫٢ مليون"], ["pt", "1,2 milhão"]] as const) expect(is(text, language), text).toEqual(["1200000"]);
    // Metres, a door, and organic food.
    expect([is("5 m long, 5m² and 5b"), is("40 Bio Produkte", "de")]).toEqual([["5", "5", "5"], ["40"]]);
  });

  it("is a share where it says so, in any language", () => {
    expect(is("20%, 20 %, 20 per cent, 20 percent and 20 percentage points")).toEqual(["20%", "20%", "20%", "20%", "20"]);
    for (const [language, text] of [["de", "20 Prozent"], ["fr", "20 pour cent"], ["es", "20 por ciento"], ["it", "20 per cento"], ["tr", "%20"], ["ar", "٢٠٪"]] as const) expect(is(text, language), text).toEqual(["20%"]);
  });

  it("is a time, a day or a phone number whole", () => {
    expect(is("From 9:30 to 09:45")).toEqual(["9:30", "9:45"]);
    expect(is("03.02.2027 or 2027-02-03")).toEqual(["3", "2", "2027", "2027", "2", "3"]);
    expect(is("01632 960145, 01632 960 145, (01632) 960145 or +44 1632 960145")).toEqual(["01632960145", "01632960145", "01632960145", "441632960145"]);
  });

  it("is two where a space only stands between them", () => {
    expect([is("in 2024 120 vans"), is("6 330ml bottles"), is("12 250g")]).toEqual([["2024", "120"], ["6", "330"], ["12250"]]);
  });
});

describe("a number in words", () => {
  it("is read in English", () => {
    expect(is("Twelve villages, a dozen riders, Thirty-five pounds, twenty two and a million miles")).toEqual(["12", "12", "35", "22", "1000000"]);
    expect(is("one hundred and twenty; two hundred and fifty thousand; three million two hundred thousand")).toEqual(["120", "250000", "3200000"]);
    expect(is("half a million, half a dozen, one and a half million, two and a half")).toEqual(["500000", "6", "1500000", "2.5"]);
    expect(is("its tenth year, the twenty-first stop")).toEqual(["10", "21"]);
  });

  it("isn't one of something, the first of something, or another word", () => {
    expect(is("One of the riders, no one else, the first village, a second van, and a hundredweight of parts. He often tends bikes.")).toEqual([]);
    expect(is("Douze villages et dix vélos.", "fr")).toEqual([]);
  });

  it("can be how many without a number", () => {
    expect(is("dozens of riders, hundreds, thousands, doubled, twice, tripled, halved, half of them, half the price")).toEqual(["dozens", "hundreds", "thousands", "double", "double", "triple", "half", "half", "half"]);
    expect(is("a third of riders, two-thirds of them, a quarter of villages, three quarters of it")).toEqual(["a third", "two thirds", "a quarter", "three quarters"]);
    expect(is("half an hour, the last quarter, a third van, a double garage")).toEqual([]);
  });
});

describe("what a text gives", () => {
  const gives = (text: string, number: string, language = "en") => numbersGiven(text, language).has(number);

  it("is each number in it, and its English words whatever language it is in", () => {
    for (const [text, number] of [["£1.2m", "1200000"], ["20 per cent", "20%"], ["twenty per cent", "20%"], ["09:00", "9"], ["9.30am", "9:30"], ["9:30", "9.3"], ["a 5k race", "5"], ["12 250g bags", "12"]] as const) expect(gives(text, number), text).toBe(true);
    expect(gives("twelve villages", "12", "de")).toBe(true);
  });

  it("is how many that makes, and no more than that", () => {
    for (const [text, about] of [["36 villages", "dozens"], ["340 riders", "hundreds"], ["12,000 riders", "thousands"], ["£3m", "millions"], ["50% of them", "half"], ["a 25 per cent rise", "a quarter"], ["33.3%", "a third"]] as const) expect(gives(text, about), text).toBe(true);
    for (const [text, about] of [["12 villages", "dozens"], ["150 riders", "hundreds"], ["900 riders", "thousands"], ["50 vans", "half"], ["2 vans", "double"], ["£5m", "5"]] as const) expect(gives(text, about), text).toBe(false);
  });
});

describe("how a number is shown", () => {
  it("is as it is written, with what is written onto it", () => {
    expect(shown("It costs R1,500, £1.2 m, 35 £ or 330ml, and is 5 m long")).toEqual(["R1,500", "£1.2 m", "35 £", "330ml", "is 5 m"]);
    expect(shown("It mended 300 bikes, nine hundred, and hundreds of others")).toEqual(["300", "nine hundred", "hundreds"]);
  });

  it("has the words beside it when it is short", () => {
    expect(shown("Booking opens on Monday 1 February.")).toEqual(["Monday 1 February"]);
    expect(shown("Am 12. Februar geht es los.", "de")).toEqual(["Am 12. Februar"]);
    expect([shown("The van has 7."), shown("It has 7. The van is red."), shown("In Q1 it had 1 van."), shown("バンは１２の村を回る", "ja")]).toEqual([["has 7"], ["has 7"], ["Q1", "had 1 van"], ["１２"]]);
  });
});

it("leaves the addresses in a text alone, and the words on a link not", () => {
  expect(is("See [the 12 stops](https://wrenfold.example/24) or wrenfold.example/7")).toEqual(["12"]);
});

it("is quick, however long or odd the text", () => {
  const started = performance.now();
  for (const text of ["1".repeat(50_000), "1 000 ".repeat(8_000), "a1".repeat(25_000), "one hundred and ".repeat(3_000), "0 ".repeat(25_000), "half a ".repeat(7_000)]) numbersSaid(text, "en");
  expect(performance.now() - started).toBeLessThan(5_000);
});
