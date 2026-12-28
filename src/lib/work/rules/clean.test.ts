import { describe, expect, it } from "vitest";
import { chatNames, cleanMessage, foundRefusalOf } from "./clean";

// What the model sees of a chat, and what it may say back (Work task 68). Made-up Fernhill Plants.
const OWN = ["Fernhill Plants", "Fernhill", "Potting Pal"];
const TEAM = ["Priya Shah", "Rosa Vale"];
const CHATS = [
  ["merged, check it on staging", "ask Priya before you change the prices", "Open the draft on GitHub and link it to the Work task.", "Tell Marcus Webb the export is live."],
  ["Use Chrome only in your own tab.", "we told marcus on Tuesday, his number is 020 7946 0123", "Potting Pal needs 3 new screens, see https://example.com/plan", "Review small pieces once."],
];
const names = chatNames(CHATS, { team: TEAM, own: OWN });
const refusal = (words: string) => foundRefusalOf(words, names, { team: TEAM, own: OWN });

describe("what the model sees of a message", () => {
  const seen = CHATS.flat().map((m) => cleanMessage(m, names));

  it("holds no person, contact or figure", () => {
    const all = seen.join("\n");
    for (const gone of ["Priya", "Marcus", "marcus", "Webb", "020", "7946", "example.com", "https", " 3 "]) expect(all, gone).not.toContain(gone);
    expect(all).toContain("ask [name] before you change the prices");
    expect(all).toContain("[link]");
  });

  it("keeps the brand's names, Work's words and common tools' names", () => {
    expect(seen).toContain("Open the draft on GitHub and link it to the Work task.");
    expect(seen).toContain("Use Chrome only in your own tab.");
    expect(seen).toContain("Review small pieces once.");
    expect(seen.join("\n")).toContain("Potting Pal needs");
  });

  it("keeps a word mostly typed in lower case, though one message gives it a capital", () => {
    const chats = [["the index is missing", "add the index first", "then deploy the Index again"]];
    const n = chatNames(chats, { team: [], own: [] });
    expect(cleanMessage("add the index first", n)).toBe("add the index first");
  });

  it("takes out a teammate with or without accents, and in a script without spaces", () => {
    const n = chatNames([["ask josé please", "ask jose please", "李小龙说可以"]], { team: ["José Ruiz", "李小龙"], own: [] });
    for (const m of ["ask josé please", "ask jose please"]) expect(cleanMessage(m, n)).toBe("ask [name] please");
    expect(cleanMessage("李小龙说可以", n)).not.toContain("李小龙");
  });

  it("takes out a teammate's short name typed in lower case, and refuses it in a rule", () => {
    const o = { team: ["Tom Vale", "Sam Shah"], own: ["Fernhill Plants"] };
    const n = chatNames([["check with tom before you touch prices, sam is away", "do it in an hour"]], o);
    expect(cleanMessage("check with tom before you touch prices, sam is away", n)).toBe("check with [name] before you touch prices, [name] is away");
    expect(cleanMessage("do it in an hour", n)).toBe("do it in an hour");
    expect(foundRefusalOf("Ask tom before you change a price.", n, o)).toBe("name");
  });

  it("keeps a word that is also a teammate's name, except where it is written as one", () => {
    const o = { team: ["Will Dyson", "May Page"], own: [] };
    const chats = [["say what will change", "ask Will first", "write plans on a page", "it may break"]];
    const n = chatNames(chats, o);
    expect(chats[0]!.map((m) => cleanMessage(m, n))).toEqual(["say what will change", "ask [name] first", "write plans on a page", "it may break"]);
    for (const rule of ["Say what will change before you build.", "Write plans on a page."]) expect(foundRefusalOf(rule, n, o)).toBeNull();
  });

  it("keeps a word with a digit of its own, and takes out a count, an amount and an address with one", () => {
    const n = chatNames([["run the tests"]], { team: [], own: [] });
    for (const m of ["run the e2e tests", "save it as UTF-8, in S3", "use OAuth2"]) expect(cleanMessage(m, n)).toBe(m);
    expect(cleanMessage("write to nina2@example.com about 40 seats at £5k", n)).toBe("write to [email] about [figure] seats at [figure]");
    for (const m of ["raise at USD10m", "keep it under EUR40"]) expect(cleanMessage(m, n)).toMatch(/\[figure\]$/);
  });

  it("takes out whose computer a path is on", () => {
    expect(cleanMessage("look in /Users/marcuswebb/projects/finder", names)).toBe("look in /Users/[name]/projects/finder");
    expect(cleanMessage("look in C:\\Users\\grace\\finder", names)).not.toContain("grace");
  });

  it("is one line, whole however long", () => {
    const long = `${"Check the plan again, then say what changed. ".repeat(40)}\nThe end.`;
    const line = cleanMessage(long, names);
    expect(line).not.toContain("\n");
    expect(line.endsWith("The end.")).toBe(true);
  });
});

describe("a rule the model found", () => {
  it.each([
    "After a merge, check the change on staging without being asked.",
    "Open a draft pull request on GitHub and link it to the Work task.",
    "Use the Chrome browser only in your own tab.",
    "Review small pieces once.",
    "Say which Firestore index a query needs before you build it.",
    "Name Potting Pal as the product, never as the app.",
    "Run the e2e tests before you open a pull request.",
  ])("passes: %s", (words) => expect(refusal(words)).toBeNull());

  it.each([
    ["name", "Ask Priya before you change the prices."],
    ["name", "ask priya before you change the prices."],
    ["name", "Tell Marcus when an export is live."],
    ["name", "Tell marcus when an export is live."],
    ["name", "Send the plan to Grace Hopper before you build."],
    ["contact", "Read https://example.com/plan first."],
    ["shape", "x".repeat(201)],
    ["shape", "Ask [person] before you change the prices."],
    ["shape", "Keep replies under [figure] lines."],
    ["shape", "Keep replies under 3 lines."],
    ["shape", "Never spend more than USD50 a day."],
  ])("is refused for its %s: %s", (why, words) => expect(refusal(words)).toBe(why));
});
