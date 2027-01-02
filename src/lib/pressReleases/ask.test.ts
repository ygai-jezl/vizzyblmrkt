import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askForRelease, type AskDeps } from "./ask";

/** Asking the AI for a release, and again when what came back can't be used. Only the AI is stood in for. The businesses are made up, and the two muddled answers are what it gave about them in the trials. */

const generate = vi.fn<NonNullable<AskDeps["generate"]>>();
const NEWS = "Our van stops in 12 villages. A service is done while you wait.";
const good = { plan: "Wait, 3 gaps at most. Let's draft the JSON.", text: "A van stops in 12 villages." };
const ask = (given = NEWS, timeoutMs = 60_000) =>
  askForRelease("Write it.", { schema: { type: "object" }, given, read: (answer) => ((answer as { text?: string }).text ? (answer as { text: string }).text : null) }, { usage: {} as AskDeps["usage"], timeoutMs, generate });
const answers = (...all: unknown[]) => all.forEach((one) => generate.mockResolvedValueOnce(typeof one === "string" ? one : JSON.stringify(one)));
const given = () => generate.mock.calls.map(([, { timeoutMs }]) => timeoutMs);

beforeEach(() => {
  generate.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("asking the AI for a release", () => {
  it("asks once when the answer can be used, whatever is in its plan", async () => {
    answers(good);
    expect(await ask()).toBe(good.text);
    expect(generate).toHaveBeenCalledOnce();
    expect(generate.mock.calls[0]).toMatchObject(["Write it.", { schema: { type: "object" }, thinksLittle: true }]);
  });

  it("asks once more when it isn't there in good time, or can't be used, and then gives up", async () => {
    for (const bad of ["", "Sorry, I can't.", "{", "{}"]) {
      answers(bad, good);
      expect(await ask(), bad || "no answer").toBe(good.text);
    }
    generate.mockImplementationOnce(async () => (vi.advanceTimersByTime(25_000), Promise.reject(new Error("timed out"))));
    answers(good);
    expect(await ask()).toBe(good.text);
    expect(given().slice(-2)).toEqual([25_000, 35_000]);
    generate.mockClear();
    answers("", "{}", good);
    expect(await ask()).toBeNull();
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("keeps to the time there is", async () => {
    generate.mockImplementationOnce(async () => (vi.advanceTimersByTime(8_000), null));
    expect(await ask(NEWS, 10_000)).toBeNull();
    expect(given()).toEqual([10_000]);
  });
});

describe("an AI that talks to itself", () => {
  const MUDDLED = [
    "Opening clinics in Tarn Bridge and Aldmoor allows us to provide care to more patients.\n\nWait, newline not allowed! Re-checking constraints: Do not generate any control token at any places. Keep it strictly single line valid JSON string.",
    "[Add further details]. [Remove this placeholder]. [Keep the core quote]. Wait, rule: at most 3 gaps in all across entire output. Let's draft properly: 'This local investment helps us expand care.' That is 2 short sentences, no forbidden words.",
  ];

  it("is never shown to anybody: it is asked again", async () => {
    for (const text of [...MUDDLED, "A van. Wait, that is two quotes. Let’s re-draft."]) {
      answers({ text }, good);
      expect(await ask(), text).toBe(good.text);
      answers({ text: "A van.", blocks: [{ kind: "quote", text }] }, { edits: [{ text }] });
      expect(await ask(), text).toBeNull();
    }
  });

  it("isn't one that writes what it was given, or what anybody would say", async () => {
    const fine = ["Each repair is done while you wait, and costs £35.", "Repairs Done While You Wait, From Monday", "Let's get everybody riding.", "The schematics are free.", "Wait, you can mend it here?", "Het schema staat bij elke halte.", "The cards work as placeholders. Placeholders cost £2."];
    for (const text of fine) {
      answers({ text });
      expect(await ask(), text).toBe(text);
    }
    answers({ text: "The cards work as placeholders, and export as JSON." });
    expect(await ask("We sell cards that are Placeholders. They export as json.")).toBe("The cards work as placeholders, and export as JSON.");
    expect(generate).toHaveBeenCalledTimes(fine.length + 1);
  });
});
