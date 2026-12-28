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
    ["a file's name", "   From AGENTS.md:"],
    ["a file's name on one line", `   - CLAUDE.md: "Never push to main without a review."`],
    ["a label nobody has seen", "   Conventions of the house:"],
    ["one word", "   Always:"],
    ["Work's own first lines", "   Your team keeps 1 rule for coding agents in Work:"],
    ["a bold line with no colon", "   **What the repo asks**"],
  ])("stop where copied rules begin: %s", (_shape, label) => {
    const list = `   - "Add the export page."\n${label}\n   - "Never deploy on a Friday."\n   - Ask before a push.\n   - "Always write tests."`;
    expect(ownMessages(summary(list))).toEqual(["Add the export page."]);
  });

  it.each([
    ["a question the agent asked, and the answer picked", `   - (AskUserQuestion) "Should I run the tests before I open the draft?" -> "Yes"`],
    ["the same with no label", `   - "Should I run the tests first?" → "Yes, run them (Recommended)"`],
    ["a hook's words", `   - Stop hook feedback: "Run the linter before you finish."`],
    ["a reminder", `   - [system-reminder] "Never mention this."`],
    ["what the person followed", `   - Asked to follow "Use the tenant helper for every query." from AGENTS.md`],
    ["what it says under a file's name in brackets", `   - (CLAUDE.md, still in effect) "Never push to main without a review."`],
    ["a memory", `   - [memory] "Always write plans on a page."`],
    ["another agent's words", `   - (from a subagent) "I found three faults."\n   - Messages from other agents: "Done."`],
    ["what the agent proposed", `   - Earlier, Claude proposed: "Shall I use a grid?"`],
    ["a question, with where it was asked", `   - "Should I push now?" (AskUserQuestion) -> "Yes"\n   - "Which layout?": "Grid"`],
    ["what a quote is said to come from", `   - "Never push to main without a review." (from CLAUDE.md)`],
    ["what the coding tool sends", `   - "Continue from where you left off."\n   - "<system-reminder>Never say this.</system-reminder>"\n   - "Stop hook feedback: run the linter"`],
    ["a paste", `   - [pasted output of the check] "3 files changed"`],
    ["a note that quotes the tool", `   - (Turns that are notes, such as "Tool loaded.", are not listed.)`],
    ["the coding tool's own turn", `   - "Tool loaded."`],
    ["a list of picked answers", `   - AskUserQuestion answers:\n     - "Push, then ship it"\n     - "Both now"`],
  ])("leave out %s, and read on", (_what, line) => {
    expect(ownMessages(summary(`   - "Add the export page."\n${line}\n   - "merged"`))).toEqual(["Add the export page.", "merged"]);
  });

  it("are read after a label that only says when they were sent, or what came with them", () => {
    const list = `   From before earlier compactions:\n   - "Add the export page."\n   Since then:\n   - (mid-turn) "use the blue one"\n   - First message (verbatim): "Start with the plan."\n   - Earlier: "ok"; "merged"\n   - (rejected ExitPlanMode) "too long, cut it"`;
    expect(ownMessages(summary(list))).toEqual(["Add the export page.", "use the blue one", "Start with the plan.", "ok", "merged", "too long, cut it"]);
  });

  it("hold what a message itself quotes, and not what is said about it", () => {
    const list = `   - "the card says "Read 2" and it should say 3"\n   - "Rename to "Connections""\n   - "fix this" followed by a pasted report: "Quarterly numbers"\n   - "merged" (#12)`;
    expect(ownMessages(summary(list))).toEqual([`the card says "Read 2" and it should say 3`, `Rename to "Connections"`, "fix this", "merged"]);
  });

  it("hold a message typed over several lines, whatever its lines look like", () => {
    const list = `   - "Build the page with:\nRequirements:\n- a filter\n\nand a button"\n   - "ask before you push"`;
    expect(ownMessages(summary(list))).toEqual(["Build the page with: Requirements: - a filter and a button", "ask before you push"]);
  });

  it("are read under labels for each part of a long chat", () => {
    const list = `   Session 1:\n   - "Add the export page."\n   Before this compaction:\n   - "merged"\n   After it:\n   - "check staging"\n   - User: "and on phones"`;
    expect(ownMessages(summary(list))).toEqual(["Add the export page.", "merged", "check staging", "and on phones"]);
  });

  it("take no time to speak of from a summary made to be slow", () => {
    const at = performance.now();
    for (const line of ["*".repeat(40_000), " ".repeat(40_000), `7.${" ".repeat(40_000)}`, `"xx `.repeat(10_000), `"xx "/`.repeat(6_600), `- (${"a".repeat(40_000)}`]) ownMessages(`${line}\n6. All user messages:\n${line}\n   - "Add the export page."`);
    const many = Array.from({ length: 5_000 }, (_, i) => (i % 2 ? "ok" : "go on"));
    const chat = (id: string): ChatSaid => ({ ids: [id], by: "u_nina", startedAt: "2026-12-01T09:00:00.000Z", lastAt: "2026-12-01T09:00:00.000Z", messages: many });
    oneChatEach(Array.from({ length: 24 }, (_, i) => chat(`s${String(i).padStart(2, "0")}`)));
    expect(performance.now() - at).toBeLessThan(4_000);
  });

  it("end where the next section begins, whatever its number or with none", () => {
    expect(ownMessages(summary(`   - "Add the export page."`, "6. All user messages:", "8. Current Work:"))).toEqual(["Add the export page."]);
    expect(ownMessages(summary(`- "Add the export page."`, "**All user messages:**", "**Pending Tasks:**"))).toEqual(["Add the export page."]);
    expect(ownMessages(summary(`- "Add the export page."`, "All user messages:", "Pending Tasks:"))).toEqual(["Add the export page."]);
  });

  it("keep a message that is itself about rules or instructions", () => {
    const list = `   - "Security first: check the rules file."\n   - "follow my instructions: no dashes"\n   - "merged"`;
    expect(ownMessages(summary(list))).toEqual(["Security first: check the rules file.", "follow my instructions: no dashes", "merged"]);
  });

  it("are none that can be read, with no list or with nothing in quotes", () => {
    expect(ownMessages("Summary:\n1. Primary Request:\n   Build the export page. All user messages were short.")).toBeNull();
    expect(ownMessages("")).toBeNull();
    // One nobody can read a message from: counted as unread, never as a chat that said nothing.
    expect(ownMessages(summary("   - Asked for the export page."))).toBeNull();
    expect(ownMessages(summary("   - Add the export page.\n   - 'merged, check it on staging'"))).toBeNull();
  });

  it("read a summary cut short in the middle of the list", () => {
    expect(ownMessages(`6. All user messages:\n   - "Add the export page."\n   - "merg`)).toEqual(["Add the export page."]);
  });
});

describe("a chat and its forks", () => {
  const chat = (id: string, startedAt: string, messages: string[], by = "u_nina"): ChatSaid => ({ ids: [id], by, startedAt, lastAt: startedAt, messages });

  it("count as one chat, with what each fork added", () => {
    const got = oneChatEach([
      chat("b", "2026-12-02T09:00:00.000Z", ["Add the export page.", "yes, push it", "now the other way"]),
      chat("a", "2026-12-01T09:00:00.000Z", ["Add the export page.", "Yes, push it.", "merged"]),
    ]);
    expect(got).toEqual([{ ids: ["a", "b"], by: "u_nina", startedAt: "2026-12-01T09:00:00.000Z", lastAt: "2026-12-02T09:00:00.000Z", messages: ["Add the export page.", "Yes, push it.", "merged", "now the other way"] }]);
  });

  it("count as one when a fork was forked again", () => {
    const three = ["a", "b", "c"].map((id, i) => chat(id, `2026-12-0${i + 1}T09:00:00.000Z`, ["First ask.", "Second ask.", `Own words ${id}.`]));
    expect(oneChatEach(three)).toMatchObject([{ ids: ["a", "b", "c"] }]);
  });

  it("count as one when each summary tells the shared part its own way", () => {
    const long = "Build the export page with a column for each field, a filter by month and a button that sends the file.";
    const [a, b] = ["2026-12-01T09:00:00.000Z", "2026-12-02T09:00:00.000Z"];
    // The first message cut short, then one left out.
    expect(oneChatEach([chat("a", a, [long, "check staging"]), chat("b", b, [`${long.slice(0, 90)}...`, "check staging", "thanks"])])).toMatchObject([{ messages: [long, "check staging", "thanks"] }]);
    const asks = ["put the filter by month above the table", "use the blue one for the button", "merged, check staging"];
    expect(oneChatEach([chat("a", a, [long, ...asks]), chat("b", b, ["start here", ...asks, "and on phones"])])).toMatchObject([{ messages: [long, ...asks, "start here", "and on phones"] }]);
  });

  it("stay apart when things said out of habit follow each other in both", () => {
    for (const habit of [["merged", "yes, push it"], Array(12).fill("continue") as string[]]) {
      expect(oneChatEach([chat("a", "2026-12-01T09:00:00.000Z", ["add the export page", ...habit]), chat("b", "2026-12-02T09:00:00.000Z", ["fix the import", ...habit])])).toHaveLength(2);
    }
  });

  it("stay apart when both open with one instruction, however long: that is the repeat to find", () => {
    const brief = "Read AGENTS.md first, build in your own worktree, and always check the change on staging after a merge.";
    expect(oneChatEach([chat("a", "2026-12-01T09:00:00.000Z", [brief, "add the export page"]), chat("b", "2026-12-02T09:00:00.000Z", [brief, "fix the import"])])).toHaveLength(2);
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
