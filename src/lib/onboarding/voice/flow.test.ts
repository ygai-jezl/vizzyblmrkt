import { describe, expect, it } from "vitest";
import { CONTINUE_PREFIX, MAX_NUDGES, NUDGE_SECONDS, continueMessage, endsWithQuestion, needsNextTopic, nextToolScheduling, shouldNudge, type QuietCall } from "./flow";

describe("whether Vizzy's turn ends on a question", () => {
  it.each([
    ["So what do you sell?", true],
    ["Got it, a small team. Where is it today?  ", true],
    ['You said "who is it for?"', true],
    ["Who is it for?\u201d", true],
    ["Is it launched?)", true],
    ["\u00bfY qu\u00e9 vendes?", true],
    ["\u4f60\u4eec\u5356\u4ec0\u4e48\uff1f", true],
    ["\u300c\u3069\u3093\u306a\u304a\u5e97\u3067\u3059\u304b\uff1f\u300d", true],
    ["\u0645\u0627\u0630\u0627 \u062a\u0628\u064a\u0639\u061f", true],
    ["\u03a4\u03b9 \u03c0\u03bf\u03c5\u03bb\u03ac\u03c4\u03b5;", true],
    ["\u03a4\u03b9 \u03c0\u03bf\u03c5\u03bb\u03ac\u03c4\u03b5\u037e", true],
    ["Really\u203d", true],
    ["Got it.", false],
    ["Got it, a small team.", false],
    ["Lovely!", false],
    ["Thanks; noted", false],
    ["Fine;", false],
    ["What do you sell? Got it.", false],
    ["", false],
    ["   ", false],
  ])("%j: %s", (text, question) => {
    expect(endsWithQuestion(text)).toBe(question);
  });
});

describe("how a note's answer goes back at the end of Vizzy's turn", () => {
  it("is SILENT when the turn ended on a question", () => {
    expect(nextToolScheduling({ transcript: "Got it. And where is it today?", openTopics: ["stage", "want"], wrappingUp: false })).toEqual({
      scheduling: "SILENT",
      response: { ok: true },
    });
  });

  it("is WHEN_IDLE with the open topics when there was no question and topics are open", () => {
    expect(nextToolScheduling({ transcript: "Got it, a small team.", openTopics: ["stage", "want"], wrappingUp: false })).toEqual({
      scheduling: "WHEN_IDLE",
      response: { ok: true, open: ["stage", "want"] },
    });
    // A turn with no words at all left the call waiting too.
    expect(nextToolScheduling({ transcript: "", openTopics: ["want"], wrappingUp: false }).scheduling).toBe("WHEN_IDLE");
  });

  it("is SILENT once all four are covered", () => {
    expect(nextToolScheduling({ transcript: "Lovely, thanks.", openTopics: [], wrappingUp: false })).toEqual({ scheduling: "SILENT", response: { ok: true } });
  });

  it("is SILENT once Vizzy is wrapping up, after [Time]", () => {
    expect(nextToolScheduling({ transcript: "Thanks so much, bye for now.", openTopics: ["want"], wrappingUp: true })).toEqual({
      scheduling: "SILENT",
      response: { ok: true },
    });
  });

  it("copies the open topics, so a later note can't change an answer already sent", () => {
    const open: Array<"stage" | "want"> = ["stage", "want"];
    const timing = nextToolScheduling({ transcript: "Got it.", openTopics: open, wrappingUp: false });
    open.pop();
    expect(timing.response.open).toEqual(["stage", "want"]);
  });

  it("says the same about whether the call is waiting", () => {
    expect(needsNextTopic({ transcript: "Got it.", openTopics: ["who"], wrappingUp: false })).toBe(true);
    expect(needsNextTopic({ transcript: "Who runs it?", openTopics: ["who"], wrappingUp: false })).toBe(false);
    expect(needsNextTopic({ transcript: "Got it.", openTopics: [], wrappingUp: false })).toBe(false);
    expect(needsNextTopic({ transcript: "Got it.", openTopics: ["who"], wrappingUp: true })).toBe(false);
  });
});

describe("the message that asks Vizzy to carry on", () => {
  it("starts with [Continue] and lists the open topics by key", () => {
    expect(CONTINUE_PREFIX).toBe("[Continue]");
    expect(continueMessage(["stage", "want"])).toBe("[Continue] Open topics: stage, want");
    expect(NUDGE_SECONDS).toBe(4);
    expect(MAX_NUDGES).toBe(3);
  });
});

describe("when a quiet call asks Vizzy to carry on", () => {
  const waiting: QuietCall = { now: 10_000, quietSince: 10_000 - NUDGE_SECONDS * 1000, playing: false, openTopics: ["stage"], wrappingUp: false, muted: false, nudges: 0 };

  it("after NUDGE_SECONDS of quiet since a turn that left the call waiting", () => {
    expect(shouldNudge(waiting)).toBe(true);
    expect(shouldNudge({ ...waiting, now: waiting.now - 1 })).toBe(false);
  });

  it("never when nothing waits, or Vizzy's voice is still playing", () => {
    expect(shouldNudge({ ...waiting, quietSince: null })).toBe(false);
    expect(shouldNudge({ ...waiting, playing: true })).toBe(false);
  });

  it("never once all four are covered, Vizzy is wrapping up, or the founder muted", () => {
    expect(shouldNudge({ ...waiting, openTopics: [] })).toBe(false);
    expect(shouldNudge({ ...waiting, wrappingUp: true })).toBe(false);
    expect(shouldNudge({ ...waiting, muted: true })).toBe(false);
  });

  it("at most MAX_NUDGES times a call", () => {
    expect(shouldNudge({ ...waiting, nudges: MAX_NUDGES - 1 })).toBe(true);
    expect(shouldNudge({ ...waiting, nudges: MAX_NUDGES })).toBe(false);
  });
});
