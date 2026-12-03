import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { pageMarkdown } from "@/lib/developers/agentDocs";

// /developers/connect-your-code with Work's delivery line (WORK_DELIVERY_ENABLED, ADR-0038). Its
// rows on pull requests show only with the switch on. The two sentences on what the app asks for
// (the install step and the message to an organisation owner) stay true with it off: an app made
// before this version asks for code and metadata only, one made from it for the three reads too.
// The Markdown copy for agents renders from the same page, so it is what is checked.

afterEach(() => vi.unstubAllEnvs());

const ORIGIN = "https://app.example.com";
const docs = (work: string, delivery: string) => {
  vi.stubEnv("WORK_ENABLED", work);
  vi.stubEnv("WORK_DELIVERY_ENABLED", delivery);
  return pageMarkdown("connect-your-code", ORIGIN)!;
};

const CAN_ROW = "Read the number, title, state, branch, commit ids and check results of pull requests linked to a Work task, about every 10 minutes while they are open.";
const KEEPS = "For a pull request linked to a Work task: its number, title, state, branch, commit ids and check counts, never its description, comments, author or code.";
const TITLE_CLEARED = "Its title is cleared 30 days after YouGrow can no longer read it.";
const TOKEN = "Reading a pull request uses its own read-only token, narrowed to that one repository, which can read pull requests, checks and commit statuses but not code.";

describe("/developers/connect-your-code with Work's delivery line", () => {
  it("switch on: reads pull requests, keeps only their facts, uses a narrowed token, and the app asks for five reads", () => {
    const md = docs("true", "true");
    for (const words of [CAN_ROW, KEEPS, TITLE_CLEARED, TOKEN]) expect(md, words).toContain(words);
    expect(md).toContain("asking for **read access to code, metadata, pull requests, checks and commit statuses**, and nothing else.");
    expect(md).toContain("It asks only for read access to code, metadata, pull requests, checks\nand commit statuses, and only for the repositories we choose.");
    expect(md).not.toContain("**read access to code and metadata**");
  });

  it("switch off: no pull request rows, and the two sentences hold for an app made before or after this version", () => {
    const md = docs("true", "");
    for (const words of [CAN_ROW, KEEPS, TITLE_CLEARED, TOKEN]) expect(md, words).not.toContain(words);
    // The install step no longer says "and nothing else" after code and metadata: a newer app asks for more, all read only.
    expect(md).toContain(
      "asking for **read access to code and metadata**. An app made by a newer version of YouGrow also asks to read pull requests, checks and commit statuses. It asks for nothing it could write with.",
    );
    expect(md).not.toContain("code and metadata**, and nothing else");
    expect(md).toContain("It asks only for read access, and only for the repositories we choose:\nto code and metadata, and on an app made by a newer version of YouGrow\nto pull requests, checks and commit statuses too.");
    expect(md).not.toContain("It asks only for read access to code and metadata, and only for the");
    // The rest of the page is as before.
    expect(md).toContain("Read the code in the repositories you choose, when you ask it to learn from them.");
    expect(md).toContain("Each analysis uses a read-only access token that expires within an hour.");
  });

  it("needs Work: the delivery switch alone changes nothing", () => {
    expect(docs("", "true")).toBe(docs("true", ""));
  });

  it.each([
    ["true", "true"],
    ["true", ""],
  ])("keeps house style with Work at %j and delivery at %j", (work, delivery) => {
    const md = docs(work, delivery);
    for (const line of md.split("\n")) expect(dashesIn(line), line).toEqual([]);
    expect(aiTellsIn(md)).toEqual([]);
  });
});
