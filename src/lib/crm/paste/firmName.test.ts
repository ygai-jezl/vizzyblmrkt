import { describe, expect, it } from "vitest";
import { calledSo, firmNames, siteFit, type NameCell } from "./firmName";

/** Whether a column holds the firms' names, by the web address beside each. Made-up firms and people only. */

describe("siteFit", () => {
  it.each([
    ["The Harbour Row", "harbour-row.co.uk"],
    ["Harbour Row", "uk.harbourrow.test"],
    ["HARBOUR ROW", "https://www.harbourrow.test/about"],
    ["Fennel", "fennel.test"],
    ["The Barn", "thebarn.test"],
    ["The Barn", "barn.test"],
    ["The Therapy Room", "therapyroom.test"],
    ["Café Olé", "cafeole.test"],
    ["Bo's Bakery", "bosbakery.test"],
    ["Müller Ventures", "mullerventures.test"],
    ["Müller Ventures", "mueller-ventures.test"],
    ["Søndergård Kapital", "sondergardkapital.test"],
    ["Søndergård Kapital", "soendergaardkapital.test"],
    ["Weiß Łódź", "weisslodz.test"],
    ["Tansy & Thyme", "tansyandthyme.test"],
    ["Plants@Home", "plantsathome.test"],
    // Each word as often as the name has it, and Ltd or LLP makes no difference.
    ["Go Go Pets Ltd", "gogopets.test"],
    ["HARBOUR ROW LLP", "https://www.harbourrow.test/about"],
  ])("%s is %s", (name, site) => expect(siteFit(name, site)).toBe(4));

  it.each([
    ["Harbour Row Capital", "harbourrow.test"],
    ["Northfield Valley Partners", "nvp.test"],
    ["Northern Growth Grants", "ngg-trust.test"],
    ["Royal Kiln of Leeds", "rkl.test"],
    ["Royal Kiln of Leeds", "rkol.test"],
    ["Fund for Small Shops", "smallshopfund.test"],
    ["Tansy & Thyme", "tansythyme.test"],
  ])("some of the words of %s, or its initials, are %s", (name, site) => expect(siteFit(name, site)).toBe(3));

  it.each([
    ["Harbour Row", "harbourrowcapital.test"],
    ["Harbour Row", "joinharbourrow.test"],
    ["Harbour Row", "harbour.test"],
    ["The Harbour Row", "theharbour.test"],
    ["42 Kilns", "42.test"],
  ])("%s is all in %s, or starts with it", (name, site) => expect(siteFit(name, site)).toBe(2));

  it.each([
    ["Harbour Row Capital", "harbourcap.test"],
    ["Quillon Example", "joinquillon.test"],
    // By its first two words, where the first is too short to say.
    ["Red Kite Ventures", "redkitevc.test"],
    ["The Red Kite Fund", "joinredkite.test"],
    ["University of Fennelby", "fennelby.ac.uk"],
    ["Quay Ventures", "qv.test"],
    // As the firm someone works at can be.
    ["Mark Example", "marketinghub.test"],
    ["Kim Sample", "sample.test"],
    ["Mark Lee", "lee.test"],
  ])("%s may be %s", (name, site) => expect(siteFit(name, site)).toBe(1));

  it.each([
    ["Jo Example", "harbourrow.test"],
    ["Yes", "harbourrow.test"],
    ["1042", "harbourrow.test"],
    ["Quayside", "harbourrow.test"],
    // Its ending says nothing, and neither does a short word that happens to be in a longer address.
    ["Com Example", "harbourrow.com"],
    ["Co", "harbourrow.co.uk"],
    ["Al Sample", "balsamhill.test"],
    ["Al Co", "falcon.test"],
    ["Jo Brown", "row.test"],
    ["Kim Row", "harbourrow.test"],
    ["Kiln Row Capital", "rowrow.test"],
    ["Kiln Row Capital", "rowrowcapital.test"],
    ["Go On Capital", "goonhill.test"],
    ["", "harbourrow.test"],
    ["The", "the.test"],
    ["株式会社", "harbourrow.test"],
    ["https://harbourrow.test", "harbourrow.test"],
    ["www.harbourrow.test", "harbourrow.test"],
    ["Harbour Row", "not a site"],
    ["Harbour Row", ""],
  ])("%s isn't %s", (name, site) => expect(siteFit(name, site)).toBe(0));

  it.each(["Jo Example (Harbour Row)", "Kim Sample - Harbour Row", "Kim Sample \u2013 Harbour Row", "Jo Example, Harbour Row", "Lee Tester @ Harbour Row", "Lee Tester at Harbour Row", "Jo Example / Harbour Row", "Jo Example | Harbour Row Capital"])(
    "never by what comes after a name, where a cell has someone and their firm: %s",
    (name) => expect(siteFit(name, "harbourrow.test")).toBe(0),
  );

  it.each([
    ["Harbour Row (formerly Quay Fund)", "harbourrow.test", 3],
    ["Harbour Row Capital - Harbour Row Fund II", "harbourrow.test", 3],
    ["Tester, Example & Co", "testerexample.test", 3],
    ["Fernhill, Inc.", "fernhillinc.test", 4],
    ["Example, Jo", "joexample.test", 3],
    ["Look at Me Studio", "lookatme.test", 3],
    ["(Harbour Row)", "harbourrow.test", 4],
  ])("still by a name that goes on after a comma, a bracket or the like, or starts with one: %s at %s", (name, site, fit) => expect(siteFit(name, site)).toBe(fit));

  it("reads a dash inside a name as part of it", () => expect(siteFit("Quill-Harbour", "harbour.test")).toBe(1));

  it("answers at once for a name of many short words", () => {
    const started = performance.now();
    expect(siteFit("a a a a a a a a a a b", `${"a".repeat(40)}c.test`)).toBe(0);
    expect(siteFit("b a aa aaa aaaa aaaaa aaaaaa aaaaaaa", `${"a".repeat(60)}c.test`)).toBe(0);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

const NOBODY = { first: null, last: null, full: null, email: null, handle: null };
/** A value beside harbourrow.test, unless told otherwise, with what else its row says. */
const cell = (value: string, says: Partial<NameCell> = {}) => ({ value, domain: "harbourrow.test", ...NOBODY, ...says });

describe("calledSo", () => {
  it.each([
    ["their whole name", cell("Jo Example", { full: "Jo Example" })],
    ["in another order and case", cell("EXAMPLE, Jo", { full: "Jo Example" })],
    ["the other way round with no comma", cell("Example Jo", { full: "Jo Example" })],
    ["with a middle name", cell("Jo Quinn Example", { first: "Jo", last: "Example" })],
    ["with no title, where theirs has one", cell("Jo Example", { full: "Dr Jo Example" })],
    ["with a letter for the first", cell("J. Example", { first: "Jo", last: "Example" })],
    ["with a letter for the middle", cell("Grace Hill", { full: "Grace A. Hill" })],
    ["with the long form of it", cell("Joanna Example", { full: "Jo Example" })],
    ["the short form", cell("Jo Example", { full: "Joanna Example" })],
    ["in another script", cell("山田 太郎", { full: "山田 太郎" })],
    ["in another script, with no space", cell("山田太郎", { first: "太郎", last: "山田" })],
    ["with one name under a full name's heading, and an email with both", cell("Rose Quill", { full: "Rose", email: "rose.quill@harbourrow.test" })],
    ["by an email with a letter for the first", cell("Jo Example", { email: "JExample@harbourrow.test" })],
    ["with a dot after it", cell("Jo Example", { email: "j.example@harbourrow.test" })],
    ["by an email with a letter for the last", cell("Jo Example", { email: "joe2@harbourrow.test" })],
    ["by an email the other way round", cell("Jo Example", { email: "examplej@mail.harbourrow.test" })],
    ["by an email with the first and the last of three", cell("Jo van der Example", { email: "joexample@harbourrow.test" })],
    ["by an email with more names than it", cell("Jo Example", { email: "jo.quinn.example@harbourrow.test" })],
    ["by an email, with the last name first", cell("Example, Jo", { email: "jexample@harbourrow.test" })],
    ["by an email that spells out its letters", cell("Jan Müller", { email: "j.mueller@harbourrow.test" })],
    ["by their LinkedIn", cell("Jo Example", { handle: "jo-example-4b12a7" })],
    ["with an apostrophe their email leaves out", cell("Jo O'Quinn", { email: "jo.t.oquinn@harbourrow.test" })],
  ])("is what the person on the row is called: %s", (_how, c) => expect(calledSo(c)).toBe(2));

  it.each([
    ["one word of their name", cell("Example", { full: "Jo Example" })],
    ["all of it after a title", cell("Dr Jo Quinn Example", { first: "Jo", last: "Example" })],
    ["all of it after another word: it may be their studio's", cell("Studio Jo Example", { full: "Jo Example" })],
    ["also when the firm is at it", cell("Fennel", { full: "Jo Fennel", email: "fennel@fennel.test", domain: "fennel.test" })],
    ["only a first name beside it", cell("Jo Example", { first: "Jo" })],
    ["and the last name first", cell("Example, Jo", { first: "Jo" })],
    ["only a last name beside it", cell("Jo Example", { last: "Example" })],
    ["one name under a full name's heading", cell("Grace Angels", { full: "Grace", domain: "graceangels.test" })],
    ["a firm of three words that begins with their first name", cell("Rose Garden Nursery", { first: "Rose" })],
    ["an email with one of its words", cell("Jo Example", { email: "jo@harbourrow.test" })],
    ["with another", cell("Jo Quinn Example", { email: "quinn@harbourrow.test" })],
    ["with one that is short for it", cell("Joanna Example", { email: "jo.e@harbourrow.test" })],
    ["with its initials", cell("Jo Example", { email: "je@harbourrow.test" })],
    ["with all of it, at another address: a shop's own can be that", cell("Fernhill Plants", { email: "fernhillplants@example.com" })],
    ["the firm's own mailbox", cell("Tansy Capital", { email: "tansy@tansy.test", domain: "tansy.test" })],
    ["a LinkedIn with one of its words", cell("Jo Example", { handle: "jo-4b12a7" })],
  ])("could be what they are called: %s", (_how, c) => expect(calledSo(c)).toBe(1));

  it.each([
    ["nobody on the row", cell("Jo Example")],
    ["the firm they work at", cell("Harbour Row", { full: "Jo Example", email: "jo@harbourrow.test", handle: "jo-example" })],
    ["a firm that goes on after their name", cell("Jo Example Joinery", { full: "Jo Example" })],
    ["a firm that begins with the letters of their first name", cell("Albion Capital", { first: "Al" })],
    ["one word that does", cell("The Joinery", { full: "Jo Thewlis" })],
    ["one word their name begins with", cell("The Barn", { full: "Barnaby Example" })],
    ["two last names, one of them theirs", cell("Tester Example", { first: "Kim", last: "Example" })],
    ["the same with an and between them", cell("Tester & Example", { first: "Kim", last: "Example" })],
    ["a firm that shares a word with its contact, who has a column for their name", cell("Quill Capital", { full: "Rose Quill", email: "rose.quill@quillcapital.test", handle: "rose-quill" })],
    ["the same, with a column for each of their names", cell("Quill Capital", { first: "Rose", last: "Quill", email: "quill@quill.test" })],
    ["the same, with a letter in the middle of theirs", cell("Grace Angels", { full: "Grace A. Hill" })],
    ["the same, with a word short for theirs", cell("Cooper & Co", { full: "Colin Cooper" })],
    ["an address anyone reads", cell("Tansy Hill", { email: "hello@harbourrow.test" })],
    ["one letter of an email", cell("Quillon Hill", { email: "q@harbourrow.test" })],
    ["what comes after a plus in an email", cell("Newhaven Kiln", { email: "hello+new@harbourrow.test" })],
    ["nothing with a letter or a number", cell("&", { full: "Jo Example" })],
  ])("isn't, so far as the row says: %s", (_how, c) => expect(calledSo(c)).toBe(0));
});

describe("firmNames", () => {
  const SITES: Readonly<Record<string, string>> = { "Harbour Row": "harbourrow.test", "Fennel Street": "fennelstreet.test", "Oak Lane": "oaklane.test", "Quay Ventures": "qv.test", "Lee Tester": "leetester.test" };
  /** A name on a row, beside its own address when it has one here, else beside one that isn't its. */
  const at = (row: number, value: string, says: Partial<NameCell> = {}): NameCell => ({ row, value, domain: SITES[value] ?? `birch${row}.test`, ...NOBODY, titled: false, unnamed: false, ...says });
  const column = (n: number, cells: NameCell[]) => ({ column: n, cells });
  const name = (n: number, cells: NameCell[]) => ({ column: n, plain: true, cells });
  const rows = (found: ReturnType<typeof firmNames>) => (found ? [...found.rows.keys()].sort((a, b) => a - b) : null);
  /** Each row, with the column its firm takes its name from. */
  const taken = (found: ReturnType<typeof firmNames>) => (found ? [...found.rows].map(([row, [first]]) => [row, first]).sort(([a], [b]) => a! - b!) : null);
  /** Someone is on the row whom nothing else names. */
  const UNNAMED = { unnamed: true };

  it("takes every name once more than half fit, and only the ones that are the address when fewer do", () => {
    for (const of of [column, name]) {
      expect(rows(firmNames([of(0, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "The Quiet Club")])]))).toEqual([2, 3, 4]);
      expect(rows(firmNames([of(0, [at(2, "Harbour Row"), at(3, "The Quiet Club")])]))).toEqual([2]);
      expect(rows(firmNames([of(0, [at(2, "The Quiet Club")])]))).toBeNull();
    }
    expect(firmNames([])).toBeNull();
    expect(firmNames([column(0, [])])).toBeNull();
  });

  it("never names one firm by a name that only may be its address", () => {
    expect(rows(firmNames([column(0, [at(2, "Quay Ventures"), at(3, "Fennel Street"), at(4, "Jo Example"), at(5, "Kim Sample")])]))).toEqual([3]);
    // Among most that fit, it is one of them.
    expect(rows(firmNames([column(0, [at(2, "Quay Ventures"), at(3, "Fennel Street"), at(4, "Jo Example")])]))).toEqual([2, 3, 4]);
  });

  it("takes only the address itself from a Name nothing else calls the person by, on a list of firms or not", () => {
    expect(rows(firmNames([name(0, [at(2, "Harbour Row", UNNAMED), at(3, "The Quiet Club", UNNAMED)])]))).toEqual([2]);
    expect(rows(firmNames([name(0, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "Oak Lane"), at(5, "Kim Sample", UNNAMED)])]))).toEqual([2, 3, 4]);
    // The address itself is all of it, or its first word, or has it inside.
    expect(rows(firmNames([name(0, [at(2, "Harbour Row Capital", { ...UNNAMED, domain: "harbour.test" }), at(3, "Harbour Row", { ...UNNAMED, domain: "joinharbourrow.test" }), at(4, "Harbour Row", { ...UNNAMED, domain: "harbourcap.test" })])]))).toEqual([2, 3]);
    // Under a heading that says it is a firm, theirs is one of them, unless a job title says it is a person.
    expect(rows(firmNames([column(0, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "Oak Lane"), at(5, "The Quiet Club", UNNAMED)])]))).toEqual([2, 3, 4, 5]);
    expect(rows(firmNames([column(0, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "Oak Lane"), at(5, "Kim Sample", { ...UNNAMED, titled: true })])]))).toEqual([2, 3, 4]);
  });

  it("counts a name that only may be the address for nothing when it could be someone's", () => {
    const works = (row: number) => at(row, "Mark Example", { domain: "marketinghub.test" });
    expect(rows(firmNames([column(0, [works(2), works(3), at(4, "The Quiet Club")])]))).toEqual([2, 3, 4]);
    expect(firmNames([column(0, [{ ...works(2), ...UNNAMED }, { ...works(3), ...UNNAMED }, at(4, "The Quiet Club")])])).toBeNull();
  });

  it("takes what a person is called only when the address is all of it", () => {
    const firms = [at(3, "Harbour Row", { full: "Jo Example" }), at(4, "Fennel Street", { full: "Kim Sample" })];
    const lee = (domain: string) => at(2, "Lee Tester", { full: "Lee Tester", domain });
    for (const of of [column, name]) {
      expect(rows(firmNames([of(0, [lee("leetester.test"), ...firms])]))).toEqual([2, 3, 4]);
      for (const domain of ["leetesterdesign.test", "lee.test", "larchcapital.test"]) expect(rows(firmNames([of(0, [lee(domain), ...firms])])), domain).toEqual([3, 4]);
    }
  });

  it("takes what could be theirs when the address has it or is its first word, and not with the rest", () => {
    const firms = [at(3, "Harbour Row"), at(4, "Fennel Street"), at(5, "Oak Lane")];
    const grace = (domain: string) => at(2, "Grace Angels", { full: "Grace", domain });
    for (const of of [column, name]) {
      for (const domain of ["graceangelsfund.test", "grace.test"]) expect(rows(firmNames([of(0, [grace(domain), ...firms])])), domain).toEqual([2, 3, 4, 5]);
      for (const domain of ["gracefulangels.test", "larchcapital.test"]) expect(rows(firmNames([of(0, [grace(domain), ...firms])])), domain).toEqual([3, 4, 5]);
    }
  });

  it("never takes an email address or a link, and still names the rest", () => {
    const some = (n: number, value: string) => at(n, value, { domain: "oaklane.test" });
    for (const value of ["kim@oaklane.test", "https://oaklane.test", "www.oaklane.test"]) expect(rows(firmNames([column(0, [at(2, "Harbour Row"), at(3, "Fennel Street"), some(4, value)])])), value).toEqual([2, 3]);
    // Each is one that doesn't fit.
    expect(rows(firmNames([column(0, [at(2, "Harbour Row"), at(3, "The Quiet Club"), some(4, "kim@oaklane.test")])]))).toEqual([2]);
  });

  it("takes one that says whose names it has when two are level, then one most of whose names fit, then the first given", () => {
    const one = [at(2, "Harbour Row")];
    const all = [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "Oak Lane")];
    // Each row has the columns that name its firm, the one it takes first.
    expect(firmNames([name(0, one), column(1, all)])).toEqual({ rows: new Map([[2, [1, 0]], [3, [1]], [4, [1]]]), examples: new Map([[1, "Harbour Row"]]), things: false });
    expect(firmNames([column(0, one), column(1, all)])).toEqual({ rows: new Map([[2, [0, 1]], [3, [1]], [4, [1]]]), examples: new Map([[0, "Harbour Row"], [1, "Fennel Street"]]), things: false });
    const few = [...one, at(3, "Kim Sample"), at(4, "Jo Example")];
    expect(taken(firmNames([column(0, few), column(1, all)]))).toEqual([[2, 1], [3, 1], [4, 1]]);
    // But of two Names, neither of which says whose, the first given.
    const harbour = (value: string) => at(2, value, { domain: "harbour.test" });
    for (const [of, first] of [[name, 0], [column, 1]] as const) expect(taken(firmNames([of(0, [harbour("Harbour Row"), ...few.slice(1)]), of(1, [harbour("Harbour Fund"), ...all.slice(1)])]))).toEqual([[2, first], [3, 1], [4, 1]]);
    expect(taken(firmNames([name(0, all), column(1, one)]))).toEqual([[2, 1], [3, 0], [4, 0]]);
    expect(taken(firmNames([name(0, all), column(1, all)]))).toEqual([[2, 1], [3, 1], [4, 1]]);
    expect(taken(firmNames([column(2, all), column(1, all)]))).toEqual([[2, 2], [3, 2], [4, 2]]);
    // Not a Name that could be someone's, when the other is as good.
    expect(taken(firmNames([name(0, [at(2, "Harbour Row", UNNAMED)]), column(1, one)]))).toEqual([[2, 1]]);
    // The example is a name that is the address.
    expect(firmNames([column(3, [at(2, "The Quiet Club"), at(3, "Quay Ventures"), at(4, "Oak Lane")])])?.examples).toEqual(new Map([[3, "Oak Lane"]]));
  });

  it("takes a name that is the whole address first, whichever column has more that fit or comes first", () => {
    const jobs = [at(2, "Harbour Row rebrand", { domain: "harbourrow.test" }), at(3, "Fennel Street", { domain: "fennelstreet.test" })];
    const clients = [at(2, "Harbour Row"), at(3, "Fennel Street Shops", { domain: "fennelstreet.test" })];
    const more = [...jobs, at(4, "Oak Lane"), at(5, "Lee Tester")];
    for (const columns of [[name(0, jobs), column(1, clients)], [column(0, jobs), column(1, clients)], [column(1, clients), column(0, jobs)], [name(0, more), column(1, clients)]]) {
      expect(taken(firmNames(columns))?.slice(0, 2)).toEqual([[2, 1], [3, 0]]);
    }
    // Not from a Name when most of them don't fit: Jo Example there may be the person who runs Jo Example Ventures.
    const investors = [at(2, "Harbour Row Capital", { domain: "harbourrow.test" }), at(3, "Fennel Street")];
    expect(taken(firmNames([name(0, [at(2, "Harbour Row"), at(3, "Kim Sample", { domain: "fennelstreet.test" })]), column(1, investors)]))).toEqual([[2, 1], [3, 1]]);
  });

  it("takes the one that fits its address better of two that say whose they are, whichever has more that fit", () => {
    const acorn = { domain: "acornkiln.test" };
    const supplier = column(0, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "Acorn Trading", acorn)]);
    const brand = column(1, [at(4, "Acorn Kiln Pots", acorn)]);
    for (const columns of [[supplier, brand], [brand, supplier]]) expect(taken(firmNames(columns))).toEqual([[2, 0], [3, 0], [4, 1]]);
  });

  it("takes a row's name from another column when that one is the address and this one isn't, or is empty", () => {
    const most = column(0, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "Oak Lane"), at(5, "Jo Example", { domain: "tansykiln.test" }), at(6, "Mark Example", { domain: "marketinghub.test" }), at(8, "Kim Sample")]);
    const some = column(1, [at(5, "Tansy Kiln", { domain: "tansykiln.test" }), at(6, "Marketing Hub", { domain: "marketinghub.test" }), at(7, "Elm Yard", { domain: "elmyard.test" }), at(8, "The Quiet Club"), at(9, "The Weavers"), at(10, "The Potters"), at(11, "The Joiners")]);
    for (const columns of [[most, some], [some, most]]) {
      const found = firmNames(columns)!;
      expect(taken(found)).toEqual([[2, 0], [3, 0], [4, 0], [5, 1], [6, 1], [7, 1], [8, 0]]);
      expect(found.examples).toEqual(new Map([[0, "Harbour Row"], [1, "Tansy Kiln"]]));
    }
  });

  it("takes the name that is the address when a firm's rows say two things, whichever comes first", () => {
    const list = [at(2, "Jo Example", { domain: "harbourrow.test" }), at(3, "Harbour Row"), at(4, "Fennel Street"), at(5, "Oak Lane"), at(6, "The Quiet Club", { domain: "oaklane.test" }), at(7, "The Weavers"), at(8, "Harbour Row")];
    expect(rows(firmNames([column(0, list)]))).toEqual([3, 4, 5, 7, 8]);
  });

  it("takes the surer name when a firm's rows say two things, and neither is the whole address", () => {
    const harbour = { domain: "harbourrow.test" };
    const list = [at(2, "The Quiet Club", harbour), at(3, "Harbour Row Capital", harbour), at(4, "Fennel Street"), at(5, "Oak Lane")];
    expect(rows(firmNames([column(0, list)]))).toEqual([3, 4, 5]);
  });

  it("keeps each of a firm's names that is like its address, so the first row's counts, but a thing's only where no other heading names one", () => {
    const harbour = { domain: "harbourrow.test" };
    const own = [at(2, "Harbour Row Capital", harbour), at(3, "Harbour Row"), at(4, "Harbour Growth", harbour)];
    expect(rows(firmNames([column(0, own)]))).toEqual([2, 3, 4]);
    // A Name is a firm's like any other on a list where nothing says whose each is, and may be a campaign's on one that does.
    expect(rows(firmNames([name(0, own)]))).toEqual([2, 3, 4]);
    const client = column(1, [at(3, "Harbour Row"), at(5, "Oak Lane")]);
    expect(taken(firmNames([name(0, own), client]))).toEqual([[3, 1], [5, 1]]);
    expect(taken(firmNames([name(0, [at(2, "Harbour Row")]), column(1, [at(3, "Harbour Row Fund II", harbour)])]))).toEqual([[2, 0], [3, 1]]);
  });

  it("takes the one more like its address when a firm's rows say two things, and neither is surely it", () => {
    const cap = { domain: "harbourcap.test" };
    const list = [at(2, "Jo Example", cap), at(3, "Harbour Row Capital", cap), at(4, "Fennel Street"), at(5, "Oak Lane")];
    expect(rows(firmNames([column(0, list)]))).toEqual([3, 4, 5]);
    expect(rows(firmNames([name(0, list)]))).toEqual([3, 4, 5]);
  });

  it("counts how many of a column's names fit on every row, also where a Company column names the firm", () => {
    // Two angels at their own sites, and one at a firm's.
    const angels = [at(2, "Jo Quill", { domain: "joquill.test" }), at(3, "Kim Sample", { domain: "kimsample.test" }), at(4, "Lee Tester", { domain: "fernandco.test" })];
    const partners = [at(5, "Pat Example", { domain: "harbourrow.test" }), at(6, "Robin Demo", { domain: "oaklane.test" })];
    expect(rows(firmNames([column(0, angels)]))).toEqual([2, 3, 4]);
    expect(rows(firmNames([{ ...column(0, angels), done: partners }]))).toEqual([2, 3]);
    const firms = [at(5, "Harbour Row Capital", { domain: "harbourrow.test" }), at(6, "Oak Lane")];
    expect(rows(firmNames([{ ...column(0, [at(4, "The Quiet Club", { domain: "tqc.example" })]), done: firms }]))).toEqual([4]);
  });

  it("names the firm of someone with no web address on their row once most of the column fits", () => {
    const list = [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "Oak Lane", { domain: null, email: "jo@example.com", ...UNNAMED })];
    expect(rows(firmNames([column(0, list)]))).toEqual([2, 3, 4]);
    expect(rows(firmNames([name(0, list)]))).toEqual([2, 3]);
  });

  it("takes a name that isn't the address from a column that says whose it is before one that only says Name", () => {
    const names = name(0, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "Oak Lane"), at(5, "Kim Sample")]);
    const investor = column(1, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(5, "The Quiet Club")]);
    expect(taken(firmNames([names, investor]))).toEqual([[2, 1], [3, 1], [4, 0], [5, 1]]);
    // Nor from Name when that only may be the address.
    const launch = { domain: "harbourcap.test" };
    expect(taken(firmNames([name(0, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(5, "Harbour launch", launch)]), column(1, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(5, "The Quiet Club", launch)])]))).toEqual([[2, 1], [3, 1], [5, 1]]);
    // Not when most of that column's don't fit: it isn't the firms' names.
    expect(taken(firmNames([names, column(1, [at(2, "Quayside"), at(3, "Millpond"), at(5, "The Quiet Club")])]))).toEqual([[2, 0], [3, 0], [4, 0], [5, 0]]);
  });

  it.each([
    ["fennelby.test", "Fennelby open day", "University of Fennelby"],
    ["tansytea.test", "Tansy mint tea", "Tansy"],
    ["qv.test", "QV annual report", "Quay Ventures"],
  ])("takes it from that column however much more of %s a campaign has: %s, %s", (domain, campaign, client) => {
    const whose = column(1, [at(2, client, { domain })]);
    const things = name(0, [at(2, campaign, { domain })]);
    for (const columns of [[things, whose], [whose, things]]) expect(firmNames(columns)?.rows).toEqual(new Map([[2, [1, 0]]]));
  });

  it("takes a Name that is the whole address before it, unless that could be someone's", () => {
    const fund = column(1, [at(2, "Harbour Row Fund II", { domain: "harbourrow.test" })]);
    expect(taken(firmNames([name(0, [at(2, "Harbour Row")]), fund]))).toEqual([[2, 0]]);
    expect(taken(firmNames([name(0, [at(2, "Harbour Row", UNNAMED)]), fund]))).toEqual([[2, 1]]);
    // Nor where it is the only one of them that is like its address.
    const grants = [at(2, "Harbour Row"), at(3, "Seed grants", { domain: "fennelstreet.test" }), at(4, "Small awards", { domain: "oaklane.test" })];
    const funders = column(1, [at(2, "Harbour Row Trust", { domain: "harbourrow.test" }), at(3, "Fennel Street"), at(4, "Oak Lane")]);
    expect(taken(firmNames([name(0, grants), funders]))).toEqual([[2, 1], [3, 1], [4, 1]]);
  });

  describe("beside a campaign, a grant or a product under Name", () => {
    const things = name(0, [at(2, "Quill spring sale", { domain: "quill.test" }), at(3, "Cobble Gate offer"), at(4, "Quay launch", { domain: "quay.test" })]);
    const beside = (...values: string[]) => firmNames([things, column(1, values.flatMap((v, i) => (v ? [at(i + 2, v, { domain: things.cells[i]!.domain })] : [])))])?.rows;

    it("names no firm after one where the list says whose they are, though not whose this is", () => {
      // Most have a name beside them that is like the address, or like theirs.
      expect(beside("Quill", "Cobble Gate Trust", "Slate Trading Ltd")).toEqual(new Map([[2, [1, 0]], [3, [null, 0]], [4, [null, 0]]]));
      // One with nothing beside it names its firm when it is like the address.
      expect(beside("Quill", "Cobble Gate Trust")).toEqual(new Map([[2, [1, 0]], [3, [null, 0]], [4, [0]]]));
      expect(beside("Quill", "", "Quay")).toEqual(new Map([[2, [1, 0]], [3, [null, 0]], [4, [1, 0]]]));
    });

    it("names them all where the heading beside it says something else", () => {
      for (const values of [["Yes", "No", "Yes"], ["Millpond", "Slate Trading Ltd", "Millpond"], ["Quill spring sale", "Cobble Gate offer", "Quay launch"]]) {
        expect([...(beside(...values) ?? [])].map(([row, by]) => [row, by.at(-1)]).sort(), values[0]).toEqual([[2, 0], [3, 0], [4, 0]]);
      }
      // But for one that isn't like its address, with a name like its own beside it.
      expect(beside("Millpond", "Cobble Gate Trust", "Slate Trading Ltd")).toEqual(new Map([[2, [0]], [3, [null, 0]], [4, [0]]]));
    });

    it("names no firm after one a little like its address, beside a client that is too, where most clients aren't", () => {
      const names = name(0, [at(2, "Heron rebrand", { domain: "heroncap.test" }), at(3, "Website refresh", { domain: "qx9.test" }), at(4, "Oak Lane menu", { domain: "oaklane.test" })]);
      const clients = column(1, [at(2, "Heron Capital", { domain: "heroncap.test" }), at(3, "The Quiet Club", { domain: "qx9.test" })]);
      expect(firmNames([names, clients])?.rows).toEqual(new Map([[2, [null, 0]], [3, [null, 0]], [4, [0]]]));
    });

    it("names a firm by a Name like its address where few have a client beside them", () => {
      const names = name(0, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "Oak Lane menu", { domain: "oaklane.test" })]);
      const clients = column(1, [at(2, "Yes"), at(3, "No"), at(4, "Oak Tester", { domain: "oaklane.test", full: "Oak Tester" })]);
      expect(firmNames([names, clients])?.rows).toEqual(new Map([[2, [0]], [3, [0]], [4, [0]]]));
    });

    it("names a firm by its Name where the heading beside the others only repeats theirs", () => {
      const firms = name(0, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "The Quiet Club")]);
      expect(firmNames([firms, column(1, [at(2, "Harbour Row"), at(3, "Fennel Street")])])?.rows).toEqual(new Map([[2, [1, 0]], [3, [1, 0]], [4, [0]]]));
      // Ltd makes no difference.
      expect(firmNames([firms, column(1, [at(2, "Harbour Row Ltd"), at(3, "Fennel Street")])])?.rows.get(4)).toEqual([0]);
    });

    it("names no firm after one where the others' clients are like their addresses, and its own is a person", () => {
      const sales = name(0, [at(2, "Spring sale", { domain: "harbourrow.test" }), at(3, "Summer sale", { domain: "fennelstreet.test" }), at(4, "Oak Lane menu", { domain: "oaklane.test" })]);
      const clients = column(1, [at(2, "Harbour Row"), at(3, "Fennel Street"), at(4, "Jo Example", { domain: "oaklane.test", full: "Jo Example" })]);
      expect(firmNames([sales, clients])?.rows).toEqual(new Map([[2, [1]], [3, [1]], [4, [null, 0]]]));
    });

    it.each([
      ["Quill spring sale", "quillspring.test", "Studio Quill"],
      ["Spring Elm sale", "springelm.test", "Elm Kiln"],
      ["Elms spring sale", "elmsspring.test", "Elm Kiln"],
    ])("names no firm after one with an address of its own, by a word it has of its client's: %s, %s, %s", (sale, domain, client) => {
      const [things, whose] = [name(0, [at(2, sale, { domain })]), column(1, [at(2, client, { domain })])];
      expect(firmNames([things])?.rows).toEqual(new Map([[2, [0]]]));
      expect(firmNames([things, whose])?.rows).toEqual(new Map([[2, [null, 0]]]));
    });

    it("names a firm on several rows after the client on one of them, not the campaign on another", () => {
      const site = { domain: "oaklane.test" };
      const campaigns = name(0, [at(2, "Oak Lane rebrand", site), at(3, "Oak Lane spring", site)]);
      expect(firmNames([campaigns, column(1, [at(3, "Oak Lane Ltd", site)])])?.rows).toEqual(new Map([[3, [1, 0]]]));
    });
  });
});
