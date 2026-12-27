import { describe, expect, it } from "vitest";
import { newestThatFit, oneChatEach, ownMessages, type ChatSaid } from "./messages";

// The person's own messages in a chat's summary (Work task 68). Made-up summaries, in the shapes real ones take.
const summary = (list: string, heading = "6. All user messages:", next = "7. Pending Tasks:") => `Summary:\n1. Primary Request:\n   - "Not a message, a quote in another section."\n\n${heading}\n${list}\n\n${next}\n   - "Not one either."\n`;

describe("a person's own messages", () => {
  it("are what stands in quote marks in the list of messages, oldest first", () => {
    expect(ownMessages(summary(`   - "Add the export page."\n   - "merged, check it on staging"\n   - (ran /model) "approved"`))).toEqual(["Add the export page.", "merged, check it on staging", "approved"]);
  });

  it.each([
    ["bold and numbered", "6. **All user messages:**", "7. **Pending Tasks:**"],
    ["a markdown heading", "## All user messages", "## Pending Tasks"],
    ["a numbered markdown heading", "### 6. All User Messages", "### 7. Pending Tasks"],
    ["a heading with a note", "6. All user messages (not tool results):", "7. Pending Tasks:"],
  ])("are found under %s", (_shape, heading, next) => {
    expect(ownMessages(summary(`- "Add the export page."\n* “Use curly quotes too.”\n3. "A numbered one."`, heading, next))).toEqual(["Add the export page.", "Use curly quotes too.", "A numbered one."]);
  });

  it("keep a numbered list whole, past the number the next section carries", () => {
    const list = Array.from({ length: 9 }, (_, i) => `   ${i + 1}. "Message ${i + 1}."`).join("\n");
    expect(ownMessages(summary(list))).toHaveLength(9);
  });

  it("leave out what the summary only describes, and a quote inside a remark", () => {
    expect(ownMessages(summary(`   - Approved the plan.\n   - "Add the export page."\n   - (Turns that read as notes from the coding tool itself, such as "Tool loaded.", are not messages.)`))).toEqual(["Add the export page."]);
  });

  it.each([
    ["a label with a colon", "   Standing constraints (still in effect):"],
    ["a bold label", "   **Security-relevant instructions, verbatim:**"],
    ["a bullet", "   - Instructions that still apply from AGENTS.md:"],
    ["a heading that says rules", "   Rules from the repo's guide:"],
    ["a label and its first rule on one line", `   - Standing rule in force: "Never push without asking."`],
  ])("stop where copied rules begin: %s", (_shape, label) => {
    const list = `   - "Add the export page."\n${label}\n   - "Never deploy on a Friday."\n   - Ask before a push.\n   - "Always write tests."`;
    expect(ownMessages(summary(list))).toEqual(["Add the export page."]);
  });

  it("keep a message that is itself about rules or instructions", () => {
    const list = `   - "Security first: check the rules file."\n   - "follow my instructions: no dashes"\n   - "merged"`;
    expect(ownMessages(summary(list))).toEqual(["Security first: check the rules file.", "follow my instructions: no dashes", "merged"]);
  });

  it("tell a summary with no list from a list with nothing in quotes", () => {
    expect(ownMessages("Summary:\n1. Primary Request:\n   Build the export page. All user messages were short.")).toBeNull();
    expect(ownMessages("")).toBeNull();
    expect(ownMessages(summary("   - Asked for the export page."))).toEqual([]);
  });

  it("read a summary cut short in the middle of the list", () => {
    expect(ownMessages(`6. All user messages:\n   - "Add the export page."\n   - "merg`)).toEqual(["Add the export page."]);
  });
});

describe("a chat and its forks", () => {
  const chat = (id: string, startedAt: string, messages: string[], by = "u_nina"): ChatSaid => ({ ids: [id], by, startedAt, messages });

  it("count as one chat, with what each fork added", () => {
    const got = oneChatEach([
      chat("b", "2026-12-02T09:00:00.000Z", ["Add the export page.", "yes, push it", "now the other way"]),
      chat("a", "2026-12-01T09:00:00.000Z", ["Add the export page.", "Yes, push it.", "merged"]),
    ]);
    expect(got).toEqual([{ ids: ["a", "b"], by: "u_nina", startedAt: "2026-12-01T09:00:00.000Z", messages: ["Add the export page.", "Yes, push it.", "merged", "now the other way"] }]);
  });

  it("count as one when a fork was made after one long message, or a fork forked again", () => {
    const long = "Build the export page with these fields. ".repeat(6);
    expect(oneChatEach([chat("a", "2026-12-01T09:00:00.000Z", [long, "one"]), chat("b", "2026-12-02T09:00:00.000Z", [long, "two"])])).toHaveLength(1);
    const three = ["a", "b", "c"].map((id, i) => chat(id, `2026-12-0${i + 1}T09:00:00.000Z`, ["First ask.", "Second ask.", `Own words ${id}.`]));
    expect(oneChatEach(three)).toMatchObject([{ ids: ["a", "b", "c"] }]);
  });

  it("stay apart when they only open the same way, or two people typed the same", () => {
    const opened = ["what's next?", "add the export page"];
    expect(oneChatEach([chat("a", "2026-12-01T09:00:00.000Z", opened), chat("b", "2026-12-02T09:00:00.000Z", ["what's next?", "fix the import"])])).toHaveLength(2);
    expect(oneChatEach([chat("a", "2026-12-01T09:00:00.000Z", opened), chat("b", "2026-12-02T09:00:00.000Z", opened, "u_sam")])).toHaveLength(2);
    expect(oneChatEach([chat("a", "2026-12-01T09:00:00.000Z", []), chat("b", "2026-12-02T09:00:00.000Z", [])])).toHaveLength(2);
  });
});

describe("what fits of a long chat", () => {
  it("is its newest messages, whole and in order", () => {
    expect(newestThatFit(["one", "two", "three"], 8)).toEqual(["two", "three"]);
    expect(newestThatFit(["one", "two"], 100)).toEqual(["one", "two"]);
    expect(newestThatFit([], 10)).toEqual([]);
  });

  it("cuts a newest one that is too long alone, never leaving the chat empty", () => {
    expect(newestThatFit(["old", "abcdefghij"], 4)).toEqual(["abcd"]);
  });
});
