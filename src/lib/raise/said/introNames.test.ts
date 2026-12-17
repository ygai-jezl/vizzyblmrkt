import { describe, expect, it } from "vitest";
import { firmWords, holdsNamed, markNamed, namedWords, routeWords } from "./introNames";

/** Made-up people and firms: Jane, Tom, Priya, Balderwick and Monzola are nobody. */

describe("the words in intros that may name someone", () => {
  it("finds a name written as one word, mid sentence or on a sign off line", () => {
    const named = namedWords([{ body: "Hi Jane, Tom suggested I write. I loved Balderwick's note on Monzola.\nBest,\nPriya" }]);
    expect([...named].sort()).toEqual(["balderwick", "jane", "monzola", "priya", "tom"]);
  });

  it("leaves the words a sentence starts with when the intros use them in lower case, and the common ones always", () => {
    const named = namedWords([
      { body: "Thanks for reading. Clinics lose money on empty slots. Would you be open to a call?" },
      { body: "Most clinics we talk to want this. I'd love to show you on Monday." },
    ]);
    expect(named.has("thanks")).toBe(false);
    expect(named.has("clinics")).toBe(false);
    expect(named.has("would")).toBe(false);
    expect(named.has("monday")).toBe(false);
    expect(named.size).toBe(0);
  });

  it("counts a sentence's first word that the intros never write in lower case", () => {
    expect([...namedWords([{ body: "Fitwellia helps clinics fill slots. Tom thought of you." }])].sort()).toEqual(["fitwellia", "tom"]);
  });

  it("reads an email's subject as all sentence starts, and ignores what is inside a link or an address", () => {
    const named = namedWords([{ subject: "Quick Intro From Tom: Clinic Scheduling", body: "We make clinic scheduling simple. See acme.example.test or write to ada@acme.example.test." }]);
    expect([...named]).toEqual(["tom"]);
  });

  it("takes a firm's distinctive words and Route in's capitalised words, never the generic ones", () => {
    expect(firmWords("Meadow Seed Fund")).toEqual(["meadow"]);
    expect(firmWords("Point Nine Capital")).toEqual(["point", "nine"]);
    expect(routeWords("Intro via Sam Lee")).toEqual(["sam", "lee"]);
    expect(routeWords("warm intro from tom at the fund")).toEqual([]);
  });

  it("marks and refuses a named word only where it is written with a capital", () => {
    const named = new Set(["tom", "point"]);
    expect(markNamed("Tom said the point is Point.", named)).toBe("[name] said the point is [name].");
    expect(holdsNamed("Mention Tom first.", named)).toBe(true);
    expect(holdsNamed("Get to the point in the first line.", named)).toBe(false);
    expect(holdsNamed("Anything at all.", new Set())).toBe(false);
  });
});
