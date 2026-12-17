import { describe, expect, it } from "vitest";
import { introducerName } from "@/lib/audience/agentFields";
import { identityScrubber, isEverydayName } from "@/lib/audience/identityScrubber";
import { emptyNameSet, fieldNames, firmPhrases, firmWords, holdsNamed, holdsNameRun, joinNameSets, markNamed, namedWords, type NameSet } from "./introNames";
import { namesSomeone, scrubIntroText, type IntroNames } from "./introPairs";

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
    expect([...f.names.any]).toEqual(["ben"]);
    expect([...f.names.mid].sort()).toEqual(["craft", "do"]);
    expect([...f.names.cap].sort()).toEqual(["craft ventures", "price", "will"]);
    expect([...f.names.greeted].sort()).toEqual(["do"]);
    expect([...f.takeOut]).toEqual([]);
    const g = fieldNames({ name: "Grace Okafor", firm: "Lead Edge Capital", introducer: introducerName("Intro via Jo Adeyemi at the YC event") }, isEverydayName);
    expect([...g.names.greeted]).toEqual(["grace"]);
    expect([...g.names.any]).toEqual(["okafor"]);
    expect([...g.takeOut].sort()).toEqual(["adeyemi", "edge", "jo", "yc"]);
    // The introducer written with capitals counts as a name; the firm's words and "YC" only mid sentence, as the model never sees them.
    expect([...g.names.cap].sort()).toEqual(["adeyemi", "grace", "jo", "lead edge", "lead edge capital"]);
    expect([...g.names.mid].sort()).toEqual(["edge", "lead", "yc"]);
    expect([...g.names.upper]).toEqual(["lec"]);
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
  const sets = people.map((p) => fieldNames({ name: p.name, firm: p.firm, introducer: introducerName(p.route, p.firm) }, isEverydayName));
  const names: IntroNames = {
    people: new Map(people.map((p) => [p.id, identityScrubber({ name: p.name, email: p.email })])),
    fields: joinNameSets(...sets.map((s) => s.names)),
    takeOut: new Set(sets.flatMap((s) => [...s.takeOut])),
  };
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
    expect(scrubIntroText("Hi Jane, June at Brightpath suggested I write. Loved firstminute's bet, and hey ben too. Call 020 7946 0000 or see lnkd.in/abc", scrub, names, n)).toBe(
      "Hi [name], [name] at [name] suggested I write. Loved [name]'s bet, and hey [name] too. Call [phone] or see [link]",
    );
    const han = fieldNames({ name: "", firm: "红杉中国", introducer: "" }, isEverydayName);
    expect(scrubIntroText("我们很喜欢红杉中国的投资", scrub, { takeOut: han.takeOut }, joinNameSets(n, han.names))).not.toContain("红杉中国");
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
  const sets = people.map((p) => fieldNames({ name: p.name, firm: p.firm, introducer: introducerName(p.route.replace(/\b(?:https?:\/\/|www\.)\S+/g, " "), p.firm) }, isEverydayName));
  const names: IntroNames = {
    people: new Map(people.map((p, i) => [`ct_${i}`, identityScrubber({ name: p.name, email: null })])),
    fields: joinNameSets(...sets.map((s) => s.names)),
    takeOut: new Set(sets.flatMap((s) => [...s.takeOut])),
  };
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
      "Physio Clinics Waste Empty Slots\nHi [name], we help clinics fill empty slots. Open to a call?",
    ])
      expect(namesSomeone(rule, names, n), rule).toBe(false);
  });

  it("takes a link out whole whatever Route in holds, and never reads its parts as names", () => {
    expect([...names.takeOut]).not.toEqual(expect.arrayContaining(["https"]));
    expect([...names.takeOut].some((w) => ["https", "www", "com", "linkedin"].includes(w))).toBe(false);
    const scrub = names.people.get("ct_1")!;
    expect(scrubIntroText("Book at calendly.com/jess-carter/30min or see https://www.fitwell.health/team/tom-baker", scrub, names, n)).toBe("Book at [link] or see [link]");
  });
});
