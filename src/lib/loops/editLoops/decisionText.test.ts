import { describe, expect, it } from "vitest";
import { cleanLine } from "./articleText";
import { decisionNames, type DecisionNames, type DecisionWords } from "./decisionText";

/**
 * Which words of a decision are names (Work task 54): what a team weighed reaches the learner whole,
 * the word that opens a line too, and a supplier or a customer doesn't, however a person types it.
 * The firms, people and decisions are made up.
 */

const LUMEN: DecisionWords = { question: "How do we tell people?", options: ["Email the list", "Print a flyer"], reason: "Most of them read it.", why: null };
const read = (...some: Partial<DecisionWords>[]) => decisionNames(some.map((d) => ({ ...LUMEN, ...d })), ["Lumen Notes", "Lumen"], ["Nina Rossi", "Sam Rivera"]);
const vizzys = (text: string, names: DecisionNames) => cleanLine(text, names.written, 400);
/** A person's why as the learner reads it, with one decision to go by. */
const whyOf = (why: string, d: Partial<DecisionWords> = {}) => cleanLine(why, read({ ...d, why }).typed, 400);

const COURIER = { question: "Which courier first?", options: ["Swift Vans", "Harbour Post", "Wait until spring"], reason: "Swift Vans answered Priya Okafor within a week." };

describe("the names in a decision", () => {
  it("keeps the word that opens a line or a sentence, as it may be all there is to learn from", () => {
    for (const why of ["Price is the main thing.", "Cheaper", "Budget is tight. Staff can do it themselves.", "Too slow… Vans break down.", "- Timing\n- Weather", "“Margins are better”, they say", "It is simple: Fewer steps."]) expect(whyOf(why), why).toBe(why.replace(/\s+/g, " "));
    const options = ["Postcards", "Flat fee", "Handwritten note", "Farmers market"];
    const names = read({ question: "Samples or postcards?", options, reason: "People keep them. Evenings are quiet.", why: "Flat feels risky, and postcards get binned" });
    for (const text of [...options, "Samples or postcards?", "People keep them. Evenings are quiet."]) expect(vizzys(text, names), text).toBe(text);
    expect(cleanLine("Flat feels risky, and postcards get binned", names.typed, 400)).toBe("Flat feels risky, and postcards get binned");
  });

  it("reads one that opens with two capitals as a name, and the one after a title", () => {
    expect(whyOf("Harbour Post lost a box.")).toBe("[name] [name] lost a box.");
    expect(whyOf("Daniel Mensah")).toBe("[name] [name]");
    expect(whyOf("Dr. Patel prefers mornings. Mrs. Okafor too.")).toBe("Dr. [name] prefers mornings. Mrs. [name] too.");
    expect(vizzys("First Round", read({ options: ["First Round", "Wait"] }))).toBe("[name] [name]");
  });

  it("takes a name Vizzy writes out of why however it is typed, a part of it too", () => {
    expect(whyOf("We know harbour post better, and swift is always late.", COURIER)).toBe("We know [name] [name] better, and [name] is always late.");
    expect(whyOf("harbour post's drivers call ahead, billboards or not", COURIER)).toBe("[name] [name]'s drivers call ahead, billboards or not");
    // One only its reason or its question writes, or that an option has inside it.
    expect(whyOf("priya okafor never calls back", COURIER)).toBe("[name] [name] never calls back");
    expect(whyOf("harbour post is closer", { ...COURIER, question: "Swift Vans or Harbour Post?", options: ["The first", "The second"] })).toBe("[name] [name] is closer");
    expect(whyOf("daniel is away", { options: ["Wait until Daniel answers", "Print a flyer"] })).toBe("[name] is away");
    // In Vizzy's own words it goes where it has its capital.
    expect(COURIER.options.map((o) => vizzys(o, read(COURIER)))).toEqual(["[name] [name]", "[name] [name]", "Wait until spring"]);
    expect(vizzys(COURIER.reason, read(COURIER))).toBe("[name] [name] answered [name] [name] within a week.");
  });

  it("keeps a word Vizzy writes in lower case as well, where a person's own lower case proves nothing", () => {
    const fees = { question: "How do we charge?", options: ["Flat Fee", "Hourly Rate"], reason: "Most people ask for a flat fee." };
    expect(vizzys("Flat Fee", read(fees))).toBe("Flat Fee");
    expect(whyOf("a flat fee is a guess, an hourly rate isn't", fees)).toBe("a flat fee is a guess, an [name] [name] isn't");
    // One it only writes inside an address says nothing of a word.
    expect(vizzys("Swift Vans", read({ ...COURIER, reason: "See swift-vans.example/swift." }))).toBe("[name] [name]");
  });

  it("keeps the brand's own names, and takes the team's out in any case", () => {
    expect(whyOf("sam is away, and Nina says Lumen Notes sells itself")).toBe("[person] is away, and [person] says Lumen Notes sells itself");
  });

  it("refuses a learning that writes a name these write, even one the model read as a plain word", () => {
    const names = read({ ...COURIER, why: "Klaviyo costs less, says Tom." }, { question: "Which tool first?", options: ["Mailchimp", "Klaviyo"], why: "Price matters most." });
    for (const learning of ["Pick Swift Vans.", "Do what Priya asked.", "Wait for Tom before choosing.", "Prefer Klaviyo where both would do.", "Ask sam first."]) expect(names.someoneIn(learning), learning).toBe(true);
    // Its own first word may be a plain one that a why opens with, and lower case names nobody.
    for (const learning of ["Price comes first.", "Pick the lower price. Price beats speed.", "Prefer what costs less.", "Say what it costs, for Lumen Notes too."]) expect(names.someoneIn(learning), learning).toBe(false);
  });

  it("lets through what can't be told from a plain word", () => {
    const names = read({ options: ["Daniel", "DHL"], why: "daniel is closer than DHL" });
    expect(["Daniel", "DHL"].map((o) => vizzys(o, names))).toEqual(["Daniel", "DHL"]);
    expect(cleanLine("daniel is closer than DHL", names.typed, 400)).toBe("daniel is closer than DHL");
    expect(whyOf("first round said no", { options: ["First Round", "Wait"] })).toBe("first round said no");
  });
});
