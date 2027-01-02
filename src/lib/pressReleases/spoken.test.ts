import { describe, expect, it } from "vitest";
import { readsUnsaid, type Known } from "./spoken";

/** Whether words in quotation marks in a paragraph were ever said. Wrenfold Cycles, its people and their words are made up. */

const NEWS = "Our repair van, Gert, stops in 12 villages near Hexley. Ida Marsh, our founder, is behind it. Ruth Adeyemi is the parish councillor. The book is called A Bike for Every Village.";
const IDA = { words: "People stopped riding because a puncture meant a day out. So we're coming to them.", person: "Ida Marsh", role: "founder" };
const known = (over: Partial<Known> = {}): Known => ({ language: "en", company: "Wrenfold Cycles", given: NEWS, said: NEWS, agreed: [], ...over });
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
      "‹Nous venons à vous›, dit Ida Marsh.", "❝We're on our way❞, says Ida Marsh.", "｢こちらから行きます｣とアイダ・マーシュは話す。", "″We're on our way″, says Ida Marsh.",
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
      "Ruth Adeyemi, parish councillor\n“So we're coming to them.”",
      // Ida Marsh comes after the end of the sentence, so these aren't said to be hers.
      "Ruth Adeyemi said “So we're coming to them.” Ida Marsh was there.",
      // Each has the other's words.
      "Ruth Adeyemi said “So we're coming to them.” Ida Marsh said “It's a lifeline.”",
    ];
    expect(marked(lines, facts)).toEqual(lines);
  });

  it("are marked when they are a sentence of the news, whoever is made to say it and however", () => {
    const rows = [
      ["en", "Alder Bakery", "We are opening a second bakery in Leeds. Tom Alder is the founder. Priya Shah runs the shop.", [
        "“We are opening a second bakery in Leeds,” announced Tom Alder.", "“We are opening a second bakery in Leeds,” promises Priya Shah.", "Priya Shah is delighted: “We are opening a second bakery in Leeds.”",
        "“We are opening a second bakery,” announced Tom Alder.", "Priya Shah proclaims “We are opening a second bakery in Leeds”.", "The bakery proclaims “We are opening a second bakery in Leeds”.",
        "From our founder Tom Alder:\n\n“We are opening a second bakery in Leeds”",
      ]],
      ["en", "Alder Bakery", "We are in Leeds. Tom Alder is the founder.", ["Tom Alder proclaims “We are in Leeds”."]],
      ["de", "Bäckerei Jansen", "Wir eröffnen eine zweite Filiale in Oldenburg. Die Filiale ist ein Treffpunkt für das ganze Viertel. Anna Keller ist Bürgermeisterin.", [
        "„Wir eröffnen eine zweite Filiale in Oldenburg“, freut sich Anna Keller.", "„Wir eröffnen eine zweite Filiale in Oldenburg“, so Anna Keller.", "Anna Keller lobt den „Treffpunkt für das ganze Viertel“.",
      ]],
      ["fr", "Boulangerie Morel", "Nous ouvrons une deuxième boulangerie à Lyon. Claire Morel est la fondatrice.", ["« Nous ouvrons une deuxième boulangerie à Lyon », annonce Claire Morel."]],
      ["es", "Panadería Ruiz", "Abrimos una segunda panadería en Sevilla. Carmen Ruiz es la fundadora.", ["«Abrimos una segunda panadería en Sevilla», anuncia Carmen Ruiz."]],
      ["it", "Forno Rossi", "Apriamo un secondo forno a Bologna. Marco Rossi è il fondatore.", ["«Apriamo un secondo forno a Bologna», annuncia Marco Rossi."]],
      ["ja", "田中ベーカリー", "三月に二号店を開きます。店長は佐藤花子です。", ["「二号店を開きます」と佐藤花子は語る。", "佐藤花子は、「二号店を開きます」と胸を張る。"]],
      ["zh", "阳光面包店", "我们三月开第二家店。店长是张伟。", ["“我们三月开第二家店”，张伟说。", "张伟说“我们三月开第二家店”。", "张伟告诉记者，“我们三月开第二家店”。", "张伟宣布“我们三月开第二家店”。", "张伟说“开第二家店”。", "张伟：“开第二家店”。"]],
      ["ko", "해맑은빵집", "3월에 두 번째 가게를 엽니다. 점장은 김민수입니다.", ["“두 번째 가게를 엽니다”라고 김민수 점장은 말했다.", "“가게를 엽니다”고 김민수 점장은 말했다."]],
      ["ar", "مخبز الشمس", "نفتح مخبزا ثانيا في مارس. سارة هي المؤسسة.", ["«نفتح مخبزا» قالت سارة."]],
    ] as const;
    for (const [language, company, said, lines] of rows) expect(marked(lines, { language, company, said, given: said }), company).toEqual(lines);
  });

  it("are marked when somebody said them and somebody else is made to, named or not", () => {
    const said = `${NEWS} One customer called the van “a lifeline”. Ruth Adeyemi says: “It's about time.”`;
    const lines = [
      "Tom said: “So we're coming to them.”", "“So we're coming to them.” Tom said it first.", "“So we're coming to them,” said the parish councillor.", "“So we're coming to them,” said a customer in Hexley.",
      "“So we're coming to them,” Ruth Adeyemi told Ida Marsh.", "“So we're coming to them,” said Ida Brown.", "“It's about time,” said the mayor.", "One customer has it: “It's about time.”", "Villagers call the van “a lifeline”.",
    ];
    expect(marked(lines, { said, given: said, agreed: [IDA] })).toEqual(lines);
    // Nobody is known to have said these, so the mayor isn't either.
    const written = `${NEWS}\n\n“It's a lifeline.”`;
    expect(marked(["“It's a lifeline,” said the mayor.", "“It's a lifeline.”"], { said: written, given: written })).toEqual(["“It's a lifeline,” said the mayor."]);
  });

  it("are marked when somebody said them and they go to a neighbour, or to two people", () => {
    const lines = [
      "“So we're coming to them.” – a neighbour in Hexley", "“So we're coming to them.” (a neighbour)", "“So we're coming to them.”\na neighbour, Hexley", "“So we're coming to them.” – Sue, a neighbour", "“So we're coming to them!” a neighbour cheered.", "Jo said: “So we're coming to them.”",
      "“So we're coming to them,” said Ida Marsh and Ruth Adeyemi.", "“So we're coming to them,” said Ruth Adeyemi at the Ida Marsh Show.", "In the Old Fire Station Ruth Marsh put it this way: “So we're coming to them.”",
      "At the Hexley Show Ruth Marsh said to Ida Marsh: “So we're coming to them.”", "In Ruth Adeyemi's words to Ida Marsh: “So we're coming to them.”",
    ];
    expect(marked(lines, { agreed: [IDA] })).toEqual(lines);
    const auf = { language: "de", company: "Bäckerei Jansen", said: "", given: "Wir eröffnen im März.", agreed: [{ words: "Gutes Brot braucht Zeit.", person: "Jens Jansen", role: "Gründer" }] };
    expect(marked(["„Gutes Brot braucht Zeit.“ – eine Kundin aus Jever", "„Gutes Brot braucht Zeit.“ – Jens Jansen, Gründer", "„Gutes Brot braucht Zeit.“ – der Gründer"], auf)).toEqual(["„Gutes Brot braucht Zeit.“ – eine Kundin aus Jever"]);
  });

  it("are marked when they are a line of a list, whatever it starts with", () => {
    for (const dot of ["–", "—", "•"]) {
      const said = `We open in Leeds on 3 March.\n${dot} Room for 20 people\n${dot} The first 50 customers get a free loaf ${dot} no catch\nTom Alder told us more. Jo Reed is the mayor.`;
      const facts = { company: "Alder Bakery", said, given: said };
      const lines = ["“The first 50 customers get a free loaf,” said Jo Reed.", "“The first 50 customers get a free loaf,” he said.", "“Room for 20 people,” said Tom Alder.", "“Room for 20 people,” he said.", "She says:\n– Room for 20 people", "From Jo Reed:\n– Room for 20 people", "– Room for 50 people"];
      expect(marked(lines, facts), dot).toEqual(lines);
      // The list itself may be told again.
      expect(marked(["– Room for 20 people\n– The first 50 customers get a free loaf", "It opens with:\n— Room for 20 people"], facts), dot).toEqual([]);
    }
    // What somebody says has who says it after another dash.
    const said = "— Jedziemy do was — cieszy się Ida Marsh.";
    expect(marked(["— Jedziemy do was — mówi Ida Marsh.", "„Jedziemy do was”, mówi Ida Marsh.", "„Jedziemy do was”, mówi Ruth Adeyemi."], { language: "pl", said, given: said })).toEqual(["„Jedziemy do was”, mówi Ruth Adeyemi."]);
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
      "“So we're coming to them.” The van stops in Hexley every week.",
      "Ruth Adeyemi was there.\n\n“So we're coming to them.”",
      // The company's own name beside them is nobody else's.
      "“So we're coming to them,” Ida Marsh of Wrenfold Cycles said.",
      // "She" says nothing of who it is.
      "“So we're coming to them,” she said.",
      "She says: “So we're coming to them.”",
      "They added: “So we're coming to them.”",
      "He added: “So we're coming to them.”",
      "As we said: “So we're coming to them.”",
      "We said: “So we're coming to them.”",
      "In an interview on Monday she said: “So we're coming to them.”",
      "From our founder:\n\n“So we're coming to them.”",
      // A role in capitals is nobody else, and nor is a place, a day or a paper.
      "“So we're coming to them,” said Ida Marsh, Head Driver.",
      "“So we're coming to them,” said Ida Marsh at the Hexley Show.",
      "“So we're coming to them,” said Ida at the Hexley Show.",
      "“So we're coming to them,” said Ida Marsh on Easter Monday.",
      "“So we're coming to them,” Ida Marsh told the Hexley Gazette.",
      "“So we're coming to them,” said Ida Marsh of Hexley Cycling Club.",
      "At the Hexley Show she said: “So we're coming to them.”",
      "On Easter Monday she said: “So we're coming to them.”",
      "She said from Hexley: “So we're coming to them.”",
    ];
    expect(marked(fine, { agreed: [IDA], given: `${NEWS} She is our head driver. He isn't.` })).toEqual([]);
    // Nor is the day or the town that a sentence opens with, whatever small word comes before it.
    const given = `From Monday the van stops at The Old Fire Station. ${NEWS}`;
    for (const opens of ["On Monday,", "From Hexley,", "Last Monday", "In the Old Fire Station"]) expect(marked([`${opens} Ida Marsh said: “So we're coming to them.”`], { agreed: [IDA], given }), opens).toEqual([]);
    const auf = "Ab Montag gibt es Brot für alle. Anna Keller sagt: „Brot ist für alle da.“";
    expect(marked(["Am Montag sagte Anna Keller: „Brot ist für alle da.“", "Dazu sagt Keller: „Brot ist für alle da.“", "Gestern sagte sie: „Brot ist für alle da.“"], { language: "de", company: "Bäckerei Jansen", said: auf, given: auf })).toEqual([]);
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
    const said = "Ruth calls the van a “lifeline”. Ruth says: “It's here to stay.” Ida drives it. Jo says: “Come early.”";
    expect(marked(["Ruth calls the van a “lifeline”.", "“It's here to stay,” says Ruth.", "Ruth says: “It's here to stay.”", "Ruth told us in Hexley: “It's here to stay.”", "“It's here to stay,” says Ruth in Hexley.", "Jo says: “Come early.”"], { said, given: said })).toEqual([]);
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
    // However the sentence around them is turned.
    const rows = [
      ["創業者の山田太郎は「朝のパンを、地域のみんなに。」と話しています。", "「朝のパンを、地域のみんなに。」と山田は言う。"],
      ["创始人张伟说：“让每个人都有面包。”", "“让每个人都有面包”，张伟表示。"],
      ["창업자 김민수는 “모두에게 빵을”이라고 말했습니다.", "“모두에게 빵을”이라고 김민수 대표가 밝혔습니다."],
      ["قالت سارة المؤسسة: «خبز للجميع في المدينة كلها».", "«خبز للجميع في المدينة كلها»، بحسب سارة."],
    ] as const;
    for (const [said, line] of rows) expect(marked([line], { said, given: said }), line).toEqual([]);
  });
});

describe("a name or a title in quotation marks", () => {
  it("is fine as it was given, and with nobody saying it", () => {
    expect(marked(["The van is called “Gert”.", "The van, 'Gert', is red.", "Her book, “A Bike for Every Village”, is out.", "Out now: “A Bike for Every Village”.", "“A Bike for Every Village”"])).toEqual([]);
    expect(marked(["新しい店「自転車屋」が開く。"], { given: "新しい店は自転車屋です。" })).toEqual([]);
    // A whole sentence of the news is no name, and nobody is known to have said it.
    expect(marked(["「修理のバンは月曜日から十二の村を回ります」とのこと。"], { given: "修理のバンは月曜日から十二の村を回ります。" })).toHaveLength(1);
  });

  it("is fine beside somebody's name too, as long as they aren't saying it", () => {
    const fine = [
      "“A Bike for Every Village” took Ida Marsh a year.", "Ida Marsh finished “A Bike for Every Village” at night.", "“A Bike for Every Village”, by Ida Marsh, is out.",
      // In American English the full stop stands inside the marks.
      "Ida Marsh has finished “A Bike for Every Village.”",
    ];
    expect(marked(fine)).toEqual([]);
    const auf = "Am Montag startet die Aktion Brot für alle. Anna Keller leitet die Tafel.";
    expect(marked(["Anna Keller leitet die Aktion „Brot für alle“."], { language: "de", company: "Bäckerei Jansen", said: auf, given: auf })).toEqual([]);
    expect(marked(["Anna Keller wünscht sich „Brot für alle“."], { language: "de", company: "Bäckerei Jansen", said: auf, given: auf })).toHaveLength(1);
    // The same words from two sentences, or with only their first and last in capitals, may be what somebody says.
    const zwei = "Wir danken Anna Keller. Wir eröffnen im März eine Filiale. Ab Montag gilt Rohr frei in 60 Minuten.";
    expect(marked(["Dazu Anna Keller „Wir eröffnen im März“.", "Anna Keller verspricht „Rohr frei in 60 Minuten“.", "Der Betrieb wirbt mit „Rohr frei in 60 Minuten“."], { language: "de", company: "Keller Sanitär", said: zwei, given: zwei })).toEqual([
      "Dazu Anna Keller „Wir eröffnen im März“.",
      "Anna Keller verspricht „Rohr frei in 60 Minuten“.",
    ]);
    const alle = "Our scheme is Bread for all. Ruth Adeyemi is a customer.";
    expect(marked(["Ruth Adeyemi wants “Bread for all”."], { said: alle, given: alle })).toHaveLength(1);
    // The news may have it as its heading.
    const headed = "A Bike for Every Village\nIda Marsh has a new book.";
    expect(marked(fine, { said: headed, given: headed })).toEqual([]);
  });

  it("is fine in English by its capitals, however its sentence goes", () => {
    const said = "We publish A Bike for Every Village by Ida Marsh on 3 March, and Salt Road by Tom Reyes in May. New talk out now. How a River Ends Up on a Wall. Our play is Who Moved the Moon? and Ruth Adeyemi directs it. Our song is Stories from the Allotment. We are in Hexley.";
    const facts = { company: "Quill and Larch Books", said, given: said };
    const fine = [
      "Quill and Larch Books Publishes “A Bike for Every Village”",
      "In “A Bike for Every Village”, Ida Marsh tells how a van came to 12 villages.",
      "In her new book “Salt Road”, Ida Marsh explains where the salt went.",
      "“A Bike for Every Village” tells how a van came to 12 villages.",
      "“Salt Road”, which tells of the old road, is out in May.",
      "Her new book, “A Bike for Every Village”, explains how it all began.",
      "“A Bike for Every Village”, Ida Marsh's new book, costs £12.",
      "“Salt Road”, a first book by Tom Reyes, costs £12.",
      "“Salt Road” – Tom Reyes's first book – costs £12.",
      "“Salt Road”, out in May, follows Ida Marsh along the old road.",
      "Ida Marsh says she will read from “A Bike for Every Village”.",
      "Ruth Adeyemi sings “Stories from the Allotment”.",
      "“Stories from the Allotment”, a song for Ruth Adeyemi's choir, is out.",
      "Ida Marsh wrote “A Bike for Every Village” in Hexley.",
      "Written by Ida Marsh, “A Bike for Every Village” costs £12.",
      "Ida Marsh has a new book, “A Bike for Every Village”.",
      "Ida Marsh leads the talk, “How a River Ends Up on a Wall”.",
      "“How a River Ends Up on a Wall” is free.",
      "Ruth Adeyemi directs “Who Moved the Moon?”",
      "Ruth Adeyemi's play “Who Moved the Moon?” opens in Hexley.",
      "“Who Moved the Moon?”, directed by Ruth Adeyemi, is on until May.",
    ];
    expect(marked(fine, facts)).toEqual([]);
    const lines = [
      "“A Bike for Every Village,” said Ruth Adeyemi.", "“A Bike for Every Village,” beams Ruth Adeyemi.", "“A Bike for Every Village”, according to Ruth Adeyemi.", "“A Bike for Every Village” – Ruth Adeyemi, parish councillor", "“A Bike for Every Village.”\nRuth Adeyemi, parish councillor", "Ruth Adeyemi, parish councillor\n“A Bike for Every Village.”",
      "Ruth Adeyemi: “A Bike for Every Village”", "Ruth Adeyemi said “A Bike for Every Village”.", "Ruth Adeyemi told us that “A Bike for Every Village” is what she wants.", "Ruth Adeyemi replied, “A Bike for Every Village.”", "According to Ruth Adeyemi, “A Bike for Every Village”.", "Ruth Adeyemi wrote, “A Bike for Every Village.”",
      "Ruth Adeyemi told her boss, “A Bike for Every Village.”", "What we need is “A Bike for Every Village”, said Ruth Adeyemi.", "“A Bike for Every Village!” cried Ruth Adeyemi.", "“A Bike for Every Village!” is her wish.",
      // A word or two may be part of what somebody said, and a sentence of the news is no title.
      "Ruth Adeyemi said she lives on “Salt Road”.", "Ruth Adeyemi proclaims “We are in Hexley”.",
    ];
    expect(marked(lines, facts)).toEqual(lines);
    // In German every noun has a capital, so they say less.
    expect(marked(["In „Salt Road“ sagt Tom Reyes viel."], { ...facts, language: "de" })).toHaveLength(1);
  });

  it("isn't one in German when somebody is said to think it", () => {
    const said = "Der Bus ist die Hilfe für viele und ein Stück Heimat für Familien. Unsere Aktion heißt Hilfe für Nachbarn. Ruth Berg unterstützt uns.";
    const facts = { language: "de", company: "Fahrdienst Nordlicht", said, given: said };
    const lines = ["Ruth Berg nennt den Bus eine „Hilfe für viele“.", "Für Ruth Berg ist der Bus ein „Stück Heimat für Familien“.", "Die Pastorin bezeichnet den Bus als „Stück Heimat für Familien“.", "Ruth Berg lobt die „Hilfe für viele“."];
    expect(marked(lines, facts)).toEqual(lines);
    expect(marked(["Ruth Berg nennt die Aktion „Hilfe für Nachbarn“.", "Der Fahrdienst startet die Aktion „Hilfe für Nachbarn“.", "Ruth Bergs Aktion – „Hilfe für Nachbarn“ – beginnt im Mai.", "„Hilfe für Nachbarn“, geplant und geleitet von Ruth Berg, beginnt im Mai.", "„Hilfe für Nachbarn“, die neue Aktion, beginnt im Mai."], facts)).toEqual([]);
    // Who made something isn't saying it, whether the news has it in marks or not. Anybody else beside it may be.
    for (const news of ["Ein Rad für jedes Dorf erscheint im Mai. Ruth Berg liest in Jever.", "Im Mai erscheint „Ein Rad für jedes Dorf“. Ruth Berg liest in Jever."]) {
      const lines = ["„Ein Rad für jedes Dorf“ von Ruth Berg erscheint im Mai.", "Ruth Berg betont „Ein Rad für jedes Dorf“."];
      expect(marked(lines, { ...facts, said: news, given: news }), news).toEqual(lines.slice(1));
    }
    // A heading is no sentence, and a mark of its own is part of the name.
    for (const news of ["Hilfe für Nachbarn\nRuth Berg unterstützt uns.", "Unsere Aktion „Hilfe für Nachbarn!“ beginnt im Mai. Ruth Berg unterstützt uns."]) {
      const name = /Hilfe für Nachbarn!?/.exec(news)![0];
      expect(marked([`Ruth Berg leitet „${name}“ in Jever.`], { ...facts, said: news, given: news }), name).toEqual([]);
    }
  });

  it("is fine after a comma in Japanese, and as long as it is where a person put it in marks", () => {
    const given = "2月12日からみんなのパンを始めます。";
    expect(marked(["ベーカリー山田は2月12日、「みんなのパン」を始める。"], { language: "ja", company: "ベーカリー山田", said: given, given })).toEqual([]);
    const [long, line] = ["2月12日から「みんなで食べよう朝のパン祭り」を始めます。", "ベーカリー山田は2月12日、「みんなで食べよう朝のパン祭り」を始める。"];
    expect(marked([line], { language: "ja", company: "ベーカリー山田", said: long, given: long })).toEqual([]);
    const without = long.replace(/[「」]/g, "");
    expect(marked([line], { language: "ja", company: "ベーカリー山田", said: without, given: without })).toHaveLength(1);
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
    for (const other of ["One customer put it well: “bread for all”.", "Ruth Adeyemi wants “bread for all”.", "One customer calls it “bread for all”.", "They ask for one thing, “bread for all”.", "“Bread for all,” as one customer has it.", "“Bread for all”, as one customer has it.", "On a card was “Bread for all.”", "“Bread for all” is what one customer said.", "“Bread for all”"]) expect(marked([here], { said: other, given: other }), other).toHaveLength(1);
    // Given without the marks, or by Vizzy, it may as well be what somebody thinks.
    const plain = said.replace(/[“”]/g, "");
    expect(marked(fine.slice(0, 1), { said: plain, given: plain })).toHaveLength(1);
    expect(marked(fine.slice(0, 1), { given: said })).toHaveLength(1);
  });

  it("is fine in a language that writes only its first word with a capital", () => {
    const rows = [
      ["de", "Bäckerei Jansen", "Ab März gibt es „Brot für alle“.", "Die Aktion „Brot für alle“ beginnt in allen Filialen der Bäckerei."],
      ["de", "Bäckerei Jansen", "Am Montag starten wir die Aktion Brot für alle.", "Am Montag startet die Bäckerei Jansen die Aktion „Brot für alle“."],
      ["fr", "Boulangerie Morel", "Nous lançons l'opération Du pain pour tous.", "La boulangerie lance l’opération « Du pain pour tous »."],
      ["es", "Panadería Ruiz", "El lunes empieza nuestra campaña Pan para todos.", "La campaña «Pan para todos» empieza el lunes."],
    ] as const;
    for (const [language, company, said, line] of rows) expect(marked([line], { language, company, said, given: said }), line).toEqual([]);
    // The same words after another one may be anybody's.
    expect(marked(["Anna Morel rêve : « Du pain pour tous ».", "Elle veut « Du pain pour tous »."], { language: "fr", company: "Boulangerie Morel", said: rows[2][2], given: rows[2][2] })).toHaveLength(2);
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
