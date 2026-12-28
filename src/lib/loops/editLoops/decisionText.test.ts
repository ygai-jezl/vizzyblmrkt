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

  it("takes a name only a person writes where it has its capital, as they type one for weight too", () => {
    const names = read({ why: "We only sell Sourdough, says Tom." }, { why: "sourdough keeps for longer" });
    expect(cleanLine("We only sell Sourdough, says Tom.", names.typed, 400)).toBe("We only sell [name], says [name].");
    expect(cleanLine("sourdough keeps for longer", names.typed, 400)).toBe("sourdough keeps for longer");
  });

  it("keeps a word Vizzy writes in lower case as well, where a person's own lower case proves nothing", () => {
    const fees = { question: "How do we charge?", options: ["Flat Fee", "Hourly Rate"], reason: "Most people ask for a flat fee." };
    expect(vizzys("Flat Fee", read(fees))).toBe("Flat Fee");
    expect(whyOf("a flat fee is a guess, an hourly rate isn't", fees)).toBe("a flat fee is a guess, an [name] [name] isn't");
    // One it only writes inside an address says nothing of a word.
    expect(vizzys("Swift Vans", read({ ...COURIER, reason: "See swift-vans.example/swift." }))).toBe("[name] [name]");
  });

  it("takes out a customer called by an everyday word that Vizzy writes in lower case too", () => {
    const calls = { question: "Who calls them back?", options: ["Ask Will to call", "Send a swift reply"], reason: "It will be faster, as Swift said." };
    const names = read({ ...calls, why: "We trust Will more, and it will cost less than Swift." });
    expect(vizzys("Ask Will to call", names)).toBe("Ask [name] to call");
    expect(vizzys(calls.reason, names)).toBe("It will be faster, as [name] said.");
    expect(cleanLine("We trust Will more, and it will cost less than Swift.", names.typed, 400)).toBe("We trust [name] more, and it will cost less than [name].");
    for (const learning of ["Ask Will before anyone else.", "Will is asked first."]) expect(names.someoneIn(learning), learning).toBe(true);
    expect(names.someoneIn("Say what it will cost.")).toBe(false);
    // Where Vizzy only writes the name, a why keeps the word.
    expect(whyOf("it will be fine", { options: ["Ask Will", "Wait"], reason: "Most of them know Will." })).toBe("it will be fine");
  });

  it("tells a customer from the everyday word they are called by, in an option by itself or beside plain words", () => {
    const checks = { question: "Who checks them?", options: ["Grace", "Ask Grace about postcards"], reason: "She works with grace." };
    expect(vizzys("Ask Grace about postcards", read(checks))).toBe("Ask [name] about postcards");
    expect(whyOf("We asked Grace, and she did it with grace.", checks)).toBe("We asked [name], and she did it with grace.");
  });

  it("keeps a title's words that Vizzy writes in lower case too, though people are called some of them", () => {
    const names = read({ options: ["Lower Price", "Pay by Card", "First Round"], reason: "A lower price brings people in, and most pay by card first.", why: "Lower Price wins" });
    expect(["Lower Price", "Pay by Card", "First Round"].map((o) => vizzys(o, names))).toEqual(["Lower Price", "Pay by Card", "[name] [name]"]);
    expect(cleanLine("Lower Price wins", names.typed, 400)).toBe("Lower Price wins");
    expect(names.someoneIn("Price comes before speed, so go with the Lower Price.")).toBe(false);
    // Small words in lower case and the brand's own names leave it a title.
    const options = ["Change the Price", "New Lumen Notes Price"];
    const own = read({ options, reason: "We can change the price by June, and a new price brings people in." });
    expect(options.map((o) => vizzys(o, own))).toEqual(options);
    // One that a sentence writes as a name is none, so a word of it is a name as well.
    expect(whyOf("Grace was late twice.", { options: ["Grace Post", "By hand"], reason: "We know Grace Post, and they post with grace." })).toBe("[name] was late twice.");
  });

  it("keeps the word before a name out of the name", () => {
    const windows = { question: "Who does the shop windows?", options: ["Hire Daniel Mensah", "Bundle Lumen Notes with them", "Plan B"], reason: "Daniel Mensah did the last ones." };
    const names = read({ ...windows, why: "we can't hire anyone, plan ahead or bundle it" });
    expect(windows.options.map((o) => vizzys(o, names))).toEqual(["Hire [name] [name]", "Bundle Lumen Notes with them", "Plan B"]);
    expect(cleanLine("we can't hire anyone, plan ahead or bundle it", names.typed, 400)).toBe("we can't hire anyone, plan ahead or bundle it");
    // Before one of the brand's own names any word is only a word.
    const gift = read({ options: ["Gift Lumen Notes to them", "Wait"], why: "we can't gift it" });
    expect([vizzys("Gift Lumen Notes to them", gift), cleanLine("we can't gift it", gift.typed, 400)]).toEqual(["Gift Lumen Notes to them", "we can't gift it"]);
  });

  it("keeps the brand's own names, and takes the team's out in any case, a word one is called too only as a name", () => {
    expect(whyOf("sam is away, and Nina says Lumen Notes sells itself")).toBe("[person] is away, and [person] says Lumen Notes sells itself");
    const team = decisionNames([{ ...LUMEN, why: "José is away. Will thinks it will rain" }], [], ["José García", "Will Ode"]);
    expect(cleanLine("José is away. Will thinks it will rain", team.typed, 400)).toBe("[person] is away. [person] thinks it will rain");
    for (const learning of ["José is asked first.", "Ask jose first.", "Will decides."]) expect(team.someoneIn(learning), learning).toBe(true);
    expect(team.someoneIn("Wait when it will rain.")).toBe(false);
  });

  it("refuses a learning that writes a name these write, even one the model read as a plain word", () => {
    const names = read({ ...COURIER, why: "Klaviyo costs less, says Tom." }, { question: "Which tool first?", options: ["Mailchimp", "Klaviyo"], why: "Price matters most." });
    for (const learning of ["Pick Swift Vans.", "Do what Priya asked.", "Wait for Tom before choosing.", "Prefer Klaviyo where both would do.", "Ask sam first."]) expect(names.someoneIn(learning), learning).toBe(true);
    // One that these write as a name inside a sentence is refused wherever a learning has it.
    for (const learning of ["Priya decides.", "Harbour is closer, so pick it.", "Last choice: Swift.", "- Tom is asked first"]) expect(names.someoneIn(learning), learning).toBe(true);
    // So is one that a why only opens with, once the learning has it inside a sentence.
    expect(read({ why: "Okafor said no." }).someoneIn("Ask Okafor first.")).toBe(true);
    // Its own first word may be a plain one that a why opens with, and lower case names nobody.
    for (const learning of ["Price comes first.", "Pick the lower price. Price beats speed.", "Prefer what costs less.", "Say what it costs, for Lumen Notes too."]) expect(names.someoneIn(learning), learning).toBe(false);
  });

  it("takes out a first name many people have wherever it is, unless Vizzy writes it as a word", () => {
    const names = read({ options: ["Daniel", "Wait"], reason: "Liz can start.", why: "we asked daniel twice. Matthew is dearer" });
    expect(["Daniel", "Liz can start."].map((t) => vizzys(t, names))).toEqual(["[name]", "[name] can start."]);
    expect(cleanLine("we asked daniel twice. Matthew is dearer", names.typed, 400)).toBe("we asked [name] twice. [name] is dearer");
    for (const learning of ["Daniel decides.", "Do what daniel likes.", "Matthew is asked first."]) expect(names.someoneIn(learning), learning).toBe(true);
    // One that is a word in another language is a name only with a capital.
    const elsewhere = read({ options: ["Tom", "Wait"], why: "Dan is closer. een kaart is beter dan een mail" });
    expect(vizzys("Tom", elsewhere)).toBe("[name]");
    expect(cleanLine("Dan is closer. een kaart is beter dan een mail", elsewhere.typed, 400)).toBe("[name] is closer. een kaart is beter dan een mail");
    expect(["Dan is asked first.", "Kies liever een kaart dan een mail."].map(elsewhere.someoneIn)).toEqual([true, false]);
    const tone = read({ question: "Qual tom usar?", options: ["Tom leve", "Tom formal"], why: "o tom formal cansa" });
    expect(vizzys("Tom leve", tone)).toBe("Tom leve");
    expect(cleanLine("o tom formal cansa", tone.typed, 400)).toBe("o tom formal cansa");
  });

  it("reads words that Vizzy writes together with capitals in a sentence as one name, however plain each is", () => {
    const posts = { question: "Which courier first?", options: ["Harbour Post", "Swift Vans"], reason: "Harbour Post is closer to the harbour, and we can post parcels on Saturdays." };
    const names = read({ ...posts, why: "harbour post lost a box, and the harbour is far" });
    expect(vizzys("Harbour Post", names)).toBe("[name] [name]");
    expect(vizzys(posts.reason, names)).toBe("[name] [name] is closer to the harbour, and we can post parcels on [name].");
    expect(cleanLine("harbour post lost a box, and the harbour is far", names.typed, 400)).toBe("[name] [name] lost a box, and the harbour is far");
    for (const learning of ["Pick Harbour Post.", "Never pick harbour post.", "Harbour Post comes last."]) expect(names.someoneIn(learning), learning).toBe(true);
    for (const learning of ["Pick a courier near the harbour.", "Post parcels early."]) expect(names.someoneIn(learning), learning).toBe(false);
    // The plain words around it are no part of it, and it may be all in another sentence.
    const near = "as the harbour is near and we post a lot.";
    for (const reason of [`Pick Harbour Post, ${near}`, `Hire Harbour Post, ${near}`, `Go with Harbour Post First, ${near}`, `For Lumen Harbour Post is closer, ${near}`, "It is what The Harbour Post's drivers do: post at the harbour."]) expect(vizzys("Harbour Post", read({ ...posts, reason })), reason).toBe("[name] [name]");
    // A title that a sentence quotes stays, where Vizzy writes it as plain words too.
    const fees = { question: "How do we charge?", options: ["Flat Fee", "By the hour"], reason: "I would go with the Flat Fee, as a fee that is flat is easy to say." };
    expect(vizzys("Flat Fee", read({ ...fees, reason: `${fees.reason} Most ask for a flat fee.` }))).toBe("Flat Fee");
    expect(vizzys("Flat Fee", read({ ...fees, reason: "People like the Flat Fee's clarity, and most ask for a flat fee." }))).toBe("Flat Fee");
    expect(vizzys("Flat Fee", read(fees))).toBe("[name] [name]");
  });

  it("refuses a learning that gives a capital to a word only a person wrote, in lower case", () => {
    const names = read({ why: "we asked okafor, and postcards work on instagram" }, { why: "okafor says a printed card is kept" });
    expect(cleanLine("we asked okafor, and postcards work on instagram", names.typed, 400)).toBe("we asked okafor, and postcards work on instagram");
    for (const learning of ["Do what Okafor likes.", "Put it on Instagram first."]) expect(names.someoneIn(learning), learning).toBe(true);
    for (const learning of ["Postcards come first.", "Prefer a printed card.", "Prefer what is kept."]) expect(names.someoneIn(learning), learning).toBe(false);
    // One that Vizzy writes in lower case too is a word.
    expect(read({ reason: "People keep postcards.", why: "postcards get binned" }).someoneIn("Choose Postcards last.")).toBe(false);
    expect(read({ why: "we want it today" }).someoneIn("Do it Today where you can.")).toBe(false);
    // In a script without capitals nothing tells a name, so what a person wrote stays, and so does a learning that says it.
    const korean = read({ why: "가격이 높아요, 더 싼 것이 좋아요" });
    expect(cleanLine("가격이 높아요, 더 싼 것이 좋아요", korean.typed, 400)).toBe("가격이 높아요, 더 싼 것이 좋아요");
    expect(korean.someoneIn("가격이 낮은 것을 먼저 고르세요.")).toBe(false);
  });

  it("lets through what can't be told from a plain word", () => {
    const names = read({ options: ["Okafor", "DHL"], why: "okafor is closer than DHL" });
    expect(["Okafor", "DHL"].map((o) => vizzys(o, names))).toEqual(["Okafor", "DHL"]);
    expect(cleanLine("okafor is closer than DHL", names.typed, 400)).toBe("okafor is closer than DHL");
    expect(whyOf("first round said no", { options: ["First Round", "Wait"] })).toBe("first round said no");
    // A firm that is one plain word Vizzy writes in lower case too, and one of two that no sentence has with its capitals.
    const square = read({ options: ["Square", "Harbour Post"], reason: "A square one is closer to the harbour, and we post a lot." });
    expect(["Square", "Harbour Post"].map((o) => vizzys(o, square))).toEqual(["Square", "Harbour Post"]);
  });
});
