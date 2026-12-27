import { describe, expect, it } from "vitest";
import { canBeTheirFirm } from "./theirFirm";

const teal = { name: "Teal Ventures", domain: "tealventures.example" };
const named = (name: string | null, domain = "elsewhere.example") => ({ name, domain });

describe("whether the company someone is linked to can be the firm their Firm names", () => {
  it.each([
    ["Northlight Partners", teal],
    ["Independent", teal],
    ["Moss Partners", named("The Larch Fund", "larch.example")],
    // Firms named with nothing but words any firm can have.
    ["Growth Capital Partners", teal],
    ["Northlight", named("The Seed Fund", "seedfund.example")],
    // What two firms' names share is an ending, a fund's number, a place or a web address's ending.
    ["Northlight Ventures", teal],
    ["Northlight Limited", named("Teal Ventures Limited", "tealventures.co.uk")],
    ["Northlight Capital GmbH", named("Teal Ventures GmbH", "tealventures.de")],
    ["Northlight Fund II", named("Teal Fund II")],
    ["Northlight (UK)", named("Teal Ventures UK", "tealventures.co.uk")],
    ["northlight.com", named("Teal Ventures", "tealventures.com")],
    // Or one word of several, or a piece of a word.
    ["First Larch Capital", named("First Moss Capital")],
    ["Teal River Bank", teal],
    ["Fin Capital", named("Finch Capital", "finchcapital.example")],
    ["The Rise Fund", named("New Enterprise House")],
    ["Growth Partners", named("Capital Group")],
    // Two letters or fewer, which are many firms'.
    ["TV Capital", teal],
    ["J Fund", named("Jump Capital")],
    ["M Ventures", named("M13")],
    // Another script, where the names or the web address can still be compared.
    ["山田ファンド", named("鈴木ファンド")],
    ["Northlight Partners", named("山田ファンド", "yamada.example")],
  ])("%s is another firm", (firm, company) => {
    expect(canBeTheirFirm(firm, company)).toBe(false);
  });

  it.each([
    ["Teal Ventures", teal],
    ["teal vc", teal],
    ["Téal Ventures LLP", teal],
    ["TealVentures", teal],
    ["TealVC", teal],
    ["Teal", teal],
    ["Teal Ventures (London)", teal],
    ["Teal Fund III", teal],
    ["Müller Ventures", named("Mueller Ventures")],
    ["Growth Capital Partners AG", named("Growth Capital Partners")],
    // One letter or number, written on its own or not.
    ["J Fund", named("JFund")],
    ["4VC", named("4 VC")],
    // The list's name for it, where Companies has another: the web address says so.
    ["Teal Ventures", named("TV Management", "teal-ventures.co.uk")],
    // Initials, whichever of the two is written short, with or without an ending or small words.
    ["LRP", named("Larch River Partners LLP")],
    ["LRP Capital", named("The Larch River Partners")],
    ["Larch River Partners", named("LRP", "lrp.example")],
    ["M&F", named("Moss and Fern Capital")],
    ["TV", teal],
    ["9xb", named("Ninefold Bank", "9xb.example")],
    ["山田ファンド", named("山田ファンド株式会社")],
    ["山田ファンド", named("株式会社山田ファンド")],
    ["Yamada Fund", named("山田ファンド", "yamada.example")],
  ])("%s can be the same firm", (firm, company) => {
    expect(canBeTheirFirm(firm, company)).toBe(true);
  });

  it("goes by the web address when the company has no name", () => {
    expect(canBeTheirFirm("Teal VC", { name: null, domain: teal.domain })).toBe(true);
    expect(canBeTheirFirm("Northlight Partners", { name: null, domain: teal.domain })).toBe(false);
  });

  it("can't tell with no firm named, a name in another script, or a company with neither name nor address", () => {
    for (const firm of [null, undefined, "", "-", "N/A", "TBC", "Unknown", "The Fund", "山田ファンド"]) expect(canBeTheirFirm(firm, teal), String(firm)).toBe(true);
    expect(canBeTheirFirm("Northlight Partners", { name: null, domain: null })).toBe(true);
  });

  it("answers at once when Firm holds a long note", () => {
    const started = performance.now();
    canBeTheirFirm(`Teal${"as".repeat(990)}!q`, teal);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
