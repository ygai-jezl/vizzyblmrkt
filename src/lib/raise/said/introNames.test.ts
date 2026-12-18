import { describe, expect, it } from "vitest";
import { introducerName } from "@/lib/audience/agentFields";
import { identityScrubber, isEverydayName } from "@/lib/audience/identityScrubber";
import { emptyNameSet, fieldNames, firmPhrases, firmWords, holdsNamed, holdsNameRun, joinNameSets, markNamed, namedWords, type NameSet } from "./introNames";
import { introNamesFrom, namedIn, namesSomeone, scrubIntroText, type IntroNames } from "./introPairs";

/**
 * Made-up people, firms and brands throughout: Jane Okafor, Ben, Lena, Tom, Priya, Sam, Jo Adeyemi,
 * Lance Call, Mark Do, Balderwick, Monzola, Brightpath and Fitwellia are nobody.
 */

const named = (bodies: string[]) => namedWords(bodies.map((body) => ({ body })));
const capOnly = (words: Iterable<string>): NameSet => ({ ...emptyNameSet(), cap: new Set(words) });

describe("the words in intros written as names", () => {
  it("finds a name written as one word, mid sentence or on a sign off line", () => {
    expect([...named(["Hi Jane, Tom suggested I write. I loved Balderwick's note on Monzola.\nBest,\nPriya"])].sort()).toEqual(["balderwick", "jane", "monzola", "priya", "tom"]);
  });

  it("reads the word after a greeting's comma as a sentence's first, and never counts an opener, an ask or The", () => {
    const n = named([
      "Hi Ben, Hope you're well. Worth a chat?",
      "Curious if this fits. Fancy a look at the numbers? Feel free to say no. Appreciate your time.",
      "Looking forward to hearing from you. Always happy to share more. Kindly let me know.",
      "We were featured in The Times. The deck is attached.\nAll The Best,\nThe Fitwellia Team",
    ]);
    expect([...n].sort()).toEqual(["ben", "fitwellia", "times"]);
  });

  it("never reads a small word's contraction as a name, but reads a name's", () => {
    expect(named(["Don't hesitate to ask. I'm happy to share more. We're growing fast."]).size).toBe(0);
    expect([...named(["We met last week, and Tom'll send you our deck. Priya'd be glad to join."])].sort()).toEqual(["priya", "tom"]);
    expect(markNamed("Tom'll send it.", capOnly(["tom"]))).toBe("[name]'ll send it.");
    expect(holdsNamed("Don't open with a pleasantry.", capOnly(["don"]))).toBe(false);
  });

  it("counts a sentence's first word that the intros never write in lower case, and a sign off's name even when they do", () => {
    expect([...named(["Fitwellia helps clinics fill slots. June at Brightpath suggested I write."])].sort()).toEqual(["brightpath", "fitwellia", "june"]);
    expect([...named(["We will call you.\nBest,\nWill"])]).toEqual(["will"]);
  });

  it("reads plain words together in the middle of a sentence as a name, and takes it out as one", () => {
    const n = capOnly(named(["I loved First Round's note on clinics."]));
    expect([...n.cap]).toEqual(["first round"]);
    expect(markNamed("I loved First Round's note on clinics.", n)).toBe("I loved [name] [name]'s note on clinics.");
    expect(holdsNamed("First line: say why them.", n)).toBe(false);
    expect(holdsNamed("Mention First Round by name.", n)).toBe(true);
  });

  it("reads an email's subject as all sentence starts, keeps a line's words to that line, and ignores links and addresses", () => {
    const n = namedWords([
      { subject: "Quick Question About Clinic Scheduling", body: "Hi Lena,\nWe make clinic scheduling simple. See fitwellia.example.test/deck or write to sam@fitwellia.example.test.\nThanks\nSam" },
    ]);
    expect([...n].sort()).toEqual(["lena", "sam"]);
  });

  it("refuses two capitalised words together only when one is not a plain word", () => {
    expect(holdsNameRun("Say Will Price suggested it.")).toBe(true);
    expect(holdsNameRun("Mention Point Nine by name.")).toBe(true);
    expect(holdsNameRun("Use British English spelling.")).toBe(false);
    expect(holdsNameRun("Write the subject in Title Case.")).toBe(false);
    expect(holdsNameRun("Sign off.\nSam")).toBe(false);
  });
});

describe("a person's own fields", () => {
  it("files their name, firm and introducer by how sure each word is", () => {
    const f = fieldNames({ name: "Ben Do", firm: "Craft Ventures", introducer: introducerName("Mutual connection: Will Price", "Craft Ventures") }, isEverydayName);
    // The firm's whole name counts in any case too, as not every word of it is a plain word.
    expect([...f.names.any].sort()).toEqual(["craft ventures"]);
    // Everyday names ("Will", "Price") count only mid sentence, after a greeting or when addressed: the model never sees them with a capital.
    expect([...f.names.mid].sort()).toEqual(["craft", "do", "price", "will"]);
    // A short name ("Ben", a word in Dutch) counts written as a name or greeted, and the model never sees it in any case.
    expect([...f.names.cap].sort()).toEqual(["ben", "craft ventures"]);
    // "Do" is also a small word, so it counts only mid sentence, as a particle does.
    expect([...f.names.greeted]).toEqual(["ben"]);
    expect([...f.takeOut]).toEqual(["ben"]);
    const g = fieldNames({ name: "Grace Okafor", firm: "Lead Edge Capital", introducer: introducerName("Intro via Jo Adeyemi at the YC event") }, isEverydayName);
    expect([...g.names.greeted]).toEqual(["grace"]);
    expect([...g.names.any].sort()).toEqual(["lead edge", "lead edge capital", "okafor"]);
    expect([...g.takeOut].sort()).toEqual(["adeyemi", "edge", "jo", "yc"]);
    // The introducer written with capitals counts as a name; the firm's words and "YC" only mid sentence, as the model never sees them.
    expect([...g.names.cap].sort()).toEqual(["adeyemi", "jo", "lead edge", "lead edge capital"]);
    expect([...g.names.mid].sort()).toEqual(["edge", "grace", "lead", "yc"]);
    // The firm's initials with and without its generic ending, and the introducer's "YC" as written.
    expect([...g.names.upper].sort()).toEqual(["le", "lec", "yc"]);
  });

  it("takes a firm's words without its generic ones, with its whole name as a phrase", () => {
    expect(firmWords("Meadow Seed Fund")).toEqual(["meadow"]);
    expect(firmWords("First Round Capital")).toEqual(["first", "round"]);
    expect(firmPhrases("First Round Capital")).toEqual(["first round capital", "first round"]);
    expect(firmPhrases("Founders Fund")).toEqual(["founders fund"]);
    expect(introducerName("Introducer: Sam")).toBe("Sam");
    expect(introducerName("Cold, met at the demo event")).toBe("");
  });
});

describe("a learned rule or example that names someone", () => {
  // Jane Okafor at Lead Edge Capital, who came through "Intro via June at Brightpath"; Lance Call at
  // firstminute; Ben Do at Craft Ventures, through "Mutual connection: Sam"; Mark Hale at Story Ventures.
  const people = [
    { id: "ct_jane", name: "Jane Okafor", email: "jane@leadedge.example.test", firm: "Lead Edge Capital", route: "Intro via June at Brightpath" },
    { id: "ct_lance", name: "Lance Call", email: "lance@firstminute.example.test", firm: "firstminute", route: "" },
    { id: "ct_ben", name: "Ben Do", email: "ben@craft.example.test", firm: "Craft Ventures", route: "Mutual connection: Sam" },
    { id: "ct_mark", name: "Mark Hale", email: "mark@story.example.test", firm: "Story Ventures", route: "Event" },
  ];
  const names = introNamesFrom(people.map((p) => ({ id: p.id, name: p.name, email: p.email, firm: p.firm, routeIn: p.route })));
  const n = joinNameSets(names.fields, capOnly(named(["Hi Jane, June at Brightpath suggested I write. Loved firstminute's bet on clinics.\nBest,\nPriya"])));

  it("keeps the rules a team writes, whatever words their investors' names and firms hold", () => {
    for (const rule of [
      "Lead with the result, not the company.",
      "Open with why this investor.",
      "Craft a one line subject.",
      "Ask for a call, not the deck.",
      "Call out one number in the first line.",
      "Do not use exclamation marks.",
      "Don't open with a pleasantry.",
      "Drop 'Hope you're well' and start with the point.",
      "End with a short ask such as 'Worth a chat?'",
      "Never write 'Looking forward to hearing from you'.",
      "Name the mutual connection first.",
      "Thank the introducer in the first line.",
      "Keep the tone friendly and mention the event where you met.",
      "Skip the company history.",
      "The ask comes last.",
      "Use British English spelling.",
      "Write the subject in Title Case.",
    ])
      expect(namesSomeone(rule, names, n), rule).toBe(false);
  });

  it("refuses an investor, a firm or an introducer in any of the ways they are written", () => {
    for (const line of [
      "Hey ben, loved your post on clinics.",
      "hey mark, quick one.",
      "Given Craft's focus on vertical software, this fits.",
      "Mention Lead Edge first.",
      "Thank Brightpath for the intro.",
      "Say June suggested it.",
      "Sam said you back clinic software.",
      "Sign off with Best, Priya.",
      "Ask Lance Call for a call.",
      "Write to jane@leadedge.example.test.",
      "Hi Jane, thanks for the time.",
      "Okafor liked the deck.",
    ])
      expect(namesSomeone(line, names, n), line).toBe(true);
  });

  // A firm or introducer counts in a rule only written as a name: the model never sees them, which
  // the words below show, so "event" or "general" in a rule is the team's own word.
  it("takes them out of the words the model sees, in lower case and in a script without capitals too", () => {
    const scrub = names.people.get("ct_jane")!;
    // Every person's scrubber runs on every intro, so Lance Call's takes out "Call" too: the model sees less, never more.
    expect(scrubIntroText("Hi Jane, June at Brightpath suggested I write. Loved firstminute's bet, and hey ben too. Call 020 7946 0000 or see lnkd.in/abc", scrub, names, n)).toBe(
      "Hi [name], [name] at [name] suggested I write. Loved [name]'s bet, and hey [name] too. [name] [phone] or see [link]",
    );
    const han = fieldNames({ name: "", firm: "红杉中国", introducer: "" }, isEverydayName);
    expect(scrubIntroText("我们很喜欢红杉中国的投资", scrub, { takeOut: han.takeOut, takeOutCap: han.takeOutCap }, joinNameSets(n, han.names))).not.toContain("红杉中国");
  });
});

describe("investors addressed in lower case, firms in links, and names in other languages", () => {
  // Made-up investors: Mark Hale, Will Fenn, Max Orr, Rose Lund, Grant Ives, Sky Moss, Hope Vale and
  // Chase Iyer at Story Ventures, Social Capital, Index Ventures and Union Square Ventures; Jan de
  // Vries, Ana da Silva and Ai Tanaka; introducers through a LinkedIn link and a Product Hunt launch.
  const people = [
    { name: "Mark Hale", firm: "Story Ventures", route: "" },
    { name: "Will Fenn", firm: "Social Capital", route: "https://www.linkedin.com/in/samlee" },
    { name: "Max Orr", firm: "Index Ventures", route: "Product Hunt launch" },
    { name: "Rose Lund", firm: "Union Square Ventures", route: "Existing investor" },
    { name: "Grant Ives", firm: "", route: "" },
    { name: "Sky Moss", firm: "", route: "" },
    { name: "Hope Vale", firm: "", route: "" },
    { name: "Chase Iyer", firm: "", route: "" },
    { name: "Jan de Vries", firm: "", route: "" },
    { name: "Ana da Silva", firm: "", route: "" },
    { name: "Ai Tanaka", firm: "", route: "" },
  ];
  const names = introNamesFrom(people.map((p, i) => ({ id: `ct_${i}`, name: p.name, email: null, firm: p.firm, routeIn: p.route })));
  const n = names.fields;

  it("refuses an investor addressed by name in lower case, and a firm's initials", () => {
    for (const line of [
      "mark, a mutual friend said we should talk.",
      "will, a friend said to write.",
      "max, thanks for reading.",
      "rose - good to meet at the event.",
      "grant, your health team came up.",
      "sky, loved your post.",
      "hey hope, quick one.",
      "hey chase - quick one.",
      "Given USV's focus, this fits.",
    ])
      expect(namesSomeone(line, names, n), line).toBe(true);
    // A name in a Title Case subject is caught by the names the pairs hold, as the learner builds them.
    const subject = "Intro To Sam Lee At Acme";
    const withPairs = joinNameSets(n, capOnly(namedWords([{ subject, body: "Hi Ben, a friend suggested I write." }])));
    expect(namesSomeone(`${subject}\nHi [name], a friend suggested I write.`, names, withPairs)).toBe(true);
  });

  it("keeps rules that share a word with a firm, an introducer or a name, in English and in other languages", () => {
    for (const rule of [
      "Social proof comes after the problem.",
      "Story before numbers, always.",
      "Index the ask to one clear question.",
      "Product first, then the team.",
      "Launch news goes last.",
      "Existing customers come before the market size.",
      "Use Oxford commas.",
      "Prefer Australian spelling.",
      "Write 'Speak soon' to sign off.",
      "Lead with the outcome, not the AI.",
      "Houd de notitie kort en stel één vraag aan het einde.",
      "Comece com o resultado de um cliente.",
    ])
      expect(namesSomeone(rule, names, n), rule).toBe(false);
    // An example's Title Case subject is read word by word.
    expect(namesSomeone("Physio Clinics Waste Empty Slots\nHi [name], we help clinics fill empty slots. Open to a call?", names, n, { example: true })).toBe(false);
  });

  it("takes a link out whole whatever Route in holds, and never reads its parts as names", () => {
    expect([...names.takeOut]).not.toEqual(expect.arrayContaining(["https"]));
    expect([...names.takeOut].some((w) => ["https", "www", "com", "linkedin"].includes(w))).toBe(false);
    const scrub = names.people.get("ct_1")!;
    expect(scrubIntroText("Book at calendly.com/jess-carter/30min or see https://www.fitwell.health/team/tom-baker", scrub, names, n)).toBe("Book at [link] or see [link]");
  });
});

describe("firms in capitals, names in other languages, what the model sees, and rules kept for everyday names", () => {
  // Made-up investors and firms: Grace Okafor at QRX, Will Brandt at NEB (through JB), Max Holm at
  // Kestrel Pine Partners, Mark Dunn at Z Harbour, Lena Ruiz at Ultra Sound Partners, Sam Tran at
  // Calculus Capital, Frank Ode at Iris Point Partners, Page Lin at Index Ventures (through Les
  // Okoro), and Day Ross and Strong Bay at Story Ventures.
  const people = [
    { name: "Grace Okafor", firm: "QRX", route: "" },
    { name: "Will Brandt", firm: "NEB", route: "Intro via JB" },
    { name: "Max Holm", firm: "Kestrel Pine Partners", route: "" },
    { name: "Mark Dunn", firm: "Z Harbour", route: "" },
    { name: "Lena Ruiz", firm: "Ultra Sound Partners", route: "" },
    { name: "Sam Tran", firm: "Calculus Capital", route: "" },
    { name: "Frank Ode", firm: "Iris Point Partners", route: "" },
    { name: "Page Lin", firm: "Index Ventures", route: "Intro via Les Okoro" },
    { name: "Day Ross", firm: "Story Ventures", route: "" },
    { name: "Strong Bay", firm: "Story Ventures", route: "" },
  ];
  const names = introNamesFrom(people.map((p, i) => ({ id: `ct_${i}`, name: p.name, email: null, firm: p.firm, routeIn: p.route })));
  const n = names.fields;
  const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, n, names.own.get(`ct_${i}`));

  it("refuses a firm or introducer written in capitals, and a firm's two letter initials", () => {
    for (const line of ["Reference QRX's essays on network effects early.", "Cite NEB's note on clinics.", "Cite KP's note on clinics.", "Say you are a ZH alum.", "Thank JB for the intro."])
      expect(namesSomeone(line, names, n), line).toBe(true);
    expect(seen(0, "QRX's essays shaped our product. JB said hi.")).toBe("[name]'s essays shaped our product. [name] said hi.");
    // Everyday initials stay words, whatever a firm's initials spell or an investor is called.
    for (const rule of ["Use US spelling.", "Put the introducer in CC.", "Mention IP only if they ask.", "Give the TAM in one line.", "Skip TAM and SAM figures in the first line."])
      expect(namesSomeone(rule, names, n), rule).toBe(false);
  });

  it("refuses an everyday name after a greeting or sign off, in English or another language", () => {
    for (const line of ["hola grace, the health team came up.", "hej will, vi hjälper kliniker.", "bonjour grace, une question.", "see you soon, mark", "speak soon\nmark"])
      expect(namesSomeone(line, names, n), line).toBe(true);
    expect(namesSomeone("Hi, hope you're well.", names, joinNameSets(n, fieldNames({ name: "Hope Vale", firm: "", introducer: "" }, isEverydayName).names))).toBe(false);
  });

  it("keeps plain rules that end on an investor's everyday name", () => {
    for (const rule of ["End with a question mark.", "Keep it to three lines max.", "Be warm but frank.", "Keep it to one page.", "Suggest two times on the same day.", "Make the first line strong.", "Offer coffee."])
      expect(namesSomeone(rule, names, joinNameSets(n, capOnly(["coffee"]))), rule).toBe(false);
  });

  it("never shows the model an investor's own name in their intro, in any case, or a firm's or introducer's plain words with a capital", () => {
    expect(seen(2, "thanks again max! we will send the deck.")).toBe("thanks again [name]! we will send the deck.");
    expect(seen(0, "hi again grace, loved your post")).toBe("hi again [name], loved your post");
    expect(seen(1, "great to meet you will, loved your post")).toBe("great to meet you [name], loved your post");
    expect(seen(7, "Index backed two clinic tools. Les suggested I write. Index the ask to one question.")).toBe("[name] backed two clinic tools. [name] suggested I write. [name] the ask to one question.");
    expect(seen(8, "Story's bet on clinic software caught my eye. Our story is simple.")).toBe("[name]'s bet on clinic software caught my eye. Our story is simple.");
    // A rule the model may still write with those words is kept: it never saw them as names. An
    // example that has one with a capital is left out all the same.
    expect(namesSomeone("Index the ask to one clear question.", names, n)).toBe(false);
    expect(namesSomeone("Index backed two clinic tools I admire. Open to a call?", names, n, { example: true })).toBe(true);
    expect(namesSomeone("Our story is simple. Open to a call?", names, n, { example: true })).toBe(false);
  });

  it("refuses names written in capitals, a firm's whole name too", () => {
    const firstRound = fieldNames({ name: "Ada Quinn", firm: "First Round Capital", introducer: introducerName("Intro via Will Price") }, isEverydayName);
    const both = joinNameSets(n, firstRound.names);
    expect(namesSomeone("WILL PRICE said FIRST ROUND backs clinics.", names, both)).toBe(true);
  });

  it("reads a German intro's capitals as names, so its nouns are taken out and a third person is too", () => {
    const sides = [{ body: "Hallo Frau Weber,\nLukas hat mir empfohlen, Ihnen zu schreiben. Viele Praxen verlieren jede Woche Stunden.\nViele Grüße\nTom" }];
    const found = namedWords(sides);
    expect([...found]).toEqual(expect.arrayContaining(["weber", "lukas", "tom"]));
    const withPairs = joinNameSets(n, capOnly(found));
    expect(namesSomeone("Mention Lukas in the first line.", names, withPairs)).toBe(true);
    expect(namesSomeone("Nenne Frau Weber zuerst.", names, withPairs)).toBe(true);
    // An English intro that holds a word German also has ("MIT", "Uber") is still read as English.
    const english = namedWords([{ body: "Hey Ben! Ex-Uber PM, MIT grad. Priya Shah said you back clinic tools. Coffee next week?" }]);
    expect([...english]).toEqual(expect.arrayContaining(["priya", "shah"]));
  });

  it("keeps Spanish and French rules that quote a sentence's first words", () => {
    const sides = [
      { body: "Hola Luis,\nEspero que estés bien. Te escribo porque ayudamos a clínicas. ¿Hablamos?\nUn saludo,\nAna" },
      { body: "Bonjour Luis,\nJ'espère que vous allez bien. Nous aidons les cliniques.\nCordialement,\nAna" },
    ];
    const found = namedWords(sides);
    expect([...found].sort()).toEqual(["ana", "luis"]);
    const withPairs = joinNameSets(n, capOnly(found));
    for (const rule of [
      "Termina con una pregunta corta como '¿Hablamos?'.",
      "Empieza con 'Te escribo porque' en vez de 'Espero que estés bien'.",
      "Commencez par « Nous aidons » plutôt que « J'espère que vous allez bien ».",
      "Avoid Dear Sir or Madam.",
    ])
      expect(namesSomeone(rule, names, withPairs), rule).toBe(false);
  });

  it("reads a Title Case line as a subject only in an example's first line, never in a rule", () => {
    for (const rule of ["Mention Sarah Lee first.", "Thank Sarah Lee early.", "Name Kestrel Health early."]) expect(namesSomeone(rule, names, n), rule).toBe(true);
    expect(namesSomeone("Physio Clinics Waste Empty Slots\nHi [name], open to a call?", names, n, { example: true })).toBe(false);
  });

  it("reads long lines of capitals quickly", () => {
    const long = Array.from({ length: 1300 }, () => "Ab").join(" ");
    const plain = Array.from({ length: 800 }, () => "Word").join(" ");
    const started = performance.now();
    markNamed(long, joinNameSets(n, capOnly(["first round capital"])));
    markNamed(`Loved it. ${plain}`, joinNameSets(n, capOnly(namedWords([{ body: `Loved it. ${plain}` }]))));
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("names the pairs write, scripts without spaces, particles and everyday names at a rule's start", () => {
  // Made-up investors: Ada Kim at Hanbit Ventures through 윤다온, Ana do Carmo, Carlos de la Fuente,
  // Jan van der Berg, Max Lund, Chase Orr and Strong Bay; an introducer Søren Holm; a cofounder Priya.
  const people = [
    { name: "Ada Kim", firm: "한빛벤처스", route: "윤다온" },
    { name: "Ana do Carmo", firm: "", route: "" },
    { name: "Carlos de la Fuente", firm: "", route: "" },
    { name: "Jan van der Berg", firm: "", route: "" },
    { name: "Max Lund", firm: "", route: "" },
    { name: "Chase Orr", firm: "ハヤテキャピタル", route: "ダニエル" },
    { name: "Strong Bay", firm: "", route: "Intro via Søren Holm" },
  ];
  const names = introNamesFrom(people.map((p, i) => ({ id: `ct_${i}`, name: p.name, email: null, firm: p.firm, routeIn: p.route })));
  const n = names.fields;
  const seen = (i: number, text: string, named: NameSet = n) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("takes a name the pairs write with a capital out of what the model sees in any case", () => {
    const named = joinNameSets(n, capOnly(namedWords([{ body: "Hi Ada, my cofounder Priya Raman and I build clinic scheduling." }, { body: "hey ada, priya and i fill empty slots. thanks again priya!" }])));
    expect(seen(0, "hey ada, priya and i fill empty slots. thanks again priya!", named)).toBe("hey [name], [name] and i fill empty slots. thanks again [name]!");
    // An everyday name in lower case is the word: "we will" stays.
    expect(seen(0, "we will send the deck.", joinNameSets(named, capOnly(["will"])))).toBe("we will send the deck.");
  });

  it("takes Korean, Japanese and Thai names out of what the model sees, inside longer words too", () => {
    expect(seen(0, "윤다온님이 소개해 주셨습니다. 한빛벤처스의 투자 방향과 맞습니다.")).toBe("[name]님이 소개해 주셨습니다. [name]의 투자 방향과 맞습니다.");
    expect(seen(5, "ダニエルさんから紹介されました。ハヤテキャピタルの投資に興味があります。")).toBe("[name]さんから紹介されました。[name]の投資に興味があります。");
    const thai = fieldNames({ name: "", firm: "", introducer: "วิชัย" }, isEverydayName);
    expect(scrubIntroText("คุณวิชัยแนะนำให้ติดต่อ", names.people.get("ct_0")!, { takeOut: thai.takeOut, takeOutCap: thai.takeOutCap }, joinNameSets(n, thai.names))).toBe("คุณ[name]แนะนำให้ติดต่อ");
    expect(namesSomeone("윤다온님을 먼저 언급하세요.", names, n)).toBe(true);
  });

  it("keeps rules that start with a name's particle or an everyday name, and still refuses them mid sentence", () => {
    for (const rule of [
      "Do not open with Dear.",
      "Do say why the fund is a fit.",
      "La primera línea dice el problema.",
      "De entrada, di por qué encaja.",
      "Van de eerste zin een vraag maken.",
      "Max two short paragraphs.",
      "Chase up after a week.",
      "Strong verbs over adjectives.",
      "Favour Hi over Dear.",
      "Choose Hey over Hello.",
      "Sign off with Warmest regards.",
      "Sluit af met Groetjes.",
    ])
      expect(namesSomeone(rule, names, n), rule).toBe(false);
    for (const line of ["Mention Van der Berg first.", "Thank Max for the call.", "hey max, quick one."]) expect(namesSomeone(line, names, n), line).toBe(true);
  });

  it("takes an investor's short name out of their own intro, and refuses it when addressed", () => {
    const ben = fieldNames({ name: "Benjamin Fairway", firm: "", introducer: "" }, isEverydayName);
    const withBen: IntroNames = { ...names, people: new Map([...names.people, ["ct_ben", identityScrubber({ name: "Benjamin Fairway", email: null })]]), fields: joinNameSets(n, ben.names), own: new Map([...names.own, ["ct_ben", ben.own]]) };
    expect(scrubIntroText("ben, quick one: open to a call?", withBen.people.get("ct_ben")!, withBen, withBen.fields, withBen.own.get("ct_ben"))).toBe("[name], quick one: open to a call?");
    expect(namesSomeone("ben, quick one: open to a call?", withBen, withBen.fields, { example: true })).toBe(true);
    expect(namesSomeone("Keep the benefit up front.", withBen, withBen.fields)).toBe(false);
  });

  it("leaves an example out that holds a name the pairs write, in any case", () => {
    const named = joinNameSets(n, capOnly(namedWords([{ body: "Hi Ada, my cofounder Priya Raman and I build clinic scheduling." }])));
    expect(namesSomeone("hey [name], priya suggested i reach out.", names, named, { example: true })).toBe(true);
    expect(namesSomeone("Write in lower case.", names, named)).toBe(false);
  });

  it("counts an everyday name the pairs write as one only mid sentence in a rule, and hides it with a capital from the model", () => {
    const sides = [
      { body: "Hi Max, we fill empty slots. Mark at Kestrel said to write." },
      { body: "Will you be around next week? Speak soon." },
    ];
    const named = namedIn(names, sides.map((sd) => ({ channel: "linkedin" as const, subject: "", body: sd.body, offered: { subject: "", body: sd.body } })));
    for (const rule of ["Max two short paragraphs.", "Mark the ask clearly."]) expect(namesSomeone(rule, names, named), rule).toBe(false);
    expect(namesSomeone("Thank Mark for the intro.", names, named)).toBe(true);
    expect(seen(0, "Mark at Kestrel said to write. Max is busy. We will mark it.", named)).toBe("[name] at [name] said to write. [name] is busy. We will mark it.");
  });

  it("reads letters with no accent to take off as identityScrubber does", () => {
    expect(seen(6, "soren suggested I write, and Søren's note helped.")).toBe("[name] suggested I write, and [name]'s note helped.");
  });
});

describe("short names, intros written in lower case, other investors, and name parts that are small words", () => {
  // Made-up investors: Thomas Ashworth, Ada Testwell, Mark Hill, Per Lindqvist, Minh Le, Lieke Van
  // Dijk, Marco Di Stefano, Lucia Del Rio, Fahad Al-Rashid, Lisa Su, Wayne Fairbank, Mateo Garcia.
  const people = [
    { name: "Thomas Ashworth", firm: "Northfield Ventures" },
    { name: "Ada Testwell", firm: "" },
    { name: "Mark Hill", firm: "" },
    { name: "Per Lindqvist", firm: "" },
    { name: "Minh Le", firm: "" },
    { name: "Lieke Van Dijk", firm: "" },
    { name: "Marco Di Stefano", firm: "" },
    { name: "Lucia Del Rio", firm: "" },
    { name: "Fahad Al-Rashid", firm: "" },
    { name: "Lisa Su", firm: "" },
    { name: "Wayne Fairbank", firm: "" },
    { name: "Mateo Garcia", firm: "" },
  ];
  const names = introNamesFrom(people.map((p, i) => ({ id: `ct_${i}`, name: p.name, email: null, firm: p.firm, routeIn: "" })));
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const sent = ["hey tom, quick one: priya and i fill empty slots for physios. open to a call?", "Hi Ada, Priya suggested I write. We fill empty slots. Open to a call?", "hey ada, mark hill at kestrel is leading. open to a call?"];
  const named = namedIn(names, sent.map(toSide));
  const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("takes an investor's short name out of their own intro, and a name an intro in lower case also writes", () => {
    expect(seen(0, sent[0]!)).toBe("hey [name], quick one: [name] and i fill empty slots for physios. open to a call?");
    expect(namesSomeone("hey tom, quick one: open to a call?", names, named, { example: true })).toBe(true);
    expect(namesSomeone("hey [name], quick one: priya and i fill empty slots.", names, named, { example: true })).toBe(true);
  });

  it("takes another investor in the pairs out of every intro", () => {
    expect(seen(1, sent[2]!)).not.toContain("mark hill");
  });

  it("keeps rules whose small words are someone's name part, and plain rules after a sign off word", () => {
    for (const rule of [
      "One idea per sentence.",
      "Keep to one ask per note.",
      "Commencez par le prénom.",
      "Gebruik de voornaam van de investeerder.",
      "Inizia con il nome di battesimo.",
      "Pon la pregunta al final del mensaje.",
      "Usa su nombre de pila.",
      "Explain in one line why this is the best way to reach them.",
      "Sign off with cheers mate on casual notes.",
    ])
      expect(namesSomeone(rule, names, named), rule).toBe(false);
    for (const line of ["Thank Per for the intro.", "Mention Van Dijk first."]) expect(namesSomeone(line, names, named), line).toBe(true);
  });

  it("keeps an example whose short subject is plain words", () => {
    expect(namesSomeone("Fundraising Update\nHi [name], a quick update on our raise.", names, named, { example: true })).toBe(false);
  });
});

describe("introducers and firms in lower case, intros that keep the draft's greeting, surnames that are words, sign offs", () => {
  // Made-up investors: Ada Kemp (through Mark Hill), Ben Ruiz (at Long Hill Ventures, through Sam
  // Green), Clare Short, Grace Long, Joan Price, Frances Way and Mia Day.
  const people = [
    { name: "Ada Kemp", firm: "", route: "Intro via Mark Hill" },
    { name: "Ben Ruiz", firm: "Long Hill Ventures", route: "Intro via Sam Green" },
    { name: "Clare Short", firm: "", route: "" },
    { name: "Grace Long", firm: "", route: "" },
    { name: "Joan Price", firm: "", route: "" },
    { name: "Frances Way", firm: "", route: "" },
    { name: "Mia Day", firm: "", route: "" },
  ];
  const names = introNamesFrom(people.map((p, i) => ({ id: `ct_${i}`, name: p.name, email: null, firm: p.firm, routeIn: p.route })));
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const sent = [
    "Hi Ada, we fill empty slots for physios. Priya suggested I write to you first. Worth a chat?",
    "Hi Ben,\n\npriya said you'd like this. we fill empty slots for physios.\n\nBest,\nJez",
  ];
  const named = namedIn(names, sent.map(toSide));
  const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("takes an introducer and a firm's whole name out in lower case too, and refuses them", () => {
    expect(seen(0, "hey ada, mark hill said you'd be the right person.")).toBe("hey [name], [name] [name] said you'd be the right person.");
    expect(seen(1, "loved long hill's note.")).toBe("loved [name] [name]'s note.");
    expect(seen(1, "hey ben, sam green said to write.")).toBe("hey [name], [name] [name] said to write.");
    for (const line of ["Name mark hill as the introducer.", "Mention long hill's note on clinics in the opener."]) expect(namesSomeone(line, names, named), line).toBe(true);
    // One everyday word alone is the word.
    expect(namesSomeone("Mark the ask clearly, and keep it short.", names, named)).toBe(false);
  });

  it("reads an intro in lower case as one even when it keeps the draft's greeting and sign off", () => {
    expect(seen(1, sent[1]!)).not.toContain("priya");
    expect(seen(0, sent[0]!)).not.toContain("Priya");
    expect(namesSomeone("Hi [name], we fill empty slots for physios. Priya suggested I write to you first. Worth a chat?", names, named, { example: true })).toBe(true);
  });

  it("keeps rules that start with a surname that is a word, or have one after a colon", () => {
    for (const rule of ["Tone: short, warm and direct.", "Style: short, plain sentences.", "Short, direct sentences work best.", "Long, formal openers get cut.", "Price: leave the round size out."])
      expect(namesSomeone(rule, names, named), rule).toBe(false);
    expect(namesSomeone("grace, quick one: open to a call?", names, named, { example: true })).toBe(true);
  });

  it("counts a name after a sign off only with a comma or line break between", () => {
    for (const rule of ["Find the best way to say the ask in one line.", "Tuesday is the best day to send."]) expect(namesSomeone(rule, names, named), rule).toBe(false);
    expect(namesSomeone("Best,\ngrace", names, named, { example: true })).toBe(true);
  });

  it("runs another person's scrubber only where the intro holds one of their words", () => {
    const many = introNamesFrom(Array.from({ length: 12 }, (_, i) => ({ id: `ct_${i}`, name: `Person${String.fromCharCode(97 + i)} Testwell${i}`, email: `p${i}@example.test`, firm: "", routeIn: "" })));
    const body = "x".repeat(4000);
    const started = performance.now();
    for (let k = 0; k < 24; k++) scrubIntroText(body, many.people.get("ct_0")!, many, emptyNameSet(), many.own.get("ct_0"));
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe("lower case notes, how words in Route in, particles, names that are words in other languages, and names in scripts beside Han", () => {
  // Made-up investors: Will Price, Grace Young, Dawn Page, Ruth Ames, Iris Lane (through Tom), Juan de
  // la Cruz, Jan van de Ven, Clara García, Massimo Ferri, Anna Post, Sophie Petit, Kenji Watanabe and
  // Søren Østergaard.
  const people = [
    { name: "Will Price", firm: "Brightway Fund", route: "" },
    { name: "Grace Young", firm: "Long Hill Capital", route: "" },
    { name: "Dawn Page", firm: "Kestrel Ventures", route: "LinkedIn message" },
    { name: "Ruth Ames", firm: "", route: "Reached out on LinkedIn" },
    { name: "Iris Lane", firm: "", route: "Tom introduced us over email last week" },
    { name: "Juan de la Cruz", firm: "Meseta Capital", route: "" },
    { name: "Jan van de Ven", firm: "Gracht Ventures", route: "" },
    { name: "Clara García", firm: "", route: "" },
    { name: "Massimo Ferri", firm: "", route: "" },
    { name: "Anna Post", firm: "", route: "" },
    { name: "Sophie Petit", firm: "", route: "" },
    { name: "Kenji Watanabe", firm: "", route: "" },
    { name: "Søren Østergaard", firm: "", route: "" },
  ];
  const names = introNamesFrom(people.map((p, i) => ({ id: `ct_${i}`, name: p.name, email: null, firm: p.firm, routeIn: p.route })));
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const sent = ["Hi Will, Priya suggested I write to you. We help physio clinics fill empty slots. Worth a call next week?", "hey grace, priya said you'd like what we do, worth a chat?"];
  const named = namedIn(names, sent.map(toSide));
  const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("doesn't take a one sentence note in lower case as proof a name is a plain word", () => {
    expect(seen(0, sent[0]!)).toBe("Hi [name], [name] suggested I write to you. We help physio clinics fill empty slots. Worth a call next week?");
  });

  it("keeps rules that share a how word or a channel with Route in, and still takes out the introducer", () => {
    for (const rule of ["Keep the LinkedIn message under 300 characters.", "Keep it short on LinkedIn.", "Follow up after a week.", "Say what changed since last week.", "Mention what you shipped last week."])
      expect(namesSomeone(rule, names, named), rule).toBe(false);
    expect(seen(4, "Hi Iris, Tom said you'd like this. Worth a chat?")).toBe("Hi [name], [name] said you'd like this. Worth a chat?");
    expect(namesSomeone("Thank Tom for the intro.", names, named)).toBe(true);
  });

  it("keeps rules with the small words of a surname, and refuses the name itself", () => {
    for (const rule of ["Habla de la propuesta de valor en una frase.", "Gebruik de voornaam van de investeerder.", "Noem de naam van de klant niet."])
      expect(namesSomeone(rule, names, named), rule).toBe(false);
    for (const line of ["Thank Juan for the intro.", "Mention Van de Ven's fund."]) expect(namesSomeone(line, names, named), line).toBe(true);
  });

  it("keeps rules with a name that is a plain word in another language, and refuses it written as a name", () => {
    for (const rule of ["Termina con una pregunta clara.", "Al massimo tre frasi.", "Mention their latest post.", "Faites un petit paragraphe par idée."])
      expect(namesSomeone(rule, names, named), rule).toBe(false);
    for (const line of ["Thank Clara for the intro.", "Mention Massimo first."]) expect(namesSomeone(line, names, named), line).toBe(true);
    expect(seen(7, "Hi Clara, we fill empty slots for physios. Worth a chat?")).toBe("Hi [name], we fill empty slots for physios. Worth a chat?");
  });

  it("finds a name with accents in an intro that also holds Han", () => {
    expect(seen(11, "Hi Kenji, 山田さん: sørenøstergaard backed it. Worth a call?")).not.toContain("sørenøstergaard");
  });
});

describe("names joined to a word by a dot or an @, and investors whose name is a small word in another language", () => {
  // Made-up investors: Ada Kemp, Ben Ruiz, Tom Hartley, Uma Raghavan, Dan Okafor, Sophie van der Meer,
  // Elke Janssen, Minh Son, Mai Tanaka, Wei Tan, Rita Sales, Said Benali, Min Park, Marco Gentile, Ana
  // Cortés, Nada Haddad, Clara Ruiz, Massimo Ferri, Nao Kobayashi, Ola Nordmann, Lei Zhang and Toon Peeters.
  const people = ["Ada Kemp", "Ben Ruiz", "Tom Hartley", "Uma Raghavan", "Dan Okafor", "Sophie van der Meer", "Elke Janssen", "Minh Son", "Mai Tanaka", "Wei Tan", "Rita Sales", "Said Benali", "Min Park", "Marco Gentile", "Ana Cortés", "Nada Haddad", "Clara Ruiz", "Massimo Ferri", "Nao Kobayashi", "Ola Nordmann", "Lei Zhang", "Toon Peeters"];
  const names = introNamesFrom(people.map((name, i) => ({ id: `ct_${i}`, name, email: null, firm: "", routeIn: "" })));
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const sent = [
    "Hi Ada, great to meet you at the demo day.Priya suggested I write. Worth a call?",
    "Hi Ben, thanks for your time last week.Priya mentioned your fund. Dr.Okonkwo too (e.g.Okonkwo). Ask @Søren or thanks@Priya.",
    "Oi Uma, uma pergunta: podemos falar?",
    "Hola Clara, una pregunta clara: ¿hablamos?",
    "Ciao Massimo, al massimo due righe. Ti va una call?",
  ];
  const named = namedIn(names, sent.map(toSide));
  const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("reads a name joined to the word before it by a dot or an @, and takes out a handle in any script", () => {
    expect(seen(0, sent[0]!)).toBe("Hi [name], great to meet you at the demo day.[name] suggested I write. Worth a call?");
    expect(seen(1, sent[1]!)).toBe("Hi [name], thanks for your time last week.[name] mentioned your fund. Dr.[name] too (e.g.[name]). Ask [handle] or thanks@[name].");
    for (const line of ["Say Priya suggested the intro in the first line.", "Mention Okonkwo early."]) expect(namesSomeone(line, names, named), line).toBe(true);
  });

  it("takes an investor's short name out of every intro in any case, and refuses it written as a name", () => {
    expect(seen(0, "hey ada, uma and mai liked it. tom too.")).toBe("hey [name], [name] and [name] liked it. [name] too.");
    for (const line of ["Thank Uma for the intro.", "Thank Tom for the intro.", "Mention Mai first."]) expect(namesSomeone(line, names, named), line).toBe(true);
  });

  it("keeps plain rules in six languages that hold an investor's name as a word", () => {
    for (const rule of [
      "Use um tom direto e caloroso.",
      "Termine com uma pergunta curta.",
      "Uma ideia por frase.",
      "Não repita o nome do fundo.",
      "Comece com Olá e o primeiro nome.",
      "Niet meer dan drie zinnen.",
      "Gebruik niet meer dan één cijfer.",
      "Houd elke zin kort.",
      "Houd de toon luchtig.",
      "Commencez par son prénom.",
      "Gardez un ton direct.",
      "Non usare mai punti esclamativi.",
      "Dai del lei all'investitore.",
      "Usa un tono gentile e diretto.",
      "No seas tan formal.",
      "Sé cortés pero directo.",
      "Nada de emojis.",
      "Avoid sales language.",
      "Refer to what they said on the podcast.",
      "Ask for a 20 min call.",
    ])
      expect(namesSomeone(rule, names, named), rule).toBe(false);
  });

  it("keeps examples that hold such a name as a word in lower case, and refuses a name the pairs write", () => {
    // "Ti" at a sentence's start in the pairs may be a name (Ti is a given name), so an example with "ti" is not in this list.
    for (const example of ["Hola [name], una pregunta clara: ¿hablamos el martes?", "Ciao [name], al massimo due righe: una call?", "Oi [name], uma pergunta: podemos falar?"])
      expect(namesSomeone(example, names, named, { example: true }), example).toBe(false);
    for (const example of ["Hi [name], Priya suggested I write.", "Hi [name], Tom suggested I write."]) expect(namesSomeone(example, names, named, { example: true }), example).toBe(true);
  });
});

describe("names in handles and file names, firm words that are greetings, and small words after a greeting in a rule", () => {
  // Made-up investors: Ada Kemp (at Morgen Ventures), Ben Ruiz (through Soon Testlee), Dan Okafor, Mai
  // Tanaka, Minh Son, Uma Raghavan, Marco Gentile, Dai Nakamura and Ola Nordmann.
  const people = [
    { name: "Ada Kemp", firm: "Morgen Ventures", route: "" },
    { name: "Ben Ruiz", firm: "", route: "Intro via Soon Testlee" },
    { name: "Dan Okafor", firm: "", route: "" },
    { name: "Mai Tanaka", firm: "", route: "" },
    { name: "Minh Son", firm: "", route: "" },
    { name: "Uma Raghavan", firm: "", route: "" },
    { name: "Marco Gentile", firm: "", route: "" },
    { name: "Dai Nakamura", firm: "", route: "" },
    { name: "Ola Nordmann", firm: "", route: "" },
  ];
  const names = introNamesFrom(people.map((p, i) => ({ id: `ct_${i}`, name: p.name, email: null, firm: p.firm, routeIn: p.route })));
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const sent = [
    "Hi Ada, we help physio clinics fill empty slots. Priya suggested I write. Her Signal is priya.okonkwo, or priya@kestrel, and her notes are in priya-notes.pdf. Worth a call?",
    "Hi Ben, we fill empty slots for physio clinics. Priya thought you'd like it. Coffee next week?",
    "hi ada, loved morgen's note on clinics. worth a call next week?",
    "Hoi Dan, we vullen lege plekken bij fysio's. Niet meer dan een kwartier. Koffie?",
  ];
  const named = namedIn(names, sent.map(toSide));
  const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("doesn't take a name in a handle or a file name as proof the name is a plain word", () => {
    expect(seen(1, sent[1]!)).not.toContain("Priya");
    const first = seen(0, sent[0]!);
    expect(first).not.toMatch(/priya/i);
    expect(namesSomeone("Say Priya suggested the intro in the first line.", names, named)).toBe(true);
  });

  it("still refuses a firm's or introducer's word that is also a greeting, as the model sees it in lower case", () => {
    expect(seen(0, sent[2]!)).toContain("morgen's note");
    for (const line of ["Mention Morgen's note on clinics in the first line.", "Thank Soon for the intro in the first line."]) expect(namesSomeone(line, names, named), line).toBe(true);
    expect(namesSomeone("Comece com Olá e o primeiro nome.", names, named)).toBe(false);
  });

  it("keeps a rule with a small word after a greeting's comma, and refuses a name standing alone after a sign off", () => {
    for (const rule of ["Begin met Hoi, dan de voornaam.", "Inizia con Ciao, mai con Gentile.", "Commencez par Bonjour, son prénom, puis la demande.", "Comece com Oi, uma linha só."])
      expect(namesSomeone(rule, names, named), rule).toBe(false);
    expect(namesSomeone("Sign off with Best, dan.", names, named)).toBe(true);
    expect(namesSomeone("Best,\ndan", names, named, { example: true })).toBe(true);
  });

  it("keeps a small Italian word that is a name and a Dutch rule the pairs start a sentence with, and refuses a greeting in capitals that may be a surname", () => {
    for (const rule of ["Dai del lei all'investitore.", "Niet meer dan drie zinnen."]) expect(namesSomeone(rule, names, named), rule).toBe(false);
    // "Dia" is a name too, so two words in capitals with it may be a person ("Kara Long"), as before.
    expect(namesSomeone("Comece com Bom Dia e o nome.", names, named)).toBe(true);
  });
});

describe("quoted sign offs, names beside digits and symbols, French and Italian elision, and greetings in other languages", () => {
  // Made-up investors: Thomas Reed, Giulia Testoni (at Alven Capital), Marco Testini (at Atomico), Ada
  // Kort, Ben Snel and Lucia Bueno. Priya and Antoine are made-up people the intros mention.
  const people = [
    { name: "Thomas Reed", firm: "" },
    { name: "Giulia Testoni", firm: "Alven Capital" },
    { name: "Marco Testini", firm: "Atomico" },
    { name: "Ada Kort", firm: "" },
    { name: "Ben Snel", firm: "" },
    { name: "Lucia Bueno", firm: "" },
  ];
  const names = introNamesFrom(people.map((p, i) => ({ id: `ct_${i}`, name: p.name, email: null, firm: p.firm, routeIn: "" })));
  const toSide = (body: string, channel: "email" | "linkedin" = "linkedin") => ({ channel, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const sent = [
    "Hi Giulia, we help physio clinics fill empty slots. Priya suggested I write. Her Signal is priya92.ok, her files are priya2024.pdf, priya1@kestrel, priya88, #priya, priya+deals or signal:priya, or write priya at kestrel dot vc. Worth a call?",
    "Bonjour Giulia, j'ai vu l'annonce d'Alven sur la santé. Je viens de la part d'Antoine, comme me l'a dit de Antoine Testard. Un appel ?",
    "Ciao Marco, ho letto l'ultimo post dell'Atomico. Caro Marco, ti va una chiamata?",
    "Hi Ada,\n\nPatient no-shows cost physio clinics a day a week. We built a patient-first booking tool. Worth a call next week?\n\nBest,\nJez",
  ];
  const named = namedIn(names, sent.map((b) => toSide(b)));
  const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("refuses a short name in a quoted sign off in a rule", () => {
    for (const line of ['Say "thanks, tom" when he made the intro.', 'End with "Thanks, tom".']) expect(namesSomeone(line, names, named), line).toBe(true);
  });

  it("doesn't take a name beside digits or symbols, or in a spelled out address, as proof it is a plain word", () => {
    const shown = seen(1, sent[0]!);
    expect(shown).not.toMatch(/priya/i);
    expect(shown).toContain("[email]");
    expect(namesSomeone("Say Priya suggested the intro in the first line.", names, named)).toBe(true);
  });

  it("reads the word after an elided article as a word of its own", () => {
    const fr = seen(1, sent[1]!);
    expect(fr).toContain("l'annonce d'[name]");
    expect(fr).not.toContain("Antoine");
    expect(seen(2, sent[2]!)).toContain("dell'[name]");
    for (const line of ["Citez l'annonce d'Alven en ouverture.", "Dites que vous venez de la part d'Antoine.", "Cita il post dell'Atomico nella prima riga."]) expect(namesSomeone(line, names, named), line).toBe(true);
  });

  it("keeps a word written in lower case only in hyphenated words as a plain word", () => {
    expect(seen(3, sent[3]!)).toContain("Patient no-shows cost");
    expect(namesSomeone("Patient no-shows are the hook: lead with them.", names, named)).toBe(false);
  });

  it("keeps rules and examples with greetings in other languages, and surnames that are plain words", () => {
    for (const rule of ["Usa Hola en LinkedIn.", "Évitez Cher en ouverture.", "Gebruik Hoi op LinkedIn.", "Apri con Caro, poi il nome.", "Houd het kort.", "Kom snel ter zake.", "Es bueno cerrar con una pregunta."])
      expect(namesSomeone(rule, names, named), rule).toBe(false);
    // "Caro" is a surname too ("Ana Caro"), so a capitalised word before it may be a first name, as before.
    expect(namesSomeone("Usa Caro con chi conosci già.", names, named)).toBe(true);
    for (const example of ["Caro [name], ti va una chiamata?", "Olá [name], ajudamos clínicas a preencher horários vazios. Uma chamada?"]) expect(namesSomeone(example, names, named, { example: true }), example).toBe(false);
  });
});

describe("addresses, handles and links around a known name, names before an English ending, plain word surnames, and dashes", () => {
  // Made-up investors: Priya Okafor (priya@kestrel.example.test), Eleanor Testwell, Ben Testcroft (at
  // Iris Angels). Halcyon, Dell, Chen Long and Kestrel Seed are made up too.
  const records = [
    { id: "ct_0", name: "Priya Okafor", email: "priya@kestrel.example.test", firm: "", routeIn: "" },
    { id: "ct_1", name: "Eleanor Testwell", email: null, firm: "", routeIn: "" },
    { id: "ct_2", name: "Ben Testcroft", email: null, firm: "Iris Angels", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const sent = [
    "Hi Priya, we help physio clinics fill empty slots. My cofounder will write to Priya at Kestrel dot vc, or priya at kestrel dot vc. I follow @Priya_Halcyon, and her page is priyaokafor.com/Halcyon-notes. Worth a call?",
    "Hi Eleanor, Nell's note on clinics was great, and I loved Dell's thesis. Worth a call?",
    "Hi Ben, my friend chen long suggested I write. The kestrel seed team liked it. We help clinics—physio and dental—fill empty slots. Physio clinics lose a day a week.",
  ];
  const named = namedIn(names, sent.map(toSide));
  const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("takes a spelled out address, a handle and a link out whole, even when they hold a known name", () => {
    const shown = seen(0, sent[0]!);
    // A link's path runs to the next space, its full stop included.
    expect(shown).toContain("write to [email], or [email]. I follow [handle], and her page is [link] Worth a call?");
    expect(shown).not.toMatch(/kestrel|halcyon/i);
    expect(namesSomeone("Mention Kestrel's thesis in the first line.", names, named)).toBe(true);
  });

  it("keeps a name before an English ending whole", () => {
    expect(seen(1, sent[1]!)).toBe("Hi [name], [name]'s note on clinics was great, and I loved [name]'s thesis. Worth a call?");
    for (const line of ["Mention Nell's note on clinics.", "Cite Dell's thesis in the opener."]) expect(namesSomeone(line, names, named), line).toBe(true);
  });

  it("refuses two capitalised words at a sentence's start when the second is a plain word", () => {
    for (const line of ["Chen Long is the one to thank: say so first.", "Kestrel Seed liked it: say so."]) expect(namesSomeone(line, names, named), line).toBe(true);
    expect(namesSomeone("Usa Hola en LinkedIn.", names, named)).toBe(false);
  });

  it("reads a word beside an em dash as a word, and a firm's initials after an elided article as its initials", () => {
    expect(seen(2, sent[2]!)).toContain("Physio clinics lose");
    expect(namesSomeone("Physio clinics are the audience: say so early.", names, named)).toBe(false);
    // "IA" is Iris Angels here: better a rule refused than a firm shown ("IA Ventures").
    expect(seen(2, "Hi Ben, IA's thesis on clinics is why I'm writing.")).toBe("Hi [name], [name]'s thesis on clinics is why I'm writing.");
    expect(namesSomeone("Mentionnez l'IA dans l'objet.", names, named)).toBe(true);
  });
});

describe("firms named by initials, links and handles in any script and length, addresses in other shapes, and Title Case sign offs", () => {
  // Made-up investors: Ada Testwell (at IA Ventures) and Renée Okafor. Priya is a made-up person the intros mention.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "IA Ventures", routeIn: "" },
    { id: "ct_1", name: "Renée Okafor", email: null, firm: "", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const sent = [
    "Hi Ada, IA's thesis on clinic software is why I'm writing. Priya suggested I write. You can reach her on priya [at] kestrel [dot] vc too.",
    "Hi Renée, I read renée.okafor.vc last night, and I follow @meadow_seed_fund_partner_priyaokonkwo for notes. Worth a call?",
  ];
  const named = namedIn(names, sent.map(toSide));
  const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("takes out a firm whose name is initials that are also an everyday word in another language", () => {
    expect(seen(0, sent[0]!)).toContain("[name]'s thesis");
    expect(namesSomeone("Cite IA's thesis in the opener.", names, named)).toBe(true);
  });

  it("takes out a link and a handle whole, whatever script and length", () => {
    expect(seen(1, sent[1]!)).toBe("Hi [name], I read [link] last night, and I follow [handle] for notes. Worth a call?");
  });

  it("doesn't read an address written with [at] and [dot] as proof a name is a plain word", () => {
    const shown = seen(0, sent[0]!);
    expect(shown).toContain("[name] suggested I write. You can reach her on [email] too.");
    expect(namesSomeone("Say early that Priya suggested the intro.", names, named)).toBe(true);
  });

  it("keeps Title Case sign offs after a first word, but not a name with a sign off word for a surname", () => {
    for (const rule of ["Reserve Kind Regards for formal notes.", "Evita Muchas Gracias al final.", "Termina Con Un Saludo."]) expect(namesSomeone(rule, names, named), rule).toBe(false);
    expect(namesSomeone("Distinti Saluti,\n[name]", names, named, { example: true })).toBe(false);
    // Best is a surname too ("Mark Best"); seasonal words are names too ("Marco Natale"), so a Title Case greeting with one is refused.
    for (const line of ["Mark Best is a warm route: name him.", "Feliz Navidad, [name]. ¿Hablamos en enero?"]) expect(namesSomeone(line, names, named, { example: true }), line).toBe(true);
  });
});

describe("names that are seasonal words, and a sign off's name beside an address or a link", () => {
  // Made-up investors: Ada Testwell (at Holiday Ventures, through Marco Natale) and Ben Testcroft.
  // Ana Feliz is a made-up person the intros mention; Will signs off.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Holiday Ventures", routeIn: "Intro via Marco Natale" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const sent = [
    "Hi Ada, I met Ana Feliz at the clinic summit, and marco natale says hi. I loved the holiday team's note. Worth a call?",
    "Hi Ben, we help physio clinics fill empty slots and we will show you the numbers. Worth a call?\nWill | will@clinicly.example.test",
    "Hi Ben, we help physio clinics fill empty slots and we will show you the numbers. Worth a call?\nWill — clinicly.es",
  ];
  const named = namedIn(names, sent.map(toSide));
  const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("takes out a name, introducer or firm that is a seasonal word", () => {
    expect(seen(0, sent[0]!)).toBe("Hi [name], I met [name] [name] at the clinic summit, and [name] [name] says hi. I loved the [name] team's note. Worth a call?");
    for (const line of ["Mention that Feliz suggested the intro.", "Natale intros land well: name him first."]) expect(namesSomeone(line, names, named), line).toBe(true);
  });

  it("reads a sign off's name beside an address or a link as a name", () => {
    expect(seen(1, sent[1]!)).toMatch(/\n\[name\] \| \[email\]$/);
    expect(seen(1, sent[2]!)).toMatch(/\n\[name\] — /);
  });
});

describe("sign offs after a symbol, metric labels before a figure, and a third person named Ti", () => {
  // Made-up investors: Ada Testwell (at Meadow Seed Fund) and Ben Testcroft. Will and Jez sign off;
  // Ti Nguyen is a made-up advisor the intros mention.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const sent = [
    "Hi Ada, we help physio clinics fill empty slots and we will show you the numbers. Worth a call?\n-Will",
    "Hi Ben, we fill empty slots for physio clinics. Worth a call next week?\n~Will",
    "Hi Ada, we grew three times this year. Worth a call?\n-Jez",
    "Hi Ada,\n\nOur revenue tripled this year and churn is low:\n\n- Revenue: £40k/mo\n- Churn: 2%/mo\n\nWorth a call next week?\n\nBest,\nJez",
    "Hi Ben, I met Ti Nguyen at the clinic summit, and my advisor Ti thought you would like the numbers. Worth a call?",
    "Hi Ben, we help physio clinics fill empty slots. Worth a call?\nWill — clinicly.es",
  ];
  const named = namedIn(names, sent.map(toSide));
  const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("takes out a sign off's name after a dash or a tilde, and refuses a rule naming it", () => {
    // Each intro on its own, so nothing else teaches Will or Jez as a name.
    const cases: [number, string, RegExp, string][] = [
      [0, sent[0]!, /\n-\[name\]$/, "Sign off with Will."],
      [1, sent[1]!, /\n~\[name\]$/, "Sign off with Will."],
      [0, sent[2]!, /\n-\[name\]$/, "Sign off as Jez, no title."],
    ];
    for (const [i, body, hidden, rule] of cases) {
      const alone = namedIn(names, [toSide(body)]);
      expect(scrubIntroText(body, names.people.get(`ct_${i}`)!, names, alone, names.own.get(`ct_${i}`)), body).toMatch(hidden);
      expect(namesSomeone(rule, names, alone), rule).toBe(true);
      expect(namesSomeone("Keep it short.", names, alone)).toBe(false);
    }
  });

  it("keeps a metric label before a figure and a unit, and the rules about it", () => {
    expect(seen(0, sent[3]!)).toContain("- Revenue: [figure]/mo\n- Churn: [figure]/mo");
    for (const line of ["Revenue first, then the ask.", "Churn figures go last.", "Lead with revenue."]) expect(namesSomeone(line, names, named), line).toBe(false);
  });

  it("takes out a third person named Ti and refuses a rule naming them", () => {
    expect(seen(1, sent[4]!)).toBe("Hi [name], I met [name] [name] at the clinic summit, and my advisor [name] thought you would like the numbers. Worth a call?");
    expect(namesSomeone("Say early that Ti suggested the intro.", names, named)).toBe(true);
  });

  it("still reads a sign off's name beside a link as a name", () => {
    expect(seen(1, sent[5]!)).toMatch(/\n\[name\] — /);
  });
});

describe("names in bracketed addresses, names joined by a dot beside an accent, file names, and figures with a decimal point", () => {
  // Made-up investors: Ada Testwell and Ben Testcroft. Priya is a made-up advisor; Zoë Testmore signs off.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const alone = (i: number, bodies: string[]) => {
    const named = namedIn(names, bodies.map(toSide));
    return { named, seen: (text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`)) };
  };

  it("reads a name in a bracketed address, so its lower case copy is taken out and a rule naming it refused", () => {
    for (const address of ["Priya (at) kestrel (dot) vc", "Priya[at]kestrel[dot]vc"]) {
      const body = `Hi Ben, my advisor is reachable at ${address} and priya can share the deck. Worth a call?`;
      const { named, seen } = alone(1, [body]);
      expect(seen(body), address).toBe("Hi [name], my advisor is reachable at [email] and [name] can share the deck. Worth a call?");
      expect(namesSomeone("Mention Priya as the advisor.", names, named), address).toBe(true);
    }
  });

  it("reads a sign off joined by a dot beside an accent as a name line", () => {
    const bodies = ["Hi Ada, we fill empty slots for physio clinics. Worth a call?\nBest,\nZoë.Testmore", "Hi Ben, we fill empty slots for physio clinics. Coffee next week?\nthanks, zoë"];
    const { named, seen } = alone(0, bodies);
    expect(seen(bodies[0]!)).toMatch(/\n\[name\]\.\[name\]$/);
    expect(seen(bodies[1]!)).toMatch(/\nthanks, \[name\]$/);
    expect(namesSomeone("Sign off as Zoë.", names, named)).toBe(true);
  });

  it("never reads a file name's words as names, so rules with those words are kept", () => {
    const bodies = [
      "Hi Ada, I've attached Traction_Report.pdf for context. Worth a call?",
      "Hi Ben, Pricing.pdf is attached, and the Metrics_Dashboard.xlsx and Retention_Cohorts.csv are in the deck. Coffee next week?",
    ];
    const { named, seen } = alone(0, bodies);
    expect(seen(bodies[0]!)).toBe("Hi [name], I've attached Traction_Report.pdf for context. Worth a call?");
    for (const line of ["Traction before team.", "Pricing stays out of the first note.", "Metrics: one number only.", "Retention beats growth as proof."]) {
      expect(namesSomeone(line, names, named), line).toBe(false);
    }
  });

  it("keeps a metric label before a figure with a decimal point, and a label before a link", () => {
    const bodies = [
      "Hi Ada, we fill empty slots, which cuts churn and keeps retention high.\nChurn: 2.1%/mo\nRetention: 94.5%/yr\nWe grew three times this year. Worth a call?",
      "Hi Ben, our website has the numbers. Coffee next week?\nWebsite: clínicly.es",
    ];
    // Each label is also written in lower case, as a real intro does: a capitalised word that starts
    // a line and is never written in lower case reads as a name, as on dev.
    const { named, seen } = alone(0, bodies);
    expect(seen(bodies[0]!)).toContain("retention high.\nChurn: [figure]/mo\nRetention: [figure]/yr");
    for (const line of ["Churn figures go last.", "Retention before growth.", "Website link goes last."]) expect(namesSomeone(line, names, named), line).toBe(false);
  });
});

describe("sign offs with a smiley or a label, names beside a file name, links in capitals, and addresses in other shapes", () => {
  // Made-up investors: Ada Testwell and Ben Testcroft. Priya, Will and Zoë are made-up people the intros mention.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const ask = "Hi Ben, we fill empty slots for physio clinics. Ask priya for the deck. Coffee next week?";
  const check = (body: string, rule: string, lower = ask) => {
    const named = namedIn(names, [toSide(body), toSide(lower)]);
    const seen = (i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));
    return { refused: namesSomeone(rule, names, named), seen: seen(0, body), lower: seen(1, lower) };
  };

  it("reads a sign off's name beside a smiley, or after a label, as a name", () => {
    for (const end of ["Priya :)", "Priya :D", "From: Priya", "Intro: Priya"]) {
      const body = `Hi Ada, we fill empty slots for physio clinics. Worth a call next week?\n${end}`;
      const { refused, seen, lower } = check(body, "Sign off as Priya.");
      expect(seen, end).not.toContain("Priya");
      expect(lower, end).toContain("Ask [name] for the deck.");
      expect(refused, end).toBe(true);
    }
    const will = "Hi Ada, we will fill your empty slots. Worth a call next week?\nWill :)";
    const one = namedIn(names, [toSide(will)]);
    expect(scrubIntroText(will, names.people.get("ct_0")!, names, one, names.own.get("ct_0"))).toMatch(/\n\[name\] :\)$/);
    expect(namesSomeone("Sign off as Will.", names, one)).toBe(true);
  });

  it("reads a name beside a file name, or before a word after a dot, as a name", () => {
    const cases: [string, string][] = [
      ["Hi Ada, I attached Zoë_Okafor_CV.pdf for context.", "zoë"],
      ["Hi Ada, see Priya’s_notes.pdf for context.", "priya"],
      ["Hi Ada, the deck from Priya/Traction.pdf is attached.", "priya"],
      ["Hi Ada, I spoke to Zoë.Numbers are strong.", "zoë"],
    ];
    for (const [body, who] of cases) {
      const lower = `Hi Ben, we fill empty slots for physio clinics. Ask ${who} for the deck. Coffee next week?`;
      const name = who === "zoë" ? "Zoë" : "Priya";
      const { refused, seen } = check(body, `Mention ${name} first.`, lower);
      expect(seen, body).not.toContain(name);
      expect(refused, body).toBe(true);
    }
  });

  it("reads a sign off's name beside a link in capitals as a name", () => {
    for (const end of ["Priya — CLINICLY.ES", "Priya | clinicly.ES"]) {
      const body = `Hi Ada, we fill empty slots for physio clinics. Worth a call next week?\n${end}`;
      const { refused, lower } = check(body, "Mention Priya first.");
      expect(lower, end).toContain("Ask [name] for the deck.");
      expect(refused, end).toBe(true);
    }
  });

  it("reads a name in an address typed with an encoded or full width @ as a name, and never one typed with an @", () => {
    for (const address of ["Priya%40kestrel.vc", "Priya＠kestrel.vc"]) {
      const body = `Hi Ada, my advisor is reachable at ${address} for the deck. Worth a call?`;
      const { refused, lower } = check(body, "Mention Priya first.");
      expect(lower, address).toContain("Ask [name] for the deck.");
      expect(refused, address).toBe(true);
    }
    const typed = [
      "Hi Ada, we fill empty slots for physio clinics. Worth a call?\nJez | Contact@Clinicly.es",
      "Hi Ben, write to Traction@clinicly.es for the data room, and our traction is in the deck. Coffee next week?",
    ];
    const named = namedIn(names, typed.map(toSide));
    for (const line of ["Contact details go last.", "Traction before team."]) expect(namesSomeone(line, names, named), line).toBe(false);
    expect(namesSomeone("Sign off as Jez.", names, named)).toBe(true);
  });
});

describe("addresses with a spaced @, plain words beside an emoji or a slash, and a bracketed address's mailbox word", () => {
  // Made-up investors: Ada Testwell and Ben Testcroft. Priya and Tobias are made-up people the intros mention.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const scrub = (named: ReturnType<typeof namedIn>, i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("reads a name beside an address with a spaced @, or one on the next line, as a name", () => {
    const other = "Hi Ben, Priya runs ops at our clinic and will send the deck. Ask priya if you want the numbers. Worth a call?";
    for (const at of ["My cofounder Priya @ clinicly.io can share the deck.", "My cofounder Priya @clinicly.io can share the deck.", "My cofounder Priya@ clinicly.io can share the deck.", "Thanks,\nPriya\n@clinicly.bsky.social"]) {
      const body = `Hi Ada, we fill empty slots for physio clinics. Worth a call? ${at}`;
      const named = namedIn(names, [toSide(body), toSide(other)]);
      expect(scrub(named, 1, other), at).toBe("Hi [name], [name] runs ops at our clinic and will send the deck. Ask [name] if you want the numbers. Worth a call?");
      expect(namesSomeone("Mention that Priya will send the deck.", names, named), at).toBe(true);
    }
  });

  it("never reads a lower case name glued to its own address as a plain word", () => {
    const bodies = ["Hi Ada, Tobias suggested I write. Worth a call?", "Hi Ben, reach him as tobias–tobias@kestrel.vc if easier. Coffee next week?"];
    const named = namedIn(names, bodies.map(toSide));
    expect(scrub(named, 0, bodies[0]!)).toBe("Hi [name], [name] suggested I write. Worth a call?");
    expect(namesSomeone("Say early that Tobias suggested the intro.", names, named)).toBe(true);
  });

  it("counts a plain word beside an emoji, a slash or an asterisk as written in lower case", () => {
    const bodies = [
      "Hi Ada, we fill empty slots for *physio* clinics, physio/dental both. Would love to chat🙂",
      "Hi Ben, we fill empty slots for clinics. Physio first, then dental. Chat next week?",
    ];
    const named = namedIn(names, bodies.map(toSide));
    expect(scrub(named, 0, bodies[0]!)).toContain("physio/dental both. Would love to chat🙂");
    for (const rule of ["Chat is better than call: use it.", "Physio before dental."]) expect(namesSomeone(rule, names, named), rule).toBe(false);
    expect(namesSomeone("Hi [name], we fill empty slots for physio clinics. Would love to chat next week?", names, named, { example: true })).toBe(false);
  });

  it("keeps a rule with the mailbox word of a bracketed address", () => {
    const bodies = [
      "Hi Ada, we fill empty slots for physio clinics. Worth a call?\nJez\nContact (at) clinicly (dot) es",
      "Hi Ben, feel free to contact me with questions. Coffee next week?",
    ];
    const named = namedIn(names, bodies.map(toSide));
    expect(namesSomeone("Contact details go last.", names, named)).toBe(false);
    expect(namesSomeone("Sign off as Jez.", names, named)).toBe(true);
  });
});

describe("text glued to a handle or an address, dotted words in lower case notes, and figures across a hyphen", () => {
  // Made-up investors: Ada Testwell and Ben Testcroft. Priya and Will are made-up people the intros mention.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const scrub = (named: ReturnType<typeof namedIn>, i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));
  const suggested = "Hi Ada,\nPriya suggested I reach out. Worth a call?";

  it("never reads a word glued to a handle as a plain word", () => {
    for (const handle of ["@clinicly/priya", "@clinicly+priya", "@clinicly,priya"]) {
      const named = namedIn(names, [toSide(suggested), toSide(`Hi Ben, for ops questions ping ${handle} on the team. Worth a call?`)]);
      expect(scrub(named, 0, suggested), handle).toBe("Hi [name],\n[name] suggested I reach out. Worth a call?");
      expect(namesSomeone("Say that Priya suggested the intro.", names, named), handle).toBe(true);
    }
  });

  it("reads a sign off's name as a name when a word is glued to the address beside it", () => {
    const bodies = ["Hi Ada, we will send numbers next week. Worth a call?\nWill email:will@clinicly.es", "Hi Ben, we fill empty slots for physio clinics. Worth a call?\nWill email:will@clinicly.es"];
    const named = namedIn(names, bodies.map(toSide));
    expect(scrub(named, 1, bodies[1]!)).toMatch(/\n\[name\] email:\[email\]$/);
    expect(namesSomeone("Sign off as Will.", names, named)).toBe(true);
  });

  it("never reads a lower case note as written in capitals for a capital after a dot", () => {
    const bodies = ["hey ada — priya here, from Clinicly.Health, open to a call next week?", "Hi Ben, Priya suggested I reach out. Worth a call?"];
    const named = namedIn(names, bodies.map(toSide));
    expect(scrub(named, 1, bodies[1]!)).toBe("Hi [name], [name] suggested I reach out. Worth a call?");
    expect(namesSomeone("Mention Priya first.", names, named)).toBe(true);
  });

  it("keeps a plain rule when a note names a site with a country ending, or a figure across a hyphen", () => {
    const spanish = ["Hola Ada, somos clinicly.es y llenamos huecos en clínicas pequeñas. Te va bien una llamada?", "Hola Ben, Clínicas pequeñas pierden un día por semana."];
    expect(namesSomeone("Clínicas pequeñas: di el problema primero.", names, namedIn(names, spanish.map(toSide)))).toBe(false);
    const figures = ["Hi Ada, we run 12-clinic pilots and offer a 20-minute call. Worth it?", "Hi Ben, Clinic owners love it. Minute one shows the problem."];
    const named = namedIn(names, figures.map(toSide));
    for (const rule of ["Clinic owners are the buyer: say so.", "Minute one: the problem."]) expect(namesSomeone(rule, names, named), rule).toBe(false);
  });
});

describe("surnames after an apostrophe, names after an address that ends a sentence, French elision in plain words, and dotted brands", () => {
  // Made-up investors: Ada Testwell, Ben Testcroft and Ravi D'sa. Priya, Femi, Avril and Ravi D'souza
  // are made-up people the intros mention.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "", routeIn: "" },
    { id: "ct_2", name: "Ravi D'sa", email: null, firm: "", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const scrub = (named: ReturnType<typeof namedIn>, i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("reads a capitalised surname after an apostrophe as a name", () => {
    const bodies = ["Hi Ben, our ops lead Ravi D'souza will join the call. Worth a call?\nBest,\nPriya D'souza", "Hi Ada, Mr D'sa says you back clinics. Worth a call?"];
    const named = namedIn(names, bodies.map(toSide));
    expect(scrub(named, 1, bodies[0]!)).toBe("Hi [name], our ops lead [name] [name] will join the call. Worth a call?\nBest,\n[name] [name]");
    expect(scrub(named, 0, bodies[1]!)).toBe("Hi [name], Mr [name] says you back clinics. Worth a call?");
    for (const rule of ["Say that D'souza will join the call.", "Sign off with D'souza.", "Say that D'sa sent you."]) expect(namesSomeone(rule, names, named), rule).toBe(true);
  });

  it("reads a name after an address or a handle that ends a sentence as mid sentence", () => {
    const cases: [string, string, string][] = [
      ["Hi Ada, questions to jez@clinicly.example.test. Priya will join the call. Worth a call?", "priya", "Priya"],
      ["Hi Ada, follow us at @clinicly! Femi runs our pilots. Worth a call?", "femi", "Femi"],
    ];
    for (const [body, lower, name] of cases) {
      const other = `Hi Ben, we fill empty slots and ${lower} on our team runs ops. Worth a call?`;
      const named = namedIn(names, [toSide(body), toSide(other)]);
      expect(scrub(named, 1, other), body).toBe("Hi [name], we fill empty slots and [name] on our team runs ops. Worth a call?");
      expect(namesSomeone(`Say that ${name} will join the call.`, names, named), body).toBe(true);
    }
  });

  it("never reads the word after a French elision as a plain word, nor skips an elided sentence start when judging a note's case", () => {
    const avril = ["Bonjour Ada, nous lançons fin d'avril. Avril se joindra à l'appel. Un appel la semaine prochaine ?", "Bonjour Ben, nous remplissons les créneaux vides des kinés. Un appel ?"];
    const one = namedIn(names, avril.map(toSide));
    expect(scrub(one, 0, avril[0]!)).toContain("[name] se joindra");
    expect(namesSomeone("Dites qu'Avril se joindra à l'appel.", names, one)).toBe(true);
    const priya = [
      "Bonjour Ada, nous remplissons les créneaux vides des kinés. Priya se joindra à l'appel. Seriez-vous disponible jeudi ?",
      "Bonjour Ben,\nNous remplissons les créneaux vides des kinés. c'est simple, et priya peut vous montrer la démo. l'idée vient de nos clients. Un appel jeudi ?",
    ];
    const two = namedIn(names, priya.map(toSide));
    expect(scrub(two, 0, priya[0]!)).toContain("[name] se joindra");
    expect(namesSomeone("Dites que Priya se joindra à l'appel.", names, two)).toBe(true);
  });

  it("keeps a plain rule with a word a brand writes with a dot", () => {
    const bodies = ["Hi Ada, we built Physio.Club to fill empty slots for physio clinics. Worth a call?", "Hi Ben, physio clinics lose a day a week to no shows. Worth a call?"];
    expect(namesSomeone("Physio clinics are the audience: say so early.", names, namedIn(names, bodies.map(toSide)))).toBe(false);
  });
});

describe("names after a long link, first names before an elided surname, firms that elide, Han names beside an address, and handles in Chinese text", () => {
  // Made-up investors: Ada Testwell (at L'Atelier Ventures), Ben Testcroft (at D'Amato Capital) and
  // 伟 李. Will D'Souza and Priya Okafor are made-up people the intros mention.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "L'Atelier Ventures", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "D'Amato Capital", routeIn: "" },
    { id: "ct_2", name: "伟 李", email: "liwei@example.test", firm: "", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const scrub = (named: ReturnType<typeof namedIn>, i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));
  const plain = "Hi Ben, it will save your team time. Worth a call?";

  it("reads a name after a long link as mid sentence", () => {
    const link = `https://clinicly.example.test/decks/${"seed-round-".repeat(16)}final`;
    const body = `Hi Ada, the deck is at ${link} Will and I wrote it together. Worth a call?`;
    const named = namedIn(names, [toSide(body), toSide(plain)]);
    expect(scrub(named, 0, body)).toBe("Hi [name], the deck is at [link] [name] and I wrote it together. Worth a call?");
    expect(namesSomeone("Say that Will wrote the deck.", names, named)).toBe(true);
  });

  it("reads a first name before an elided surname as a name", () => {
    const body = "Hi Ada,\nWill D'Souza runs our pilots. Worth a call?";
    const named = namedIn(names, [toSide(body), toSide(plain)]);
    expect(scrub(named, 0, body)).not.toContain("Will");
    expect(namesSomeone("Say that Will runs the pilots.", names, named)).toBe(true);
  });

  it("takes out a firm's elided word however the intro elides it", () => {
    const bodies = ["Bonjour Ada,\nL'atelier a mené notre tour de table. Un appel ?", "Buongiorno Ben, D'amato ha investito in cliniche, e l'atelier anche. Una chiamata?"];
    const named = namedIn(names, bodies.map(toSide));
    expect(scrub(named, 0, bodies[0]!)).not.toMatch(/atelier/i);
    expect(scrub(named, 1, bodies[1]!)).not.toMatch(/atelier|amato/i);
    for (const rule of ["Mention that L'atelier led the round.", "Say that D'amato invested."]) expect(namesSomeone(rule, names, named), rule).toBe(true);
  });

  it("takes out a Han name written in one piece, beside an address or not", () => {
    for (const body of ["Hi Ada, 李伟 suggested I write. Reach me at jez@clinicly.example.test.", "Hi Ada, 李伟 suggested I write. Worth a call?"]) {
      expect(scrub(namedIn(names, [toSide(body)]), 0, body), body).not.toContain("李伟");
    }
  });

  it("takes out a handle or a link written straight after Chinese text", () => {
    const bodies = ["我们的运营负责人是@priya_okafor，她会参加通话。", "她的主页https://priyaokafor.cn 有介绍"];
    const named = namedIn(names, bodies.map(toSide));
    expect(scrub(named, 0, bodies[0]!)).toBe("我们的运营负责人是[handle]，她会参加通话。");
    expect(scrub(named, 0, bodies[1]!)).toBe("她的主页[link] 有介绍");
  });
});

describe("a surname after an apostrophe written one way in one intro and another way in the next", () => {
  // Made-up investors: Ana D'sa and Ben Testcroft. Rohan D'souza is a made-up person the intros mention.
  const records = [
    { id: "ct_0", name: "Ana D'sa", email: null, firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "Brook Capital", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const scrub = (named: ReturnType<typeof namedIn>, i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("takes out a third person's surname written in lower case after one written as a name", () => {
    const bodies = ["Hi Ben,\nOur advisor Rohan D'souza suggested I write. Worth a call?", "hey ben, quick one. rohan d'souza said you back clinic tools. worth a call?"];
    const named = namedIn(names, bodies.map(toSide));
    expect(scrub(named, 1, bodies[1]!)).not.toMatch(/souza/i);
    expect(namesSomeone("Say that D'Souza suggested the intro.", names, named)).toBe(true);
    expect(namesSomeone("Hi [name], d'souza suggested I write.", names, named, { example: true })).toBe(true);
  });

  it("takes out an investor's own surname however the intro writes it", () => {
    const bodies = ["hi ms d'sa, thanks for the reply. we fill empty slots for physio clinics. worth a call?", "Hi Ben, we fill empty slots. ana d'sa at Meadow said you back clinic tools. Worth a call?"];
    const named = namedIn(names, bodies.map(toSide));
    expect(scrub(named, 0, bodies[0]!)).not.toMatch(/d'sa/i);
    expect(scrub(named, 1, bodies[1]!)).not.toMatch(/d'sa/i);
    expect(namesSomeone("Thank D'Sa for the intro.", names, named)).toBe(true);
    expect(namesSomeone("Hi [name], d'sa suggested I write.", names, named, { example: true })).toBe(true);
  });
});

describe("two word names with a greeting in them, and investor surnames cut at an apostrophe", () => {
  // Made-up investors: Ada Testwell, Ben Testcroft, Lisa D'Amico and Marc L'Heureux. Kara Long and
  // Marco Gentile are made-up people the intros mention in lower case only.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "Brook Capital", routeIn: "" },
    { id: "ct_2", name: "Lisa D'Amico", email: null, firm: "Fondo Halcyon", routeIn: "" },
    { id: "ct_3", name: "Marc L'Heureux", email: null, firm: "Kestrel Partners", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const scrub = (named: ReturnType<typeof namedIn>, i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("refuses a two word name that starts or ends with a greeting", () => {
    const bodies = ["hi ada, kara long and marco gentile said you back clinic tools. worth a call?\njez", "Hi Ben,\nWe fill empty slots for physio clinics. Worth a call?\nThanks,\nJez"];
    const named = namedIn(names, bodies.map(toSide));
    for (const rule of ["Say that Kara Long suggested the intro.", "Marco Gentile suggested the intro: say so."]) expect(namesSomeone(rule, names, named), rule).toBe(true);
    expect(namesSomeone("Hi [name], Marco Gentile said you back clinic tools. Worth a call?", names, named, { example: true })).toBe(true);
  });

  it("keeps a plain word that is an investor's surname after an apostrophe, and still takes the surname out", () => {
    const bodies = ["Ciao Lisa, aiutiamo le cliniche a riempire gli slot vuoti. Una chiamata?", "Bonjour Marc, nous remplissons les créneaux vides des kinés. Un appel ?", "Hi Ben, D'Amico said you back clinic tools. Worth a call?"];
    const named = namedIn(names, bodies.map(toSide));
    for (const rule of ["Usa un tono da amico.", "Terminez en disant que vous seriez heureux d'en parler."]) expect(namesSomeone(rule, names, named), rule).toBe(false);
    for (const rule of ["Thank D'Amico for the intro.", "Say that Amico suggested the call.", "Remerciez L'Heureux."]) expect(namesSomeone(rule, names, named), rule).toBe(true);
    expect(scrub(named, 1, bodies[2]!)).not.toMatch(/amico/i);
  });
});

describe("a surname cut at an apostrophe in an email's subject", () => {
  // Made-up investors: Ada Testwell and Ben Testcroft. Jean L'Heureux and Marco D'Amico are made-up
  // people the intros' subjects name.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "Brook Capital", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const email = (subject: string, body: string) => ({ channel: "email" as const, subject, body, offered: { subject: "Intro", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const scrub = (named: ReturnType<typeof namedIn>, text: string) => scrubIntroText(text, names.people.get("ct_0")!, names, named, names.own.get("ct_0"));

  it("takes the surname out of the subject though its stem is a plain word in the body, and refuses a rule naming it", () => {
    const sides = [
      email("Introduction par L'Heureux", "Bonjour Ada,\nNous remplissons les créneaux vides des kinés. Je serais heureux d'en parler. Êtes-vous disponible jeudi ?\nMerci,\nJez"),
      email("Presentazione da D'Amico", "Ciao Ben,\nTi scrivo da amico. Riempiamo gli slot vuoti delle cliniche. Una chiamata la prossima settimana?\nGrazie,\nJez"),
    ];
    const named = namedIn(names, sides);
    expect(scrub(named, "Introduction par L'Heureux")).not.toMatch(/heureux/i);
    expect(scrub(named, "Presentazione da D'Amico")).not.toMatch(/amico/i);
    for (const rule of ["Mention L'Heureux in the subject.", "Put D'Amico in the subject line."]) expect(namesSomeone(rule, names, named), rule).toBe(true);
    expect(namesSomeone("Introduction par L'Heureux\nBonjour [name],", names, named, { example: true })).toBe(true);
    // The stem is still a plain word.
    expect(namesSomeone("Dites que vous seriez heureux d'en parler.", names, named)).toBe(false);
  });
});

describe("a surname cut at an apostrophe whose stem is a plain word", () => {
  // Made-up investors: Ada Testwell and Ben Testcroft. Pieter D'Hoop and Marc D'Est are made-up
  // people the intros mention; Kai Testman's Route in names Joris D'Heer.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "Brook Capital", routeIn: "" },
    { id: "ct_2", name: "Kai Testman", email: null, firm: "Fondo Halcyon", routeIn: "Joris D'Heer introduced us" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const scrub = (named: ReturnType<typeof namedIn>, i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("reads it as a name, takes it out and refuses a rule naming it", () => {
    const bodies = ["Hi Ada,\nI met Pieter D'Hoop at the demo day and he suggested I write. Worth a call?\nJez", "Bonjour Ben,\nJ'ai rencontré Marc D'Est à la demo day. Un appel ?\nJez"];
    const named = namedIn(names, bodies.map(toSide));
    expect(scrub(named, 0, bodies[0]!)).not.toMatch(/hoop/i);
    expect(scrub(named, 1, bodies[1]!)).not.toMatch(/d'est/i);
    for (const rule of ["Mention D'Hoop first.", "Say that D'Hoop suggested the intro.", "Mention D'Est first.", "Will D'Hoop suggested the intro: say so."]) expect(namesSomeone(rule, names, named), rule).toBe(true);
    expect(namesSomeone("Hi [name],\nD'Hoop suggested I write.", names, named, { example: true })).toBe(true);
  });

  it("refuses a rule starting with an introducer's such surname", () => {
    const named = namedIn(names, [toSide("Hi Kai, we fill empty slots for physio clinics. Worth a call?")]);
    expect(namesSomeone("D'Heer suggested the intro: say so.", names, named)).toBe(true);
  });
});

describe("a name cut at an apostrophe whose stem is an everyday name, and French words written J'Ai", () => {
  // Made-up investors: Ada Testwell and Ben Testcroft. Malik D'Ray is a made-up person the intros mention.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "Brook Capital", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const scrub = (named: ReturnType<typeof namedIn>, i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("takes the name out in lower case too and refuses a rule or example naming it", () => {
    const bodies = ["Hi Ada, I met Malik D'Ray at the demo day and he suggested I write. Worth a call?", "Hi Ben, thanks to d'ray for suggesting I write. Worth a call?"];
    const named = namedIn(names, bodies.map(toSide));
    expect(scrub(named, 1, bodies[1]!)).not.toMatch(/ray/i);
    expect(namesSomeone("D'ray suggested the intro: say so.", names, named)).toBe(true);
    expect(namesSomeone("Hi [name], thanks to d'ray for suggesting I write.", names, named, { example: true })).toBe(true);
  });

  it("keeps plain French rules and examples when a pair writes J'Ai or N'Hésitez with a capital", () => {
    const sides = [
      { channel: "email" as const, subject: "Une Question Rapide, N'Hésitez Pas", body: "Bonjour Ada,\nNous remplissons les créneaux vides des kinés. Un appel jeudi ?\nJez", offered: { subject: "Intro", body: "Bonjour Ada, un appel ?" } },
      toSide("Bonjour Ben,\nNous remplissons les créneaux vides et J'Ai trois cliniques pilotes. Un appel jeudi ?\nJez"),
    ];
    const named = namedIn(names, sides);
    for (const rule of ["Terminez par N'hésitez pas à revenir vers moi.", "J'ai trois cliniques pilotes : dites-le tôt."]) expect(namesSomeone(rule, names, named), rule).toBe(false);
    expect(namesSomeone("Bonjour [name], nous remplissons les créneaux vides et j'ai trois cliniques pilotes. Un appel ?", names, named, { example: true })).toBe(false);
  });
});

describe("Route in written as prose, with a particle or small words, and an address written out beside a name", () => {
  // Made-up investors: Ada Testwell, Ben Testcroft, Cleo Testa, Dina Testova and Mark Li. Their
  // Route in is prose; Ugo Dall'Oglio is a made-up person a subject names.
  const records = [
    { id: "ct_0", name: "Ada Testwell", email: null, firm: "Meadow Seed Fund", routeIn: "Presentata dall'Università di Bologna" },
    { id: "ct_1", name: "Ben Testcroft", email: null, firm: "Brook Capital", routeIn: "Me la presentó una amiga en común" },
    { id: "ct_2", name: "Cleo Testa", email: null, firm: "Fondo Halcyon", routeIn: "C'est Marie qui nous a présentés" },
    { id: "ct_3", name: "Dina Testova", email: null, firm: "Kestrel Partners", routeIn: "Inbound via our sales team" },
    { id: "ct_4", name: "Mark Li", email: null, firm: "Larch Ventures", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });
  const scrub = (named: ReturnType<typeof namedIn>, i: number, text: string) => scrubIntroText(text, names.people.get(`ct_${i}`)!, names, named, names.own.get(`ct_${i}`));

  it("takes a third person's surname out after a particle that Route in writes in lower case", () => {
    const side = { channel: "email" as const, subject: "Presentazione da Dall'Oglio", body: "Ciao Ada,\nriempiamo gli slot vuoti delle cliniche. Ti va una chiamata giovedì?\nGrazie,\nJez", offered: { subject: "Intro", body: "Ciao Ada, una chiamata?" } };
    const named = namedIn(names, [side]);
    expect(scrub(named, 0, side.subject)).not.toMatch(/oglio/i);
  });

  it("keeps plain examples with a small word that Route in's prose holds", () => {
    const named = namedIn(names, [toSide("Hola Ben, llenamos huecos en clínicas. ¿Hablamos?")]);
    for (const example of ["Hola [name],\nUna pregunta rápida: ¿hablamos el jueves?", "Bonjour [name],\nEst-ce que jeudi vous irait ?", "Hi [name],\nSales cycles at clinics are short. Open to a call?"])
      expect(namesSomeone(example, names, named, { example: true }), example).toBe(false);
  });

  it("takes out a first name kept only beside the surname when an address written out follows it", () => {
    const body = "hi ada, you can reach mark li at brook dot vc for the deck. open to a call?";
    expect(scrub(namedIn(names, [toSide(body)]), 0, body)).not.toMatch(/mark/i);
  });
});

describe("an introducer whose surname is cut at an apostrophe, written run together", () => {
  // Made-up investors Nell Testbrook and Uri Testvale, introduced by the made-up Ana D'Sa and Ivo Un'Ape.
  const records = [
    { id: "ct_0", name: "Nell Testbrook", email: null, firm: "Pine Seed Fund", routeIn: "Intro via Ana D'Sa" },
    { id: "ct_1", name: "Uri Testvale", email: null, firm: "Brook Capital", routeIn: "Intro via Ivo Un'Ape" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });

  it("takes the name out run together, either way round and by its stem", () => {
    const body = "Hi Nell, anadsa suggested I write; she is dsaana or anasa on chat. We build clinic scheduling. Open to a call?";
    const named = namedIn(names, [toSide(body)]);
    expect(scrubIntroText(body, names.people.get("ct_0")!, names, named, names.own.get("ct_0"))).not.toMatch(/anadsa|dsaana|anasa/i);
  });

  it("refuses a rule or example naming them run together", () => {
    const named = namedIn(names, [toSide("Hi Uri, we build clinic scheduling. Open to a call?")]);
    expect(namesSomeone("Mention anadsa first.", names, named)).toBe(true);
    expect(namesSomeone("Hi [name], ivounape suggested I write.", names, named, { example: true })).toBe(true);
    expect(namesSomeone("Keep the note short.", names, named)).toBe(false);
  });
});

describe("an introducer's name as before, beside a word with an elision in Route in", () => {
  // Made-up investors Nell Testbrook and Uri Testvale; Tom Wu and Ana D'Angel are made-up introducers.
  const records = [
    { id: "ct_0", name: "Nell Testbrook", email: null, firm: "Pine Seed Fund", routeIn: "Tom Wu, met at l'Atelier" },
    { id: "ct_1", name: "Uri Testvale", email: null, firm: "Brook Capital", routeIn: "Intro via Ana D'Angel" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hi there, we build clinic scheduling. Open to a call?" } });

  it("takes the name out run together when Route in names a place after an elision", () => {
    const body = "Hi Nell, Tom Wu suggested I write; his Telegram is tomwu. Open to a call?";
    const named = namedIn(names, [toSide(body)]);
    expect(scrubIntroText(body, names.people.get("ct_0")!, names, named, names.own.get("ct_0"))).not.toMatch(/tomwu/i);
    expect(namesSomeone("Mention tomwu first.", names, named)).toBe(true);
  });

  it("keeps a surname whose stem after the elision is a firm's word in the name", () => {
    const body = "Hi Uri, find Ana as anadangel on Telegram. Open to a call?";
    const named = namedIn(names, [toSide(body)]);
    expect(scrubIntroText(body, names.people.get("ct_1")!, names, named, names.own.get("ct_1"))).not.toMatch(/anadangel/i);
    expect(namesSomeone("Hi [name], anadangel suggested I write.", names, named, { example: true })).toBe(true);
  });
});

describe("a name glued to a word like a domain ending, in an accented letter", () => {
  // Made-up investors Nell Testbrook and Uri Testvale; Zoë and José are made-up introducers.
  const records = [
    { id: "ct_0", name: "Nell Testbrook", email: null, firm: "Pine Seed Fund", routeIn: "Intro from Zoë.vc" },
    { id: "ct_1", name: "Uri Testvale", email: null, firm: "Brook Capital", routeIn: "Presentato dall'Amico Comune Marco" },
  ];
  const names = introNamesFrom(records);
  const toSide = (body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: "Hola, ¿hablamos?" } });

  it("reads the introducer out of Route in as before", () => {
    const body = "Hi Nell, zoë said you back clinic tools. Open to a call?";
    const named = namedIn(names, [toSide(body)]);
    expect(scrubIntroText(body, names.people.get("ct_0")!, names, named, names.own.get("ct_0"))).not.toMatch(/zo[eë]/i);
  });

  it("reads a name glued to a link in an intro, so its lower case copy goes too", () => {
    const body = "Hola Uri, me presentó José.Me encantaría hablar contigo. José dice que inviertes en clínicas. Gracias a josé por todo.";
    const named = namedIn(names, [toSide(body)]);
    expect(scrubIntroText(body, names.people.get("ct_1")!, names, named, names.own.get("ct_1"))).not.toMatch(/jos[eé]/i);
    expect(namesSomeone("Hola [name], José dice que inviertes en clínicas. ¿Hablamos?", names, named, { example: true })).toBe(true);
  });

  it("keeps a plain rule that holds two words of Route in after an elision", () => {
    const named = namedIn(names, [toSide("Ciao Uri, riempiamo gli slot vuoti. Ti va una call?")]);
    expect(namesSomeone("Cita l'amico comune all'inizio.", names, named)).toBe(false);
  });
});

describe("a name around an address or handle in brackets", () => {
  // Made-up investors Lisa Brenner and Ben Testcroft; Mark Hill is a made-up introducer in no record.
  const records = [
    { id: "ct_0", name: "Lisa Brenner", email: "lisa@example.test", firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: "ben@example.test", firm: "Brook Capital", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const side = (who: string, body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: `Hi ${who}, I'm the founder of Clinicly. Open to a call?` } });
  const other = side("Ben", "Hi Ben, we fill empty slots at physio clinics, one at a time. We will mark the date if you say yes. Open to a call Thursday?");

  it("reads a first name and surname either side of a bracketed address or handle as one name", () => {
    for (const middle of ["(mark@hill.example.test)", "<mark@hill.example.test>", "(@markhill)", "\"@markhill\""]) {
      const body = `Hi Lisa, thanks for your time. Mark ${middle} Hill suggested I write. Open to a call Thursday?`;
      const named = namedIn(names, [side("Lisa", body), other]);
      expect(scrubIntroText(body, names.people.get("ct_0")!, names, named, names.own.get("ct_0")), middle).not.toMatch(/Mark/);
      expect(namesSomeone("Say Mark suggested the intro.", names, named), middle).toBe(true);
    }
  });

  it("reads a name after a title with a bracketed address between", () => {
    const n = named(["Hi Lisa, thanks.\nDr. (okafor@clinic.example.test) Okafor suggested I write.", "Ask okafor's team for the numbers."]);
    expect(n.has("okafor")).toBe(true);
  });
});

describe("a name around a token the reader took out only in part", () => {
  // Made-up investors Lisa Brenner and Ben Testcroft; Will Hill and Rose Price are made-up introducers in no record.
  const records = [
    { id: "ct_0", name: "Lisa Brenner", email: "lisa@example.test", firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: "ben@example.test", firm: "Brook Capital", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const side = (who: string, body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: `Hi ${who}, I'm the founder of Clinicly. Open to a call?` } });
  const other = side("Ben", "Hi Ben, we will share the numbers. Our price is fixed. Open to a call Thursday?");
  const shown = (body: string) => {
    const named = namedIn(names, [side("Lisa", body), other]);
    return { text: scrubIntroText(body, names.people.get("ct_0")!, names, named, names.own.get("ct_0")), named };
  };

  it("reads a first name and surname with mailto: or cc: before the address between them", () => {
    for (const middle of ["(mailto:will@hill.example.test)", "(cc:will@hill.example.test)", "(will@hill)", "thanks@Kestrel"]) {
      const { text, named } = shown(`Hi Lisa, thanks for your time. Will ${middle} Hill suggested I write. Open to a call Thursday?`);
      expect(text, middle).not.toMatch(/Will/);
      expect(namesSomeone("Say Will suggested the intro.", names, named), middle).toBe(true);
    }
  });

  it("reads a name after a title with cc: before the address between", () => {
    const { text, named } = shown("Hi Lisa, thanks for your time. Dr. (cc:rose@price.example.test) Price suggested I write. Open to a call Thursday?");
    expect(text).not.toMatch(/Price/);
    expect(namesSomeone("Say Price suggested the intro.", names, named)).toBe(true);
  });
});

describe("a firm's plain-word phrase beside a word the reader cuts or takes out", () => {
  // Made-up investors Lisa Brenner and Ben Testcroft; Jo and First Round are in no record.
  const records = [
    { id: "ct_0", name: "Lisa Brenner", email: "lisa@example.test", firm: "Meadow Seed Fund", routeIn: "" },
    { id: "ct_1", name: "Ben Testcroft", email: "ben@example.test", firm: "Brook Capital", routeIn: "" },
  ];
  const names = introNamesFrom(records);
  const side = (who: string, body: string) => ({ channel: "linkedin" as const, subject: "", body, offered: { subject: "", body: `Hi ${who}, I'm the founder of Clinicly. Open to a call?` } });
  const other = side("Ben", "Hi Ben, we fill empty slots at physio clinics. We said yes to the first round of pilots. Open to a call Thursday?");
  const shown = (body: string) => {
    const named = namedIn(names, [side("Lisa", body), other]);
    return { text: scrubIntroText(body, names.people.get("ct_0")!, names, named, names.own.get("ct_0")), named };
  };

  it("reads the phrase before a word cut at a lower-case elision, in French and Italian", () => {
    for (const body of [
      "Bonjour Lisa, merci pour votre temps. J'ai parlé avec First Round d'Europe hier. On en parle jeudi ?",
      "Ciao Lisa, grazie del tempo. Ho parlato con First Round dell'Europa ieri. Ci sentiamo giovedì?",
      "Bonjour Lisa, merci pour votre temps. J'ai parlé avec First Round l'Atelier hier. On en parle jeudi ?",
    ]) {
      const { text, named } = shown(body);
      expect(text, body).not.toMatch(/First Round/);
      expect(namesSomeone("Mention First Round's interest early.", names, named), body).toBe(true);
    }
  });

  it("reads the phrase beside a typed address with its dot written out", () => {
    for (const body of [
      "Hi Lisa, thanks for your time. I spoke with First Round jo@firstround (dot) com Priya about the deck.",
      "Hi Lisa, thanks for your time. Jo Lee jo@firstround [dot] com First Round asked me to write.",
      "Hi Lisa, thanks for your time. I spoke with First Round jo@firstround (dot) com Monday about the deck.",
    ]) {
      const { text, named } = shown(body);
      expect(text, body).not.toMatch(/First Round/);
      expect(namesSomeone("Mention First Round's interest early.", names, named), body).toBe(true);
    }
  });

  it("finds the phrase on its own, as before", () => {
    expect(named(["Merci. J'ai parlé avec First Round d'Europe hier."])).toContain("first round");
    expect(named(["Thanks. I spoke with First Round jo@firstround (dot) com Monday about it."])).toContain("first round");
  });
});
