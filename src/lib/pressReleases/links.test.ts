import { describe, expect, it } from "vitest";
import { eachAddress, eachLink, gapsIn, plainAddress, siteOf, withoutAddresses } from "./links";

/** Where each address in a release starts and stops. Every site and person here is made up. */

const marked = (text: string) => eachAddress(text, (address) => `{${address}}`);

describe("an address", () => {
  it("is found whole, bare or to write to, and ends where it does", () => {
    expect(marked("Book at https://wrenfold.example/van, or www.wrenfold.example. Ask press@wrenfold.example!")).toBe("Book at {https://wrenfold.example/van}, or {www.wrenfold.example}. Ask {press@wrenfold.example}!");
    expect(marked("(see wrenfold.example/van) and “wrenfold.example”, ‘wrenfold.example’")).toBe("(see {wrenfold.example/van}) and “{wrenfold.example}”, ‘{wrenfold.example}’");
    expect(marked("https://en.wrenfold.example/Van_(bike) and https://wrenfold.example/?stop=3&day=2#map.")).toBe("{https://en.wrenfold.example/Van_(bike)} and {https://wrenfold.example/?stop=3&day=2#map}.");
    expect(marked("HTTPS://WRENFOLD.EXAMPLE/VAN, WRENFOLD.EXAMPLE or Wrenfold.example:8080/van")).toBe("{HTTPS://WRENFOLD.EXAMPLE/VAN}, {WRENFOLD.EXAMPLE} or {Wrenfold.example:8080/van}");
  });

  it("may have any ending", () => {
    for (const site of ["cykelbussen.se", "velo.ch", "radladen-müller.at", "fiets.be", "cykel.dk", "rowery.pl", "jitensha.jp", "wrenfold.london", "wrenfold.com.br", "wrenfold.co.uk/van", "ftp.wrenfold.bike"]) expect(marked(`Se ${site}.`), site).toBe(`Se {${site}}.`);
  });

  it("stops at what it stands between, and where the next word follows straight on", () => {
    expect(marked("<https://wrenfold.example> | https://wrenfold.example/a|b | `wrenfold.example`")).toBe("<{https://wrenfold.example}> | {https://wrenfold.example/a}|b | `{wrenfold.example}`");
    expect(marked('<a href="https://wrenfold.example/van">Van</a>')).toBe('<a href="{https://wrenfold.example/van}">Van</a>');
    expect(marked("[wrenfold.example/van](https://wrenfold.example/van)")).toBe("[{wrenfold.example/van}]({https://wrenfold.example/van})");
    expect(marked("https://wrenfold.example/vanで予約。詳細はwrenfold.exampleへ。**wrenfold.example**")).toBe("{https://wrenfold.example/van}で予約。詳細は{wrenfold.example}へ。**{wrenfold.example}**");
    expect(marked("メールはpress@wrenfold.exampleへ。")).toBe("メールは{press@wrenfold.example}へ。");
    expect(marked("https://a.example/1,https://b.example/2")).toBe("{https://a.example/1},{https://b.example/2}");
    expect(marked("https://a.example,".repeat(5000))).toBe("{https://a.example},".repeat(5000));
  });

  it("isn't a number, a day, a shortening, a file of code or two sentences", () => {
    for (const plain of ["At 9.30am for £3.50, or 3.5kg.", "Am 3.februar, z.B. um 9.30 Uhr.", "It is e.g. a van, i.e. 3 p.m. today.", "Built on Node.js and vue.js.", "It left Hexley.The van is red.", "No address at all."]) expect(marked(plain), plain).toBe(plain);
  });

  it("is taken out of what a text says, and the words on it aren't", () => {
    expect(withoutAddresses("See [the 12 stops](https://wrenfold.example/12) or wrenfold.example/24.")).toBe("See the 12 stops or  .");
  });

  it("is the same one without its https, its www and its last slash", () => {
    for (const address of ["https://www.Wrenfold.example/", "http://wrenfold.example", "WRENFOLD.EXAMPLE"]) expect(plainAddress(address), address).toBe("wrenfold.example");
    for (const address of ["https://www.wrenfold.example/van/7", "wrenfold.example?stop=3", "wrenfold.example#map", "wrenfold.example:8080"]) expect(siteOf(address), address).toBe("wrenfold.example");
  });
});

describe("a link", () => {
  it("is its words and its address, and a plain address is both", () => {
    const shown = (text: string) => eachLink(text, (on, to) => `<${on}=${to}>`, (words) => words.toUpperCase());
    expect(shown("See [the map](https://maps.example/a_(b)) or https://wrenfold.example/van.")).toBe("SEE <the map=https://maps.example/a_(b)> OR <https://wrenfold.example/van=https://wrenfold.example/van>.");
    expect(shown("No link.")).toBe("NO LINK.");
  });

  it("is never a gap to fill in", () => {
    expect(gapsIn("See [the map](https://maps.example). It costs [Add the price], [soon].")).toEqual(["[Add the price]", "[soon]"]);
  });
});
