import { describe, expect, it } from "vitest";
import { docToMarkdown } from "@/lib/developers/markdown";
import { HELP_BODIES } from "@/components/help/bodies";
import { addFieldWarning, MATCH_WORDS, matchField, meaningOf } from "@/lib/audience/fieldMatch";
import { LINKEDIN_WORDS } from "@/lib/audience/linkedin";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { FIRM_NAME_HEADERS, headerKey, isFirmNameHeader, isPersonOnlyHeader, saysNothing, STANDARD_COLUMNS, STANDARD_HEADERS, STANDARD_WORDS } from "@/lib/crm/paste/columns";
import { calledSo, siteFit } from "@/lib/crm/paste/firmName";
import { planColumns } from "@/lib/crm/paste/keep";
import { parseSheet } from "@/lib/crm/paste/parse";
import type { RecordField } from "@/lib/types/recordField";
import { createNewWords, existingFieldWords, INVESTOR_LIST_HEADERS, KEEP_NO_CONTACT, KEEP_REPEATED, PASTE_KEEP_WORDS, PASTE_MESSAGES, PASTE_WORDS } from "@/lib/crm/paste/words";

/** The help pages with Paste keeps everything on (PASTE_KEEP_ALL_ENABLED) say what the screens say. */

const md = (slug: string, pasteKeepAll: boolean, more: { pasteColumnCheck?: boolean } = {}) =>
  docToMarkdown(HELP_BODIES[slug]!({ people: true, fields: true, fieldFilters: true, addPerson: true, vizzyPaste: false, pasteKeepAll, ...more }), "https://app.example.com");

/** What becomes of a list's columns, beside fields with these names, of words unless it says so. */
function itemsOf(text: string, has: { person?: string[]; company?: string[] } = {}, type: "text" | "number" = "text") {
  const sheet = parseSheet(text, { wide: true });
  if (!sheet.ok) throw new Error(sheet.error);
  const fields = (object: "person" | "company") => (has[object] ?? []).map((label, i) => ({ key: `fld_${object.slice(0, 4)}${String(i).padStart(8, "0")}`, label, type, object, archivedAt: null, createdAt: "2026-01-01T00:00:00.000Z", createdBy: "usr_1" }) as unknown as RecordField);
  return planColumns(sheet.sheet, { person: fields("person"), company: fields("company") }, { check: true }).items;
}

describe("help with every pasted column kept", () => {
  it("paste-a-list explains where each column goes, LinkedIn people and the look-alike check", () => {
    const on = md("paste-a-list", true);
    for (const w of [
      "Every column kept",
      PASTE_KEEP_WORDS.whereTitle,
      PASTE_KEEP_WORDS.yourField,
      existingFieldWords("Warm intro"),
      createNewWords("Intro"),
      LINKEDIN_WORDS.only,
      LINKEDIN_WORDS.onlyNote,
      KEEP_NO_CONTACT,
      KEEP_REPEATED,
      PASTE_MESSAGES.fields_full,
      PASTE_MESSAGES.options_full,
    ]) {
      expect(on).toContain(w);
    }
    // The example is one it asks about.
    expect(matchField({ label: "Intro", type: "text" }, [{ key: "fld_00000000warm", label: "Warm intro", type: "text", object: "company", archivedAt: null, createdAt: "2026-01-01T00:00:00.000Z", createdBy: "usr_1" }]).kind).toBe("close");
    expect(on).not.toContain("the LinkedIn columns are never kept");
    const off = md("paste-a-list", false);
    expect(off).not.toContain("Every column kept");
    expect(off).toContain("the LinkedIn columns are never kept");
  });

  it("paste-a-list names every header that can be a firm's name, and when each is", () => {
    const on = md("paste-a-list", true);
    const row = on.split("\n").find((l) => l.includes("when it fits the web addresses"))!;
    for (const h of FIRM_NAME_HEADERS.slice(1)) expect(row).toContain(h);
    // Name is the first, and has a rule of its own.
    expect(FIRM_NAME_HEADERS[0]).toBe("Name");
    expect(on).toContain("or under Name on a row with someone to reach whom no other column names");
    expect(on).toContain("A dash, N/A, None, Unknown or TBC is nobody's name and no firm's, and no email, phone or web address either");
    for (const none of ["-", "\u2014", "N/A", "None", "Unknown", "TBC"]) expect([none, saysNothing(none)]).toEqual([none, true]);
    // The examples are ones.
    expect(on).toContain("as Fernhill Plants fits fernhillplants.example and fernhill.example");
    expect(["fernhillplants.example", "fernhill.example"].map((site) => siteFit("Fernhill Plants", site))).toEqual([4, 2]);
    expect(on).toContain("only when the web address is that name, such as joexample.example for Jo Example");
    expect(calledSo({ value: "Jo Example", full: "Jo Example", first: null, last: null, email: null, handle: null, domain: "joexample.example" })).toBe(2);
    expect(siteFit("Jo Example", "joexample.example")).toBe(4);
    // On a list of campaigns the firm is the Client, and the campaign's Name shows under Left out.
    expect(on).toContain("a list of campaigns with a Name and a Client takes the Client");
    expect(on).toContain("each row takes a name that is its whole web address");
    expect(on).toContain(`When that goes for every row, the column shows under **${PASTE_WORDS.columnsLeft}**`);
    const campaigns = parseSheet("Name,Client,Website\nSpring launch,Harbour Row,harbourrow.test\nOak Lane rebrand,Oak Lane,oaklane.test");
    if (!campaigns.ok) throw new Error(campaigns.error);
    const plan = planColumns(campaigns.sheet, { person: [], company: [] }, { check: true });
    expect([plan.left, Object.fromEntries(plan.read.map((r) => [r.header, r.as])), plan.namesLeft]).toEqual([["Name"], { Client: STANDARD_WORDS.company_name, Website: STANDARD_WORDS.website }, undefined]);
    // The older reader has none of this.
    expect(md("paste-a-list", false)).not.toContain("when it fits the web addresses");
  });

  it("paste-a-list says whose a place and a title are", () => {
    const on = md("paste-a-list", true);
    expect(on).toContain(`marked **${PASTE_KEEP_WORDS.rowsPeople}** and **${PASTE_KEEP_WORDS.rowsFirms}**`);
    expect(on).toContain(PASTE_KEEP_WORDS.nobodyToKeep);
    expect(on).toContain("two or more of them become one field, Location");
    expect(on).toContain("each has a field of its own on Companies");
    // Company City beside City: all of them are the person's, as the page says, and the firm keeps its own.
    expect(on).toContain("such as Company City beside City, or HQ beside Location, all of them only say where the person is");
    for (const [header, own] of [["City,Country,Company City", "Company City"], ["Location,HQ", "HQ"]] as const) {
      const sheet = parseSheet(`Firm,Email,Website,${header}\nHarbour Row,jo@harbourrow.test,harbourrow.test,Leeds,Oslo,York\nOak Lane,,oaklane.test,Bath,Rome,Hull`);
      if (!sheet.ok) throw new Error(sheet.error);
      expect(planColumns(sheet.sheet, { person: [], company: [] }, { check: true }).items.filter((i) => i.object === "company").map((i) => i.label)).toEqual([own]);
    }
    expect(on).toContain("First Name, Last Name, Contact Name, Title, Job Title, Role and Position are about a person, so nothing under them is kept on a firm.");
    // The first three are read as the person's name, and none of them could be the firm's.
    for (const h of ["First Name", "Last Name", "Contact Name"]) expect([h, isFirmNameHeader(h), (["first_name", "last_name", "full_name"] as const).some((c) => STANDARD_HEADERS[c].map(headerKey).includes(headerKey(h)))]).toEqual([h, false, true]);
    // The rest are all the headers about a person that are neither a name nor a place.
    const names = new Set(STANDARD_COLUMNS.flatMap((c) => STANDARD_HEADERS[c].map(headerKey)));
    for (const h of ["Title", "Job Title", "Role", "Position"]) expect([h, isPersonOnlyHeader(h), names.has(headerKey(h))]).toEqual([h, true, false]);
    // What the older reader does with a firm's place is said only while it reads the list.
    const older = "A firm row never fills a field from a column headed";
    expect(on).not.toContain(older);
    expect(md("paste-a-list", false)).toContain(older);
  });

  it("paste-a-list says what a new field is called, and which columns start at one beside a field of yours", () => {
    const on = md("paste-a-list", true, { pasteColumnCheck: true });
    expect(on).toContain("a person's takes those names only when the board can use it. Stage is then a select, however few rows there are, with up to 12 choices of up to 40 letters. With more or longer ones, or with rounds in it, such as Seed or Growth, its type goes after its name. So does a Cheque's, unless it holds only plain numbers.");
    const made = (header: string, values: string[]) => itemsOf([`Email,${header}`, ...values.map((v, i) => `jo${i}@example.com,${v}`)].join("\n")).map((i) => [i.label, i.type]);
    const steps = (n: number) => Array.from({ length: n }, (_, i) => `Step ${"abcdefghijklm"[i]}`);
    for (const values of [["Lead", "Customer"], steps(12), ["x".repeat(40)]]) expect(made("Stage", values)).toEqual([["Stage", "select"]]);
    for (const values of [["Seed", "Series A"], ["Growth", "Early"], steps(13), ["x".repeat(41)]]) expect(made("Stage", values)).toEqual([["Stage (text)", "text"]]);
    expect([made("Cheque", ["25000", "50000"]), made("Cheque", ["£25k", "50000"])]).toEqual([[["Cheque", "number"]], [["Cheque (text)", "text"]]]);
    expect(on).toContain("Two columns with one name share a field, unless a row says two things in them and you have a field for each, or they have few values in common and one has at least 3, such as a firm's Status and its contact's: then each has a field of its own, the second with its type after its name. A person's Stage and Stages, or Cheque and Cheques, do as soon as they have no value in common. When they share one and differ on a row, the first is kept and the sheet counts the rest. So does a second Title or Role, or a person's column beside a second Email, as it is about someone else.");
    const statuses = (n: number) => itemsOf(["Website,Status,Status", ...Array.from({ length: 4 }, (_, i) => `site${i}.test,${["Open", "Shut", "Held"][i % n]},${["Asked", "Met", "Lost"][i % n]}`)].join("\n"));
    expect([2, 3].map((n) => statuses(n).map((i) => i.headers.length))).toEqual([[2], [1, 1]]);
    expect(itemsOf("Email,Status,Status,Email\njo@example.com,Asked,Open,ann@example.com\nkim@example.com,Met,Shut,bo@example.com\nlee@example.com,Lost,Held,cy@example.com").map((i) => i.headers.length)).toEqual([2]);
    expect(on).toContain("One that says something else fills nothing: a colleague at the same email address, say, or another fund, branch or campaign at the same web address. Ltd or LLP after a name makes no difference. When a firm's rows call it different names, the first counts. Under a heading such as Investor, Supplier or Name, that is the first one like its web address. Where the first row leaves the name open, a later one counts only when it is more like the address. What a firm's first row says stays the firm's.");
    expect(on).toContain("Your board's own fields are only ever filled by a column of exactly their name: Stage by Stage, and Tier by Tier or Investor Tier. When Set up for raising took a number field of yours as its Cheque, that one still takes other names for a cheque, such as Cheque size or Ticket size.");
    // The two lists of when a question starts at a new field.
    const start = (header: string, label: string) => itemsOf(`Company,Website,${header}\nHarbour Row,harbourrow.test,Norway`, { company: [label] }).map((i) => [i.kind, i.defaultUse]);
    expect(on).toContain("such as Country (where it is), Countries (where it works) and Billing Country");
    for (const [a, b] of [["Country", "Countries"], ["Country", "Billing Country"], ["Billing Country", "Countries"]] as const) expect([a, b, start(a, b), start(b, a)]).toEqual([a, b, [["ask", "new"]], [["ask", "new"]]]);
    expect(on).toContain("one is where a firm is with you, such as Deal stage, and the other the rounds it backs, such as Investment stage, or yours is for rounds and most of the column isn't, such as Investment thesis or Minimum investment");
    expect([start("Deal stage", "Investment stage"), start("Investment stage", "Deal stage")]).toEqual([[["ask", "new"]], [["ask", "new"]]]);
    expect(start("Investment thesis", "Investment stage")).toEqual([["ask", "new"]]);
    expect(on).toContain("one is the first of something and the other the last, or one is how many investments and the other how much, such as Deals and Deal value");
    expect(on).toContain("When several only share a word with it, not counting general ones such as size, date or last, it is asked about the first on your list.");
    expect(start("Grant size", "Team size")).toEqual([["new", undefined]]);
    expect(on).toContain("it, or an earlier field that shares a word too, can't hold most of the values, such as a number field for names");
    expect(on).toContain("the column says how many and yours is one of them, such as Number of partners and Partner, or a place, such as Locations in numbers and Office location");
    const counted = (header: string, label: string, type: "text" | "number") => itemsOf(`Company,Website,${header}\nHarbour Row,harbourrow.test,12`, { company: [label] }, type).map((i) => [i.kind, i.defaultUse === "new"]);
    expect([counted("First deal", "Last deal", "number"), counted("Deals", "Deal value", "number"), counted("Minimum investment", "Investment stage", "text"), counted("Number of partners", "Partner", "text"), counted("Locations", "Office location", "text")]).toEqual(Array(5).fill([["ask", true]]));
    expect(on).toContain("means the same but for its unit (AUM and Fund Size ($M))");
    expect(counted("AUM", "Fund Size ($M)", "number")).toEqual([["ask", false]]);
    expect(on).toContain("HQ, Company City, or Supplier City on a list with a Supplier and a Contact Name");
    for (const header of ["HQ", "Company City", "Supplier City"]) {
      for (const label of header === "HQ" ? ["Location"] : ["City"]) {
        expect([header, itemsOf(`Contact Name,Email,Supplier,${header}\nJo Example,jo@example.com,Harbour Row,Oslo`, { person: [label] }).at(-1)]).toEqual([header, expect.objectContaining({ kind: "ask", fieldLabel: label, defaultUse: "new" })]);
      }
    }
  });

  it("paste-a-list's table of investor headers is what the look-alike check reads", () => {
    const on = md("paste-a-list", true);
    for (const { meaning, says, headers } of INVESTOR_LIST_HEADERS) {
      expect(on).toContain(says);
      for (const h of headers) expect([h, meaningOf(h)]).toEqual([h, meaning]);
      expect(on).toContain(headers.join(", "));
    }
    expect(md("paste-a-list", false)).not.toContain(INVESTOR_LIST_HEADERS[0]!.headers.join(", "));
  });

  it("your-audience says Add field checks for a look-alike first", () => {
    const on = md("your-audience", true);
    expect(on).toContain(addFieldWarning({ label: "HQ city", object: "company" }));
    expect(on).toContain(MATCH_WORDS.lookalikesTitle);
    expect(md("your-audience", false)).not.toContain(MATCH_WORDS.lookalikesTitle);
  });

  it("is in house style", () => {
    for (const slug of ["paste-a-list", "your-audience"]) {
      const text = md(slug, true, { pasteColumnCheck: true });
      expect(dashesIn(text)).toEqual([]);
      expect(aiTellsIn(text)).toEqual([]);
    }
  });
});
