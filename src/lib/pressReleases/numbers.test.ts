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
    expect(is("USD5bn, GBP2bn, EUR5mn, Rs5bn, CHF2mn, EUR3k")).toEqual(["5000000000", "2000000000", "5000000", "5000000000", "2000000", "3000"]);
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
    for (const [language, text] of [["tr", "yüzde 20"], ["th", "ร้อยละ 20"], ["zh", "百分之20"], ["ar", "20 في المئة"], ["ar", "٢٠ بالمئة"], ["ro", "20 la sută"], ["ta", "20 சதவிகிதம்"]] as const) expect(is(text, language), text).toEqual(["20%"]);
  });

  it("shares a million or a per cent that is written once for both ends of a range", () => {
    for (const text of ["10-15%", "10–15%", "10 to 15 per cent", "between 10 and 15 per cent", "ten to fifteen per cent"]) expect(is(text), text).toEqual(["10%", "15%"]);
    for (const text of ["£1-2m", "£1 to £2m", "1 or 2 million", "1-2 million"]) expect(is(text), text).toEqual(["1000000", "2000000"]);
    expect([is("two to three hundred"), is("two to three hundred thousand"), is("5-10k"), is("10 bis 15 Prozent", "de"), is("10～15％", "ja")]).toEqual([["200", "300"], ["200000", "300000"], ["5000", "10000"], ["10%", "15%"], ["10%", "15%"]]);
    expect(is("2 million to 3 billion; 5% to 10 million")).toEqual(["2000000", "3000000000", "5%", "10000000"]);
    // No range: one comes after the other, is a year, or has something of its own.
    expect(is("In 2024, 10 million; in 2026 and 5 million; 5 in 10 million; 5km to 10 million; 20% to 5 million; 3 vans, 20%")).toEqual(["2024", "10000000", "2026", "5000000", "5", "10000000", "5", "10000000", "20%", "5000000", "3", "20%"]);
  });

  it("goes on past its ten thousand, as Japanese, Chinese and Korean write one", () => {
    expect([is("1万2000人", "ja"), is("3億5000万円", "ja"), is("3亿5000万2千", "zh"), is("1만 2천 명", "ko")]).toEqual([["12000"], ["350000000"], ["350002000"], ["12000"]]);
    expect([is("5千万円、3千人、2百万", "ja"), is("5천만 원", "ko")]).toEqual([["50000000", "3000", "2000000"], ["50000000"]]);
    expect([is("1万、2000人", "ja"), is("2000万 3億", "ja"), is("3 million 2000", "en")]).toEqual([["10000", "2000"], ["20000000", "300000000"], ["3000000", "2000"]]);
  });

  it("is a time, a day or a phone number whole", () => {
    expect(is("From 9:30 to 09:45")).toEqual(["9:30", "9:45"]);
    expect([is("09:00, 17:00 and 17:30"), is("5pm, 5 p.m., 9 AM, 12pm, 5.30pm and 5:30 pm"), is("à 9h30 ou 9 h 30", "fr"), is("Haus 5 am Markt", "de")]).toEqual([["9", "17", "17:30"], ["5", "5", "9", "12", "5:30", "5:30"], ["9:30", "9:30"], ["5"]]);
    expect([is("午前9時30分と9時半", "ja"), is("오전 9시 30분", "ko"), is("9点半，3点", "zh")]).toEqual([["9:30", "9:30"], ["9:30"], ["9:30", "3"]]);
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
    expect(is("its tenth year, the twenty-first stop, a hundred and first, the hundredth, its thousandth, the one-millionth")).toEqual(["10", "21", "101", "100", "1000", "1000000"]);
    expect(is("a half-dozen, half-million, a decade, two decades, half a century, a decade and a half, three centuries")).toEqual(["6", "500000", "10", "20", "50", "15", "300"]);
  });

  it("ends where the next one starts", () => {
    expect(is("the first three vans, the first ten")).toEqual(["3", "10"]);
    expect(is("twenty first-time riders, two second-hand vans, twenty-one riders")).toEqual(["20", "2", "21"]);
    expect(is("three five-year deals, two one-hour classes, seven eight nine")).toEqual(["3", "5", "2", "7", "8", "9"]);
    expect(is("a hundred one-off repairs, one hundred twenty-year leases, one hundred twenty-five riders")).toEqual(["100", "100", "20", "125"]);
  });

  it("isn't one of something, the first of something, or another word", () => {
    expect(is("One of the riders, no one else, the first village, a second van, and a hundredweight of parts. He often tends bikes.")).toEqual([]);
    expect(is("Douze villages et dix vélos.", "fr")).toEqual([]);
  });

  it("can be how many without a number", () => {
    expect(is("dozens of riders, hundreds, thousands, scores of them, for decades, centuries, zero")).toEqual(["dozens", "hundreds", "thousands", "scores", "decades", "centuries", "0"]);
    expect(is("doubled, twice, double the riders, will double, tripled, threefold, quadrupled, a tenfold rise, a hundredfold")).toEqual(["double", "double", "double", "double", "triple", "triple", "quadruple", "tenfold", "a hundredfold"]);
    expect(is("halved, half of them, half the price, half-price, half as much, half what it was, by half, half an hour")).toEqual(["half", "half", "half", "half", "half", "half", "half", "30"]);
    expect(is("a third of riders, by a third, two-thirds of them, a quarter of villages, a quarter more, three quarters of it")).toEqual(["a third", "a third", "two thirds", "a quarter", "a quarter", "three quarters"]);
    expect(is("the last quarter, a third van, a double garage, half a day, scores were level, this century")).toEqual([]);
    expect(is("It doubles the space, doubles in size, halves waste, triples output, quadruples its staff, and will halve energy use. Turnover doubles, and Berlin doubles it.")).toEqual(["double", "double", "half", "triple", "quadruple", "half", "double", "double"]);
    expect(is("Mixed doubles, the women's doubles, a doubles match, both halves, cut in halves. It doubles as a café.")).toEqual([]);
  });
});

describe("what a text gives", () => {
  const gives = (text: string, number: string, language = "en") => numbersGiven(text, language).has(number);

  it("is each number in it, and its English words whatever language it is in", () => {
    for (const [text, number] of [["£1.2m", "1200000"], ["20 per cent", "20%"], ["twenty per cent", "20%"], ["a 5k race", "5"], ["12 250g bags", "12"], ["5 to 10 million", "5"]] as const) expect(gives(text, number), text).toBe(true);
    expect(gives("twelve villages", "12", "de")).toBe(true);
  });

  it("is a time by either clock", () => {
    for (const [text, number] of [["5pm", "17"], ["17:00", "5"], ["5.30pm", "17:30"], ["17:30", "5:30"], ["17.30", "5:30"], ["9.30", "9:30"], ["9:30", "9.3"], ["00:30", "12:30"], ["12.30am", "0:30"]] as const) expect(gives(text, number), text).toBe(true);
    for (const [text, number] of [["5am", "17"], ["5", "17"], ["£17.30 and 20%", "20:00"]] as const) expect(gives(text, number), text).toBe(false);
    for (const [text, number, language] of [["午後5時30分", "17:30", "ja"], ["下午5点半", "17:30", "zh"], ["17:30", "5:30", "ko"]] as const) expect(gives(text, number, language), text).toBe(true);
  });

  it("is a day without its year, where a comma makes the decimals", () => {
    for (const [text, language] of [["Am 12.02. geht es los", "de"], ["ab 12.2.", "de"], ["Otwieramy 12.02", "pl"]] as const) expect([gives(text, "12", language), gives(text, "2", language)], text).toEqual([true, true]);
    // In English it may be £12.02 as well, and these are no days.
    expect(gives("on 12.02", "12")).toBe(false);
    for (const text of ["12.02 €", "40.02", "12.13"]) expect(gives(text, "12", "de"), text).toBe(false);
  });

  it("is a price in pence or in pounds", () => {
    for (const [text, number] of [["50p a loaf", "0.5"], ["57p", "0.57"], ["£0.50", "50"], ["0.50 £", "50"], ["5c", "0.05"]] as const) expect(gives(text, number), text).toBe(true);
    for (const [text, number] of [["50P", "0.5"], ["£1.50", "150"], ["0.5", "50"]] as const) expect(gives(text, number), text).toBe(false);
  });

  it("is a share in figures or in words, and never another number rounded", () => {
    for (const [text, about] of [["50% of them", "half"], ["a 25 per cent rise", "a quarter"], ["33.3%", "a third"], ["66%", "two thirds"], ["67 per cent", "two thirds"], ["75%", "three quarters"], ["by half", "50%"], ["a third of them", "33%"], ["10-50%", "half"]] as const) expect(gives(text, about), text).toBe(true);
    for (const [text, about] of [["50 vans", "half"], ["2 vans", "double"], ["£5m", "5"], ["36 villages", "dozens"], ["340 riders", "hundreds"], ["12,000 riders, since 2017", "thousands"], ["£3m", "millions"], ["30%", "a third"], ["£1.50m", "1.5"], ["9.30%", "9:30"]] as const) expect(gives(text, about), text).toBe(false);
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

it("knows a number written as a year is", () => {
  const years = (text: string) => numbersSaid(text, "en").map((n) => Boolean(n.plain));
  expect(years("in 2027, on 3/2/2027, £2027, 2,027 riders, 2027kg and two thousand")).toEqual([true, true, false, false, false, false]);
});

it("is quick, however long or odd the text", () => {
  const started = performance.now();
  for (const text of ["1".repeat(50_000), "1 000 ".repeat(8_000), "a1".repeat(25_000), "one hundred and ".repeat(3_000), "0 ".repeat(25_000), "half a ".repeat(7_000), "twenty ".repeat(7_000), "1-2 to ".repeat(7_000), "a hundred ".repeat(5_000)]) numbersSaid(text, "en");
  expect(performance.now() - started).toBeLessThan(5_000);
});
