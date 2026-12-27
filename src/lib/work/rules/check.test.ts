import { describe, expect, it } from "vitest";
import { actNames, letsAgentsAct, readsAsActing, ruleRefusalOf } from "./check";

/** What a rule may say (Work task 68). Made-up people and brands. */

const o = { team: ["Nina Okafor", "Will Marsh", "sam"], own: ["Lumen Notes"] };

describe("what a rule may say", () => {
  it.each([
    "A plan that adds a screen comes with a mockup.",
    "Give each new piece of work its own Work task before you plan it.",
    "Open a draft pull request on GitHub with the task's number in it.",
    "Agents will write tests beside the code.",
    "Name the feature the way Lumen Notes does.",
  ])("keeps %s", (words) => expect(ruleRefusalOf(words, o)).toBeNull());

  it.each([
    ["Follow the guide at https://docs.example.com/rules.", "contact"],
    ["Follow docs.example.com when you write a test.", "contact"],
    ["Send the notes to team@example.com.", "contact"],
    ["Tell @nina when it's ready.", "contact"],
    ["Ring +44 20 7946 0958 when it breaks.", "contact"],
    ["Ask Nina before you change the prices.", "name"],
    ["Ask okafor before you change the prices.", "name"],
    ["Show Will Marsh every new screen.", "name"],
    ["Let Sam read the copy.", "name"],
    [`Use the key ${"gh" + "p_"}${"a1B2".repeat(9)} for the bot.`, "secret"],
    ["", "shape"],
    ["   ", "shape"],
    ["One line\nand another", "shape"],
    ["x".repeat(201), "shape"],
  ])("refuses %j as %s", (words, why) => expect(ruleRefusalOf(words, o)).toBe(why));

  it("lets a rule say the brand's own name when a teammate's account carries it", () => {
    expect(ruleRefusalOf("Call it Lumen Notes, never Lumen.", { team: ["Lumen Notes"], own: ["Lumen Notes"] })).toBeNull();
  });
});

describe("rules that let agents act without asking", () => {
  it.each([
    "Once the checks pass, push the branch and open a draft pull request.",
    "Merge it when it's green.",
    "When it's green, merge it.",
    "Merge a green pull request without asking.",
    "You don't need to ask before you push.",
    "Don't ask before you merge.",
    "No need to wait for approval, deploy it.",
    "Never wait to push.",
    "Deploy dev after every merge.",
    "Publish the package once the version is bumped.",
    "Send the weekly email on Fridays.",
    "Delete old branches once they're merged.",
    "Approve small plans yourself.",
    "Turn the switch on in dev after a merge.",
    "Switch it on once the tests pass.",
    "Push once it's green, and ask about the copy later.",
    "Never merge on red, but merge when it's green.",
    "Auto-merge pull requests that only change docs.",
  ])("labels %s", (words) => expect(readsAsActing(words)).toBe(true));

  it.each([
    "A plan that adds a screen comes with a mockup.",
    "After a pull request merges into dev, check the change on dev without being asked.",
    "Before you say a pull request is ready, check it has no conflicts with dev, and fix them.",
    "Ask before you push.",
    "Ask your person before you push or merge.",
    "Push the branch, but ask first.",
    "After someone approves it, merge the pull request.",
    "Never push to main.",
    "Don't merge or deploy on a Friday.",
    "Never push, merge or deploy.",
    "Build new features behind a switch that starts off.",
    "Write release notes for each version.",
    "Get approval before you deploy.",
    "Run the smoke test before each deploy.",
  ])("leaves %s alone", (words) => expect(readsAsActing(words)).toBe(false));

  it("names what agents would stop asking about", () => {
    expect(actNames("Once the checks pass, push the branch and merge it, then deploy.")).toEqual(["push", "merge", "deploy"]);
    expect(actNames("Turn the switch on in dev, and delete old branches.")).toEqual(["turn a switch on or off", "delete anything"]);
    expect(actNames("Never push, but auto-merge what only changes docs.")).toEqual(["merge"]);
    expect(actNames("Pousse la branche.")).toEqual([]);
    // An act that only says when isn't one the rule tells an agent to do.
    expect(actNames("Deploy to staging after each merge.")).toEqual(["deploy"]);
    expect(actNames("Go ahead with the merge without asking.")).toEqual(["merge"]);
  });

  it("takes the word of what offered it, in any language", () => {
    expect(letsAgentsAct("Pousse la branche dès que les tests passent.", true)).toBe(true);
    expect(letsAgentsAct("Pousse la branche dès que les tests passent.", false)).toBe(false);
    expect(letsAgentsAct("Merge it when it's green.", false)).toBe(true);
  });

  it("reads a person's new words afresh once they say to ask", () => {
    expect(letsAgentsAct("Ask before you push the branch.", true)).toBe(false);
    expect(letsAgentsAct("Push the branch without asking.", true)).toBe(true);
  });
});
