import { describe, expect, it } from "vitest";
import { readsUnsaid, type Known } from "./spoken";

/** Whether words in quotation marks in a paragraph were ever said. Wrenfold Cycles, its people and their words are made up. */

const NEWS = "Our repair van, Gert, stops in 12 villages near Hexley. Ida Marsh, our founder, is behind it. Ruth Adeyemi is the parish councillor. The book is called A Bike for Every Village.";
const IDA = { words: "People stopped riding because a puncture meant a day out. So we're coming to them.", person: "Ida Marsh", role: "founder" };
const known = (over: Partial<Known> = {}): Known => ({ company: "Wrenfold Cycles", given: NEWS, said: NEWS, agreed: [], ...over });
/** The ones of these that are marked for somebody to check. */
const marked = (lines: readonly string[], over: Partial<Known> = {}) => lines.filter(readsUnsaid(known(over)));

describe("words in quotation marks that nobody is known to have said", () => {
  it("are marked, however few they are and wherever who says them stands", () => {
    const lines = [
      "“We want everyone to ride again,” said Ida Marsh.",
      '"We want everyone to ride again," said Ida Marsh.',
      "‘We want everyone to ride again,’ said Ida Marsh.",
      "'We want everyone to ride again,' said Ida Marsh.",
      "Ruth Adeyemi called the van a “lifeline”.",
      "“Game changer,” said Ruth Adeyemi.",
      "It is “long overdue”.",
      "It is 'long overdue'.",
      "“We want everyone to ride again",
      "The van is “our ‘bike shop’ on wheels”.",
      "We're glad. Ruth Adeyemi said it's 'a lifeline' for us.",
    ];
    expect(marked(lines)).toEqual(lines);
  });

  it("are marked in any language's own marks", () => {
    const lines = [
      "„Wir kommen zu euch“, sagt Ida Marsh.", "»Wir kommen zu euch«, sagt Ida Marsh.", "‚Wir kommen zu euch‘, sagt Ida Marsh.", "« Nous venons à vous », dit Ida Marsh.", "”Vi kommer till er”, säger Ida Marsh.",
      "„Jedziemy do was”, mówi Ida Marsh.", "— Jedziemy do was — mówi Ida Marsh.", "– Jedziemy do was – mówi Ida Marsh.", "—Vamos a veros —dice Ida Marsh.", "— Мы едем к вам, — говорит Ида Марш.",
      "「こちらから行きます」とアイダ・マーシュは話す。", "『もう一度』と話す。", "“我们来找你们”，艾达说。", "“우리가 갑니다”라고 말했다.", "‘우리가 갑니다’라고 말했다.", "”نحن قادمون“ قالت إيدا.", "“เราไปหาคุณ” ไอดา กล่าว", "''Size geliyoruz'' dedi Ida Marsh.",
    ];
    expect(marked(lines)).toEqual(lines);
  });

  it("are marked when they are the company's words, or somebody else's, put in this person's mouth", () => {
    const facts = { said: `${NEWS}\nMost repairs are done while you wait.\nOur motto is “ride more”.`, agreed: [IDA] };
    const lines = [
      "“Most repairs are done while you wait,” said Ruth Adeyemi.",
      "“Our repair van stops in 12 villages near Hexley,” said Ruth Adeyemi.",
      "“So we're coming to them,” said Ruth Adeyemi.",
      "“Ride more,” said Ida Marsh.",
      "Tom Marsh put it this way: “So we're coming to them.”",
      "Ruth says “So we're coming to them.”",
      "“So we're coming to them.” Ruth Adeyemi, parish councillor",
      "“So we're coming to them.”\nRuth Adeyemi, parish councillor",
      // Ida Marsh comes after the end of the sentence, so these aren't said to be hers.
      "Ruth Adeyemi said “So we're coming to them.” Ida Marsh was there.",
      // Each has the other's words.
      "Ruth Adeyemi said “So we're coming to them.” Ida Marsh said “It's a lifeline.”",
    ];
    expect(marked(lines, facts)).toEqual(lines);
  });

  it("are marked when they are half of what somebody said, or more than it", () => {
    const lines = ["“A puncture meant a day out,” said Ida Marsh.", "“So we're coming to them. All of them,” said Ida Marsh."];
    expect(marked(lines, { agreed: [IDA] })).toEqual(lines);
  });
});

describe("words somebody is known to have said", () => {
  it("may be told again beside their name, a whole sentence at a time", () => {
    const fine = [
      "“So we're coming to them,” said Ida Marsh.",
      "“So we’re coming to them”, says Ida.",
      "Ida Marsh explains: “People stopped riding because a puncture meant a day out.”",
      `“${IDA.words}” Ida Marsh, founder`,
      "As the founder put it, “So we're coming to them.”",
      "“So we're coming to them,”\nsaid Ida Marsh.",
      "Yesterday Ida Marsh said “So we're coming to them.” Ruth Adeyemi was there.",
      "Here is why. “So we're coming to them.” The van is red.",
      // The company's own name beside them is nobody else's.
      "“So we're coming to them,” Ida Marsh of Wrenfold Cycles said.",
    ];
    expect(marked(fine, { agreed: [IDA] })).toEqual([]);
    // "The" is part of a name here, and no name by itself.
    expect(marked(["The founder put it this way: “So we're coming to them.”"], { agreed: [IDA], given: `${NEWS} The van is at The Old Fire Station.` })).toEqual([]);
  });

  it("are the ones a person wrote down in quotation marks, beside the same name", () => {
    const said = `${NEWS} Ruth Adeyemi says: "It's a lifeline." We call it 'the bike shop that comes to you'. Ida's line is “ride more”.`;
    expect(marked(["“It's a lifeline,” said Ruth Adeyemi, the parish councillor.", "They call it “the bike shop that comes to you”.", "Wrenfold Cycles calls it “the bike shop that comes to you”.", "“Ride more” is how Ida Marsh puts it."], { said })).toEqual([]);
    const wrong = ["“It's a lifeline,” said Ida Marsh.", "“The bike shop that comes to you,” said Ruth Adeyemi.", "“It's a real lifeline,” said Ruth Adeyemi."];
    expect(marked(wrong, { said })).toEqual(wrong);
    // What Vizzy wrote down, or the AI did, is in `given` alone.
    expect(marked(["“It's a lifeline,” said Ruth Adeyemi."], { given: said })).toEqual(["“It's a lifeline,” said Ruth Adeyemi."]);
  });

  it("are theirs in Japanese too, where no space and no capital helps", () => {
    const said = "アイダ・マーシュ「こちらから行きます。」";
    expect(marked(["「こちらから行きます」とアイダ・マーシュは話す。"], { said })).toEqual([]);
    expect(marked(["「こちらから行きませんか」とアイダ・マーシュは話す。"], { said })).toHaveLength(1);
  });
});

describe("a name or a title in quotation marks", () => {
  it("is fine as it was given, and with nobody saying it", () => {
    expect(marked(["The van is called “Gert”.", "The van, 'Gert', is red.", "Her book, “A Bike for Every Village”, is out."])).toEqual([]);
    expect(marked(["新しい店「自転車屋」が開く。"], { given: "新しい店は自転車屋です。" })).toEqual([]);
    // A whole sentence of the news is no name, and nobody is known to have said it.
    expect(marked(["「修理のバンは月曜日から十二の村を回ります」とのこと。"], { given: "修理のバンは月曜日から十二の村を回ります。" })).toHaveLength(1);
  });

  it("isn't when nobody gave it, when it isn't a name, or when somebody says it", () => {
    const lines = ["The van is called “Bertha”.", "The van is “repair van” red.", "“Gert,” said Ruth Adeyemi.", "Her book, “A Van for Every Village”, is out.", "“A Bike for Every Village,” Ida Marsh told us."];
    expect(marked(lines)).toEqual(lines);
  });
});

describe("marks that aren't a quotation", () => {
  it("are an apostrophe, an inch, a dash or a single letter", () => {
    const fine = [
      "Riders' bikes and the village's van: it's what we'd hoped for.",
      "Jan van 't Hof and Dirk 't Hooft ride in the '90s style.",
      "П'ять сіл і дев'ять велосипедів.",
      'It takes 26" wheels and 12" ones.',
      "The van, a red one — and a quick one — stops here.",
      "Open Monday – Friday.",
      "The “A” road and the 'B' road.",
      "Rock 'n' roll.",
      "",
    ];
    expect(marked(fine)).toEqual([]);
  });
});

it("is quick, however long or odd the text", () => {
  const started = performance.now();
  for (const text of ["“a b” ".repeat(1_000), "'a b' ".repeat(1_000), "“".repeat(6_000), "'".repeat(6_000), `“${"Ida Marsh ".repeat(600)}”`, "Ida said “ride”. ".repeat(350), "– a\n".repeat(1_500)]) marked([text], { said: text, given: text, agreed: [IDA] });
  expect(performance.now() - started).toBeLessThan(3_000);
});
