import { describe, expect, it } from "vitest";
import { identityScrubber } from "@/lib/audience/identityScrubber";
import { firmPhrases, firmWords, holdsNamed, holdsNameRun, markNamed, nameParts, namedWords, routeWords } from "./introNames";
import { namesSomeone, scrubIntroText, type IntroNames } from "./introPairs";

/**
 * Made-up people, firms and brands throughout: Jane, Raj, Lena, Tom Bakewell, Priya, Sam,
 * Balderwick, Monzola, Brightpath and Fitwellia are nobody.
 */

const named = (bodies: string[]) => namedWords(bodies.map((body) => ({ body })));

describe("the words in intros that may name someone", () => {
  it("finds a name written as one word, mid sentence or on a sign off line", () => {
    expect([...named(["Hi Jane, Tom suggested I write. I loved Balderwick's note on Monzola.\nBest,\nPriya"])].sort()).toEqual(["balderwick", "jane", "monzola", "priya", "tom"]);
  });

  it("reads the word after a greeting's comma as a sentence's first, and never counts an opener or an ask", () => {
    const n = named([
      "Hi Ben, Hope you're well. Worth a chat?",
      "Curious if this fits. Fancy a look at the numbers? Feel free to say no. Appreciate your time.",
      "Thanks for reading. Clinics lose money on empty slots. Would you be open to a call on Monday?",
      "Most clinics we talk to want this.",
    ]);
    expect([...n]).toEqual(["ben"]);
  });

  it("never reads a contraction as a name, so a rule may start with Don't", () => {
    const n = named(["Don't hesitate to ask. I'm happy to share more. We're growing fast."]);
    expect(n.size).toBe(0);
    expect(holdsNamed("Don't open with a pleasantry.", new Set(["don"]))).toBe(false);
  });

  it("counts a sentence's first word that the intros never write in lower case, and a sign off's name even when they do", () => {
    expect([...named(["Fitwellia helps clinics fill slots. June at Brightpath suggested I write."])].sort()).toEqual(["brightpath", "fitwellia", "june"]);
    expect([...named(["We will call you.\nBest,\nWill"])]).toEqual(["will"]);
  });

  it("reads plain words together in the middle of a sentence as a name, and takes it out as one", () => {
    const n = named(["I loved First Round's note on clinics."]);
    expect([...n]).toEqual(["first round"]);
    expect(markNamed("I loved First Round's note on clinics.", n)).toBe("I loved [name] [name]'s note on clinics.");
    expect(holdsNamed("First line: say why them.", n)).toBe(false);
    expect(holdsNamed("Mention First Round by name.", n)).toBe(true);
  });

  it("reads an email's subject as all sentence starts, keeps a line's words to that line, and ignores links and addresses", () => {
    const n = namedWords([
      { subject: "Quick Question About Clinic Scheduling", body: "Hi Lena,\nWe make clinic scheduling simple. See fitwellia.example.test or write to sam@fitwellia.example.test.\nThanks\nSam" },
    ]);
    expect([...n].sort()).toEqual(["lena", "sam"]);
  });

  it("takes a firm's distinctive words, never its plain or generic ones, with its whole name as a phrase", () => {
    expect(firmWords("Meadow Seed Fund")).toEqual(["Meadow"]);
    expect(firmWords("Lead Edge Capital")).toEqual(["Edge"]);
    expect(firmWords("First Round Capital")).toEqual([]);
    expect(firmWords("Founders Fund")).toEqual([]);
    expect(firmWords("Craft Ventures")).toEqual([]);
    expect(firmWords("firstminute")).toEqual(["firstminute"]);
    expect(firmPhrases("First Round Capital")).toEqual(["first round capital", "first round"]);
    expect(firmPhrases("Founders Fund")).toEqual(["founders fund"]);
    expect(routeWords("Intro via Sam Lee")).toEqual(["Sam", "Lee"]);
    expect(routeWords("Intro via June at Brightpath")).toEqual(["June", "Brightpath"]);
    expect(routeWords("warm intro from tom at the fund")).toEqual([]);
  });

  it("refuses two capitalised words together only when one is not a plain word", () => {
    expect(holdsNameRun("Say Will Price suggested it.")).toBe(true);
    expect(holdsNameRun("Mention Point Nine by name.")).toBe(true);
    expect(holdsNameRun("Use British English spelling.")).toBe(false);
    expect(holdsNameRun("Write the subject in Title Case.")).toBe(false);
    expect(holdsNameRun("Sign off.\nSam")).toBe(false);
  });
});

describe("a learned rule or example that names someone", () => {
  // Jane Okafor at Lead Edge Capital, who came through "Intro via June at Brightpath"; Lance Call at firstminute.
  const words = [...firmWords("Lead Edge Capital"), ...firmWords("firstminute"), ...routeWords("Intro via June at Brightpath")];
  const names: IntroNames = {
    people: new Map([
      ["ct_jane", identityScrubber({ name: "Jane Okafor", email: "jane@leadedge.example.test" })],
      ["ct_lance", identityScrubber({ name: "Lance Call", email: "lance@firstminute.example.test" })],
    ]),
    personParts: new Set([...nameParts("Jane Okafor"), ...nameParts("Lance Call")]),
    others: identityScrubber({ name: words.join(" ") }),
    phrases: new Set(firmPhrases("Lead Edge Capital")),
  };
  const pairs = named(["Hi Jane, June at Brightpath suggested I write. Loved firstminute's bet on clinics.\nBest,\nPriya"]);
  const n = new Set([...names.phrases, ...pairs]);

  it("keeps plain rules, those that start with a firm's plain word, and those that share a word with an investor's name", () => {
    for (const rule of [
      "Lead with the result, not the company.",
      "Open with why this investor.",
      "Point out one result in the first line.",
      "First line: say why them.",
      "Craft a one line subject.",
      "Ask for a call, not the deck.",
      "Don't open with a pleasantry.",
      "Drop 'Hope you're well' and start with the point.",
      "End with a short ask such as 'Worth a chat?'",
      "Use British English spelling.",
      "Write the subject in Title Case.",
    ])
      expect(namesSomeone(rule, names, n), rule).toBe(false);
  });

  it("refuses a firm, an introducer or a person in any of the ways they are written", () => {
    for (const line of [
      "Name firstminute when it fits.",
      "Mention Lead Edge first.",
      "Say June suggested it.",
      "Thank brightpath for the intro.",
      "Sign off with Best, Priya.",
      "Ask Lance Call for a call.",
      "Write to jane@leadedge.example.test.",
      "Hi Jane, thanks for the time.",
    ])
      expect(namesSomeone(line, names, n), line).toBe(true);
  });

  it("takes them out of the words the model sees, a firm in lower case and a firm in a script without capitals too", () => {
    const scrub = names.people.get("ct_jane")!;
    expect(scrubIntroText("Hi Jane, June at Brightpath suggested I write. Loved firstminute's bet. Call 020 7946 0000 or see leadedge.example.app", scrub, names, n)).toBe(
      "Hi [name], [name] at [name] suggested I write. Loved [name]'s bet. Call [phone] or see [link]",
    );
    const han = { ...names, others: identityScrubber({ name: firmWords("红杉中国").join(" ") }) };
    expect(scrubIntroText("我们很喜欢红杉中国的投资", scrub, han, n)).not.toContain("红杉中国");
  });
});
