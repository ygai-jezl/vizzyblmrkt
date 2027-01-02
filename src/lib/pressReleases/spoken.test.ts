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

  it("are somebody's with a first name alone too, where they say it", () => {
    const said = "Ruth calls the van a “lifeline”. Ruth says: “It's here to stay.” Ida drives it.";
    expect(marked(["Ruth calls the van a “lifeline”.", "“It's here to stay,” says Ruth."], { said, given: said })).toEqual([]);
    const wrong = ["Ida calls the van a “lifeline”.", "Our driver Ida calls the van a “lifeline”.", "Ida says: “It's here to stay.”", "“It's here to stay,” says Ida.", "“It's here to stay” Ida painted on its door."];
    expect(marked(wrong, { said, given: said })).toEqual(wrong);
    // In German every noun has a capital, so what both sentences name may be a bus.
    const auf = "Anna Keller nennt den Bus „ein Geschenk“. Tom Berg fährt ihn.";
    expect(marked(["Anna Keller nennt den Bus „ein Geschenk“."], { said: auf, given: auf })).toEqual([]);
    expect(marked(["Tom Berg nennt den Bus „ein Geschenk“.", "Für Tom Berg ist der Bus „ein Geschenk“."], { said: auf, given: auf })).toHaveLength(2);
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

  it("is fine in small letters where a person put it in marks themselves, and nobody says it", () => {
    const said = "We start our “bread for all” scheme on 12 February. Ruth Adeyemi is a customer.";
    const fine = ["The “bread for all” scheme starts in Hexley.", "The scheme, “bread for all”, starts in Hexley.", "The scheme, “bread for all,” starts in Hexley.", "“Bread for All” is free in Hexley.", "Its scheme, called “bread for all”, is free in Hexley."];
    expect(marked(fine, { said, given: said })).toEqual([]);
    const lines = ["Ruth Adeyemi wants “bread for all”.", "Ruth wants “bread for all”.", "Ruth Adeyemi has one wish: “bread for all”.", "“Bread for everyone” is free."];
    expect(marked(lines, { said, given: said })).toEqual(lines);
    // What a customer said is the name of nothing.
    const here = "In Hexley it is “bread for all” from Monday.";
    expect(marked([here], { said, given: said })).toEqual([]);
    for (const other of ["One customer put it well: “bread for all”.", "They ask for one thing, “bread for all”.", "“Bread for all,” as one customer has it.", "“Bread for all”, as one customer has it.", "On a card was “Bread for all.”", "“Bread for all” is what one customer said.", "“Bread for all”"]) expect(marked([here], { said: other, given: other }), other).toHaveLength(1);
    // Given without the marks, or by Vizzy, it may as well be what somebody thinks.
    const plain = said.replace(/[“”]/g, "");
    expect(marked(fine.slice(0, 1), { said: plain, given: plain })).toHaveLength(1);
    expect(marked(fine.slice(0, 1), { given: said })).toHaveLength(1);
  });

  it("is fine in a language that writes only its first word with a capital", () => {
    const rows = [
      ["Bäckerei Jansen", "Ab März gibt es „Brot für alle“.", "Die Aktion „Brot für alle“ beginnt in allen Filialen der Bäckerei."],
      ["Bäckerei Jansen", "Am Montag starten wir die Aktion Brot für alle.", "Am Montag startet die Bäckerei Jansen die Aktion „Brot für alle“."],
      ["Boulangerie Morel", "Nous lançons l'opération Du pain pour tous.", "La boulangerie lance l’opération « Du pain pour tous »."],
      ["Panadería Ruiz", "El lunes empieza nuestra campaña Pan para todos.", "La campaña «Pan para todos» empieza el lunes."],
    ] as const;
    for (const [company, said, line] of rows) expect(marked([line], { company, said, given: said }), line).toEqual([]);
    // The same words after another one may be anybody's.
    expect(marked(["Anna Morel rêve : « Du pain pour tous ».", "Elle veut « Du pain pour tous »."], { company: "Boulangerie Morel", said: rows[2][1], given: rows[2][1] })).toHaveLength(2);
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
