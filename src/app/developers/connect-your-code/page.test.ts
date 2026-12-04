import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { pageMarkdown } from "@/lib/developers/agentDocs";

// /developers/connect-your-code with Work's delivery line (WORK_DELIVERY_ENABLED, ADR-0038). Its
// rows on pull requests, and the five reads in the two sentences on what the app asks for (the
// install step and the message to an organisation owner), show only with the switch on. With it off
// the page is word for word as before. The Markdown copy for agents renders from the same page, so
// it is what is checked.

afterEach(() => vi.unstubAllEnvs());

const ORIGIN = "https://app.example.com";
const docs = (work: string, delivery: string) => {
  vi.stubEnv("WORK_ENABLED", work);
  vi.stubEnv("WORK_DELIVERY_ENABLED", delivery);
  return pageMarkdown("connect-your-code", ORIGIN)!;
};

const CAN_ROW =
  "Read the number, title, state, branch, commit ids and check results of pull requests linked to a Work task: about every 10 minutes while they are open, once a day after they close while their task is open, and after a merge its checks and whether this copy of YouGrow runs it, for up to 90 days and then, while its task is open, with each update of this copy for as long as it runs it.";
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

  it("switch off: the page as it was, with no pull request rows and the app asking for code and metadata only", () => {
    const md = docs("true", "");
    for (const words of [CAN_ROW, KEEPS, TITLE_CLEARED, TOKEN]) expect(md, words).not.toContain(words);
    expect(md).not.toContain("pull requests, checks and commit statuses");
    expect(md).toContain("asking for **read access to code and metadata**, and nothing else.");
    expect(md).toContain("It asks only for read access to code and metadata, and only for the\nrepositories we choose. It can't push, open pull requests or change settings.");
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
