import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { getMessages } from "@/lib/i18n/messages";
import {
  VOICE_CHAT_PROBLEM_KEYS,
  describeClose,
  hasUserWords,
  microphoneProblem,
  tokenProblem,
  voiceChatDone,
} from "./voiceChat";

describe("hasUserWords", () => {
  it("is false for a chat in which the person said nothing", () => {
    expect(hasUserWords([])).toBe(false);
    expect(hasUserWords([{ role: "model", text: "Hi! What brought you here?" }])).toBe(false);
    expect(hasUserWords([{ role: "user", text: "" }])).toBe(false);
    expect(hasUserWords([{ role: "user", text: "  \n\t " }, { role: "model", text: "Hello?" }])).toBe(false);
  });

  it("is true once a turn of theirs has words, wherever it is", () => {
    expect(hasUserWords([{ role: "user", text: "Hi" }])).toBe(true);
    expect(hasUserWords([{ role: "model", text: "Hello!" }, { role: "user", text: " I want faster invoicing. " }])).toBe(true);
  });
});

describe("voiceChatDone", () => {
  const saved = { capturedAt: "2026-10-23T09:00:00Z", bonusApplied: true };

  it("is true for a saved chat in which the person said something", () => {
    expect(voiceChatDone({ ...saved, completed: true, transcript: [{ role: "model", text: "Hi!" }, { role: "user", text: "Faster invoicing." }] })).toBe(true);
  });

  it("is false for no chat, an unfinished one, or a saved one in which nobody spoke", () => {
    expect(voiceChatDone(undefined)).toBe(false);
    expect(voiceChatDone(null)).toBe(false);
    expect(voiceChatDone({ ...saved, completed: false, transcript: [{ role: "user", text: "Hi" }] })).toBe(false);
    // Saved by the old browser code when the call dropped: no words from the person.
    expect(voiceChatDone({ ...saved, completed: true, transcript: [] })).toBe(false);
    expect(voiceChatDone({ ...saved, completed: true, transcript: [{ role: "model", text: "Hello?" }] })).toBe(false);
    expect(voiceChatDone({ completed: true })).toBe(false);
  });
});

describe("tokenProblem", () => {
  it("names why the token route gave no token", () => {
    expect(tokenProblem(503, "unavailable")).toBe("unavailable");
    // A sign-up that has had its tokens, or a brand that has had its chats for now: no new copy.
    expect(tokenProblem(429, "too_many_tokens")).toBe("unavailable");
    expect(tokenProblem(429, "rate_limited")).toBe("unavailable");
    expect(tokenProblem(409, "already_completed")).toBe("already_done");
    expect(tokenProblem(403, "no_signup")).toBe("start_failed");
    expect(tokenProblem(409, "waitlist_closed")).toBe("start_failed");
    expect(tokenProblem(200, undefined)).toBe("start_failed");
  });
});

describe("microphoneProblem", () => {
  const err = (name: string) => Object.assign(new Error("x"), { name });
  it("tells a refused microphone from a missing one", () => {
    expect(microphoneProblem(err("NotAllowedError"))).toBe("mic_blocked");
    expect(microphoneProblem(err("SecurityError"))).toBe("mic_blocked");
    expect(microphoneProblem(err("NotFoundError"))).toBe("no_mic");
    expect(microphoneProblem(err("OverconstrainedError"))).toBe("no_mic");
    expect(microphoneProblem(err("AbortError"))).toBe("start_failed");
    expect(microphoneProblem(undefined)).toBe("start_failed");
    // A browser's DOMException is not always an Error: its name is what counts.
    expect(microphoneProblem({ name: "NotAllowedError" })).toBe("mic_blocked");
  });
});

describe("describeClose", () => {
  it("keeps the code and Google's reason on one short line", () => {
    expect(describeClose({ code: 1008, reason: "models/x is not found\nfor API version v1alpha" })).toBe(
      "code 1008: models/x is not found for API version v1alpha",
    );
    expect(describeClose({ code: 1006, reason: "" })).toBe("code 1006");
    expect(describeClose(undefined)).toBe("code none");
    expect(describeClose({ code: 1011, reason: "r".repeat(500) })).toHaveLength("code 1011: ".length + 200);
  });
});

describe("the voice chat's messages", () => {
  const locales = ["en", "de", "es", "fr", "ja", "ar"];

  it("has every problem's message in all six languages, translated", () => {
    const en = getMessages("en");
    for (const key of Object.values(VOICE_CHAT_PROBLEM_KEYS)) {
      expect(en[key], key).toBeTruthy();
      for (const locale of locales.slice(1)) {
        const text = getMessages(locale)[key];
        expect(text, `${locale} ${key}`).toBeTruthy();
        expect(text, `${locale} ${key}`).not.toBe(en[key]);
      }
    }
  });

  it("writes every line of the voice chat and its button with no dashes as punctuation, in all six", () => {
    const voiceLine = (key: string) => key.startsWith("widget.voice.") || key.startsWith("widget.success.voice");
    for (const locale of locales) {
      const catalog = getMessages(locale);
      const keys = Object.keys(catalog).filter(voiceLine);
      // The intro, the thanks and the button are among them.
      expect(keys, locale).toEqual(expect.arrayContaining(["widget.voice.intro", "widget.voice.thanks", "widget.success.voiceCta"]));
      for (const key of keys) expect(dashesIn(catalog[key] ?? ""), `${locale} ${key}`).toEqual([]);
    }
  });

  it("tells people the brand keeps the chat and AI reads it, in all six, naming the brand (ADR-0032)", () => {
    for (const locale of locales) {
      const text = getMessages(locale)["widget.voice.aiNotice"] ?? "";
      expect(text, locale).toContain("{brand}");
      expect(text, locale).toMatch(/AI|KI|IA|الذكاء الاصطناعي/);
      expect(dashesIn(text), locale).toEqual([]);
      expect(aiTellsIn(text), locale).toEqual([]);
    }
  });

  it("writes them in the house style: no dashes as punctuation, no AI tells", () => {
    const keys = [...Object.values(VOICE_CHAT_PROBLEM_KEYS), "widget.voice.endedEarly"];
    for (const locale of locales) {
      const catalog = getMessages(locale);
      for (const key of keys) {
        const text = catalog[key] ?? "";
        expect(dashesIn(text), `${locale} ${key}`).toEqual([]);
        expect(aiTellsIn(text), `${locale} ${key}`).toEqual([]);
      }
    }
  });
});
