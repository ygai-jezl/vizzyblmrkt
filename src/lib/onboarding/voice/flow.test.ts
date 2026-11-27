import { describe, expect, it } from "vitest";
import {
  ACK_WORDS,
  CONTINUE_PREFIX,
  FOUNDER_SOUND_LEVEL,
  LONG_NUDGE_SECONDS,
  MAX_NUDGES,
  NUDGE_SECONDS,
  SETTLE_MS,
  continueMessage,
  endsWithQuestion,
  isFounderSound,
  nextToolScheduling,
  quietLimit,
  shouldNudge,
  turnKind,
  wordCount,
  type QuietCall,
} from "./flow";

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
    // Whatever comes after the question mark: more punctuation, an ellipsis, an emoji.
    ["You launch next week?!", true],
    ["So, what do you sell?\u2026", true],
    ["What do you sell? \u{1F642}", true],
    ["Who is it for? \u{1F44D}\u{1F3FD}", true],
    // Japanese \u304b and Chinese \u5417 ask with a full stop or none; Armenian marks the word it asks about.
    ["\u3069\u3093\u306a\u304a\u5e97\u3067\u3059\u304b\u3002", true],
    ["\u4f60\u4eec\u5356\u4ec0\u4e48\u5417", true],
    ["\u053b\u055e\u0576\u0579 \u0565\u0584 \u057e\u0561\u0573\u0561\u057c\u0578\u0582\u0574\u0589", true],
    ["\u053b\u055e\u0576\u0579 \u0565\u0584\u0589 \u053c\u0561\u057e \u0567\u0589", false],
    ["Got it.", false],
    ["Lovely! \u{1F642}", false],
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

describe("what a turn of Vizzy's did", () => {
  it.each([
    ["Got it. Where is it today?", "asks"],
    // A request in words asks too, even with a full stop.
    ["Got it, a plant shop. Tell me a bit about where it is today.", "asks"],
    ["Tell me a bit about who it is for.", "asks"],
    ["Take your time.", "asks"],
    ["Go on.", "asks"],
    ["Walk me through how it works.", "asks"],
    ["I\u2019d love to hear more about that.", "asks"],
    // A short acknowledgement leaves the call waiting.
    ["Got it.", "ack"],
    ["Got it, a small team.", "ack"],
    ["Lovely, thanks for sharing that.", "ack"],
    ["", "ack"],
    ["\u597d\u7684\uff0c\u660e\u767d\u4e86\u3002", "ack"],
    // Longer, with no question: maybe a request the rule can't see.
    ["Lovely, so it's you and two friends selling plants online from Leeds.", "other"],
    ["\u8bf7\u8ddf\u6211\u8bf4\u8bf4\u4f60\u4eec\u73b0\u5728\u505a\u5230\u54ea\u4e00\u6b65\u4e86\u3002", "other"],
    // Thai writes no question mark: a question can't be told from a statement, so never an acknowledgement.
    ["\u0e04\u0e38\u0e13\u0e02\u0e32\u0e22\u0e2d\u0e30\u0e44\u0e23\u0e04\u0e30", "other"],
  ])("%j: %s", (text, kind) => {
    expect(turnKind(text)).toBe(kind);
  });

  it("counts words in any script, and an acknowledgement is ACK_WORDS or fewer", () => {
    expect(ACK_WORDS).toBe(8);
    expect(wordCount("Got it, a small team.")).toBe(5);
    expect(wordCount("  ")).toBe(0);
    expect(wordCount("\u597d\u7684\uff0c\u660e\u767d\u4e86\u3002")).toBeGreaterThan(1);
    expect(turnKind("One two three four five six seven eight.")).toBe("ack");
    expect(turnKind("One two three four five six seven eight nine.")).toBe("other");
  });
});

describe("how long a quiet may last after a turn", () => {
  it("is NUDGE_SECONDS after an acknowledgement and LONG_NUDGE_SECONDS after a longer turn", () => {
    expect(quietLimit({ transcript: "Got it.", openTopics: ["want"], wrappingUp: false })).toBe(NUDGE_SECONDS * 1000);
    expect(quietLimit({ transcript: "Lovely, so it's you and two friends selling plants online from Leeds.", openTopics: ["want"], wrappingUp: false })).toBe(
      LONG_NUDGE_SECONDS * 1000,
    );
    expect(LONG_NUDGE_SECONDS).toBeGreaterThan(NUDGE_SECONDS);
    expect(SETTLE_MS).toBeLessThan(NUDGE_SECONDS * 1000);
  });

  it("is null when nothing waits: it asked something, every topic was asked, or Vizzy is wrapping up", () => {
    expect(quietLimit({ transcript: "Where is it today?", openTopics: ["want"], wrappingUp: false })).toBeNull();
    expect(quietLimit({ transcript: "Take your time.", openTopics: ["want"], wrappingUp: false })).toBeNull();
    expect(quietLimit({ transcript: "Got it.", openTopics: [], wrappingUp: false })).toBeNull();
    expect(quietLimit({ transcript: "Got it.", openTopics: ["who"], wrappingUp: true })).toBeNull();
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

  it("is SILENT after a request in words, or a longer turn: Vizzy isn't asked to talk over a founder about to answer", () => {
    for (const transcript of ["Tell me a bit about where it is today.", "Take your time.", "Lovely, so it's you and two friends selling plants online from Leeds."]) {
      expect(nextToolScheduling({ transcript, openTopics: ["stage", "want"], wrappingUp: false })).toEqual({ scheduling: "SILENT", response: { ok: true } });
    }
  });
});

describe("the founder making a sound", () => {
  it("is a microphone level of FOUNDER_SOUND_LEVEL or more", () => {
    expect(isFounderSound(FOUNDER_SOUND_LEVEL)).toBe(true);
    expect(isFounderSound(0.3)).toBe(true);
    expect(isFounderSound(FOUNDER_SOUND_LEVEL / 2)).toBe(false);
    expect(isFounderSound(0)).toBe(false);
    expect(isFounderSound(Number.NaN)).toBe(false);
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
  const limitMs = NUDGE_SECONDS * 1000;
  const waiting: QuietCall = { now: 10_000, quietSince: 10_000 - limitMs, limitMs, playing: false, openTopics: ["stage"], wrappingUp: false, muted: false, nudges: 0 };

  it("once the quiet since a turn that left the call waiting reaches its limit", () => {
    expect(shouldNudge(waiting)).toBe(true);
    expect(shouldNudge({ ...waiting, now: waiting.now - 1 })).toBe(false);
    expect(shouldNudge({ ...waiting, limitMs: LONG_NUDGE_SECONDS * 1000 })).toBe(false);
    expect(shouldNudge({ ...waiting, limitMs: LONG_NUDGE_SECONDS * 1000, now: waiting.quietSince! + LONG_NUDGE_SECONDS * 1000 })).toBe(true);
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
