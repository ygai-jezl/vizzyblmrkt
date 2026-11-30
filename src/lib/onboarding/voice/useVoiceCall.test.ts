import { describe, expect, it, vi } from "vitest";
import type { LiveServerMessage } from "@google/genai";
import { SETTLE_MS } from "./flow";
import { START_MESSAGE, TIME_MESSAGE } from "./transcript";
import { VoiceCallController, type LiveCallbacks, type LiveSessionLike, type VoiceCallDeps } from "./useVoiceCall";

// The whole Talk with Vizzy flow with the browser faked: the audio, the microphone, Gemini Live
// and our routes. Nothing leaves the test.

type Reply = { status: number; body: unknown };

function harness(replies: Partial<Record<"start" | "turns" | "end", Reply | Reply[]>> = {}, opts: { connect?: "open" | "pending" } = {}) {
  let now = 1_000_000;
  const calls: Array<{ url: string; body: Record<string, unknown>; keepalive?: boolean }> = [];
  const timers = new Map<number, () => void>();
  let pageHide: (() => void) | null = null;
  let live: LiveCallbacks | null = null;
  let resolveConnect: ((s: LiveSessionLike) => void) | null = null;
  let micChunk: ((data: string, mimeType: string, level: number) => void) | null = null;
  const mic = { start: vi.fn(), setMuted: vi.fn(), close: vi.fn() };
  const player = { playing: false, push: vi.fn(), clear: vi.fn(), drained: vi.fn(async () => {}) };
  const session = { sendClientContent: vi.fn(), sendRealtimeInput: vi.fn(), sendToolResponse: vi.fn(), close: vi.fn() };
  const track = { stop: vi.fn() };
  const audioClose = vi.fn();
  const queue = (k: "start" | "turns" | "end"): Reply => {
    const r = replies[k];
    if (Array.isArray(r)) return r.length > 1 ? r.shift()! : r[0]!;
    return r ?? { status: 200, body: k === "start" ? { conversationId: "oc_1", token: "tok", model: "m", callSeconds: 300 } : { ok: true, length: 0 } };
  };
  const deps: VoiceCallDeps = {
    openAudio: () => ({
      mic: (_stream, onChunk) => {
        micChunk = onChunk;
        return mic;
      },
      player: () => player,
      close: audioClose,
    }),
    askForMicrophone: vi.fn(async () => ({ getTracks: () => [track] }) as unknown as MediaStream),
    connect: vi.fn((_token: string, _model: string, cb: LiveCallbacks) => {
      live = cb;
      // Like the SDK's live.connect: it settles only once the socket opens.
      if (opts.connect === "pending") return new Promise<LiveSessionLike>((resolve) => (resolveConnect = resolve));
      return Promise.resolve(session);
    }),
    fetch: vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url, body, keepalive: init.keepalive });
      const kind = url.endsWith("/voice/start") ? "start" : url.endsWith("/turns") ? "turns" : "end";
      const r = queue(kind);
      return new Response(JSON.stringify(r.body), { status: r.status });
    }),
    now: () => now,
    every(fn, ms) {
      timers.set(ms, fn);
      return () => timers.delete(ms);
    },
    sleep: async () => {},
    onPageHide(fn) {
      pageHide = fn;
      return () => {
        pageHide = null;
      };
    },
  };
  const views: unknown[] = [];
  const ctl = new VoiceCallController(deps, (v) => views.push(v));
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return {
    ctl,
    deps,
    calls,
    mic,
    player,
    session,
    track,
    audioClose,
    settle,
    message: (m: Partial<LiveServerMessage>) => live!.onmessage(m as LiveServerMessage),
    close: () => live!.onclose(),
    error: () => live!.onerror(),
    resolveConnect: () => resolveConnect?.(session),
    ends: () => calls.filter((c) => c.url.endsWith("/end")),
    later: (seconds: number) => {
      now += seconds * 1000;
    },
    tick: () => timers.get(1000)?.(),
    /** The quiet call's look, every 250 ms in the browser. */
    watch: () => timers.get(250)?.(),
    /** A microphone chunk this loud (the founder making a sound by default). */
    sound: (level = 0.2) => micChunk?.("AAAA", "audio/pcm;rate=16000", level),
    flushTimer: () => timers.get(5000)?.(),
    hidePage: () => pageHide?.(),
    timersRunning: () => timers.size,
  };
}

const heard = (who: "member" | "vizzy", text: string, done = false): Partial<LiveServerMessage> => ({
  serverContent: who === "member" ? { inputTranscription: { text } } : { outputTranscription: { text }, ...(done ? { turnComplete: true } : {}) },
});

/** A piece of Vizzy's voice. */
const voice: Partial<LiveServerMessage> = { serverContent: { modelTurn: { parts: [{ inlineData: { data: "AAAA", mimeType: "audio/pcm;rate=24000" } }] } } };

/** The schedulings of every tool answer sent so far. */
const schedulings = (h: ReturnType<typeof harness>) =>
  h.session.sendToolResponse.mock.calls.flatMap(([a]) => a.functionResponses.map((r: { scheduling: string }) => r.scheduling));

/** The [Continue] messages sent so far. */
const nudges = (h: ReturnType<typeof harness>) =>
  h.session.sendRealtimeInput.mock.calls.map(([a]) => a.text).filter((t): t is string => typeof t === "string" && t.startsWith("[Continue]"));

async function talking(h: ReturnType<typeof harness>) {
  h.ctl.start();
  expect(h.ctl.view.phase).toBe("mic");
  await h.settle();
  expect(h.ctl.view.phase).toBe("talking");
}

describe("a Talk with Vizzy call", () => {
  it("asks for the microphone, then a token, then connects and asks Vizzy to say hello", async () => {
    const h = harness();
    await talking(h);
    expect(h.calls[0]).toEqual({ url: "/api/admin/onboarding/voice/start", body: {}, keepalive: undefined });
    expect(h.deps.connect).toHaveBeenCalledWith("tok", "m", expect.any(Object));
    expect(h.session.sendClientContent).toHaveBeenCalledWith({ turns: [{ role: "user", parts: [{ text: START_MESSAGE }] }], turnComplete: true });
    expect(h.mic.start).toHaveBeenCalled();
    expect(h.ctl.view).toMatchObject({ secondsLeft: 300, callSeconds: 300, problem: null });
  });

  it("writes down both sides, plays Vizzy, and stops Vizzy when talked over", async () => {
    const h = harness();
    await talking(h);
    h.message({ serverContent: { modelTurn: { parts: [{ inlineData: { data: "AAAA", mimeType: "audio/pcm;rate=24000" } }] } } });
    expect(h.player.push).toHaveBeenCalledWith("AAAA");
    h.message(heard("vizzy", "Hi! What do you"));
    h.message(heard("vizzy", " sell?", true));
    h.later(4);
    h.message(heard("member", "Plants,"));
    h.message(heard("member", " mostly."));
    expect(h.ctl.view.transcript).toEqual({
      lines: [{ who: "vizzy", text: "Hi! What do you sell?", atSec: 0 }],
      partial: { who: "member", text: "Plants, mostly.", atSec: 4 },
    });
    h.message({ serverContent: { interrupted: true } });
    expect(h.player.clear).toHaveBeenCalled();
  });

  it("ticks a topic on Vizzy's silent note at once, and answers it silently when its turn ends on a question", async () => {
    const h = harness();
    await talking(h);
    h.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "team", words: "three of us" } }] } });
    expect(h.ctl.view.topics[0]).toMatchObject({ key: "who", state: "done", answer: "A small team" });
    expect(h.ctl.view.topics[1]).toMatchObject({ state: "now" });
    // The answer waits for the end of Vizzy's turn.
    expect(h.session.sendToolResponse).not.toHaveBeenCalled();
    h.message(heard("vizzy", "A small team, lovely. What do you"));
    h.message(heard("vizzy", " run?", true));
    expect(h.session.sendToolResponse).toHaveBeenCalledTimes(1);
    expect(h.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [{ id: "c1", name: "note_answer", response: { ok: true }, scheduling: "SILENT" }],
    });
    // A note that isn't one is answered but changes nothing.
    h.message({ toolCall: { functionCalls: [{ id: "c2", name: "note_answer", args: { topic: "who", choice: "robot" } }] } });
    h.message(heard("vizzy", "And where is it today?", true));
    expect(h.ctl.view.topics[0]).toMatchObject({ answer: "A small team" });
    expect(h.session.sendToolResponse).toHaveBeenLastCalledWith({
      functionResponses: [{ id: "c2", name: "note_answer", response: { ok: true }, scheduling: "SILENT" }],
    });
  });

  it("asks Vizzy to carry on with the open topics when its turn ends on a note and no question", async () => {
    const h = harness();
    await talking(h);
    h.message(heard("member", "There are three of us, we sell plants."));
    h.message({
      toolCall: {
        functionCalls: [
          { id: "c1", name: "note_answer", args: { topic: "who", choice: "team" } },
          { id: "c2", name: "note_answer", args: { topic: "run", choice: "shop" } },
        ],
      },
    });
    h.message(heard("vizzy", "Got it.", true));
    // Nothing yet: the answers wait until Vizzy's voice has played out and the call stayed quiet.
    expect(h.session.sendToolResponse).not.toHaveBeenCalled();
    h.player.playing = true;
    h.later(3);
    h.watch();
    expect(h.session.sendToolResponse).not.toHaveBeenCalled();
    h.player.playing = false;
    h.later(SETTLE_MS / 1000 - 0.25);
    h.watch();
    expect(h.session.sendToolResponse).not.toHaveBeenCalled();
    h.later(0.25);
    h.watch();
    // One answer asks Vizzy to speak: the last, with what is still to ask.
    expect(h.session.sendToolResponse).toHaveBeenCalledTimes(1);
    expect(h.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [
        { id: "c1", name: "note_answer", response: { ok: true }, scheduling: "SILENT" },
        { id: "c2", name: "note_answer", response: { ok: true, open: ["stage", "want"] }, scheduling: "WHEN_IDLE" },
      ],
    });
  });

  it("answers silently once all four are covered, or once Vizzy is wrapping up after [Time]", async () => {
    const all = harness();
    await talking(all);
    all.message({
      toolCall: {
        functionCalls: [
          { id: "a", name: "note_answer", args: { topic: "who", choice: "solo" } },
          { id: "b", name: "note_answer", args: { topic: "run", choice: "app" } },
          { id: "c", name: "note_answer", args: { topic: "stage", choice: "idea" } },
          { id: "d", name: "note_answer", args: { topic: "want", choice: "waitlist" } },
        ],
      },
    });
    all.message(heard("vizzy", "Lovely, that's all I need.", true));
    expect(all.session.sendToolResponse.mock.calls[0]![0].functionResponses.map((r: { scheduling: string }) => r.scheduling)).toEqual([
      "SILENT",
      "SILENT",
      "SILENT",
      "SILENT",
    ]);

    const time = harness();
    await talking(time);
    time.later(240);
    time.tick();
    expect(time.session.sendRealtimeInput).toHaveBeenCalledWith({ text: TIME_MESSAGE });
    time.message({ toolCall: { functionCalls: [{ id: "w", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    time.message(heard("vizzy", "Thanks, I'll show you what I heard.", true));
    expect(time.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [{ id: "w", name: "note_answer", response: { ok: true }, scheduling: "SILENT" }],
    });
  });

  it("answers held notes silently when Vizzy is talked over, and leaves out the calls Live took back", async () => {
    const h = harness();
    await talking(h);
    h.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    h.message(heard("vizzy", "Just you, so"));
    h.message({ serverContent: { interrupted: true } });
    expect(h.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [{ id: "c1", name: "note_answer", response: { ok: true }, scheduling: "SILENT" }],
    });
    h.message({ serverContent: { turnComplete: true } });
    expect(h.session.sendToolResponse).toHaveBeenCalledTimes(1);
    // The founder has the floor: a talked over turn leaves nothing waiting.
    h.later(10);
    h.watch();
    expect(nudges(h)).toEqual([]);

    h.message({ toolCall: { functionCalls: [{ id: "c2", name: "note_answer", args: { topic: "run", choice: "shop" } }] } });
    h.message({ toolCallCancellation: { ids: ["c2"] } });
    h.message(voice);
    h.message(heard("vizzy", "Sorry, go on.", true));
    expect(h.session.sendToolResponse).toHaveBeenCalledTimes(1);
  });

  it("answers held notes silently when the call ends before Vizzy's turn does", async () => {
    const h = harness({ end: { status: 200, body: { learned: true, answers: {} } } });
    await talking(h);
    h.message(heard("member", "Just me"));
    h.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    h.ctl.end();
    expect(h.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [{ id: "c1", name: "note_answer", response: { ok: true }, scheduling: "SILENT" }],
    });
    expect(h.session.sendToolResponse.mock.invocationCallOrder[0]!).toBeLessThan(h.session.close.mock.invocationCallOrder[0]!);
  });

  it("asks Vizzy to carry on once when the call goes quiet after a turn with no question", async () => {
    const h = harness();
    await talking(h);
    h.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    h.message(heard("vizzy", "Just you. What do you run?", true));
    h.message(heard("vizzy", "Mm, lovely.", true));
    h.later(3);
    h.watch();
    expect(nudges(h)).toEqual([]);
    h.later(1);
    h.watch();
    expect(nudges(h)).toEqual(["[Continue] Open topics: run, stage, want"]);
    // Once per quiet.
    h.later(10);
    h.watch();
    expect(nudges(h)).toHaveLength(1);
    // Never in the transcript.
    expect(JSON.stringify(h.ctl.view.transcript)).not.toContain("[Continue]");
  });

  it("starts the quiet again when the founder speaks, and drops it when Vizzy speaks again", async () => {
    const h = harness();
    await talking(h);
    h.message(heard("vizzy", "Lovely.", true));
    h.later(3);
    h.message(heard("member", "Well, the thing is"));
    h.later(3);
    h.watch();
    expect(nudges(h)).toEqual([]);
    h.later(1);
    h.watch();
    expect(nudges(h)).toHaveLength(1);

    // The microphone counts the same, every chunk: a founder who pauses mid answer isn't cut off.
    const mic = harness();
    await talking(mic);
    mic.message(heard("vizzy", "Lovely.", true));
    for (let i = 0; i < 4; i += 1) {
      mic.later(3);
      mic.sound();
      mic.watch();
    }
    expect(nudges(mic)).toEqual([]);
    mic.sound(0.005);
    mic.later(4);
    mic.watch();
    expect(nudges(mic)).toHaveLength(1);

    const again = harness();
    await talking(again);
    again.message(heard("vizzy", "Lovely.", true));
    again.later(2);
    again.message(voice);
    again.later(5);
    again.watch();
    expect(nudges(again)).toEqual([]);
  });

  it("counts the quiet from when Vizzy's voice stops playing", async () => {
    const h = harness();
    await talking(h);
    h.message(heard("vizzy", "Got it, a shop.", true));
    h.player.playing = true;
    h.later(5);
    h.watch();
    expect(nudges(h)).toEqual([]);
    h.player.playing = false;
    h.later(3);
    h.watch();
    expect(nudges(h)).toEqual([]);
    h.later(1);
    h.watch();
    expect(nudges(h)).toHaveLength(1);
  });

  it("never asks after a turn that ends on a question, once all four are covered, while muted, or after [Time]", async () => {
    const asked = harness();
    await talking(asked);
    asked.message(heard("vizzy", "What do you sell?", true));
    asked.later(10);
    asked.watch();
    expect(nudges(asked)).toEqual([]);

    const covered = harness();
    await talking(covered);
    for (const [topic, choice] of [["who", "solo"], ["run", "app"], ["stage", "idea"], ["want", "waitlist"]]) {
      covered.message({ toolCall: { functionCalls: [{ id: topic, name: "note_answer", args: { topic, choice } }] } });
    }
    covered.message(heard("vizzy", "Lovely, thank you.", true));
    covered.later(10);
    covered.watch();
    expect(nudges(covered)).toEqual([]);

    const muted = harness();
    await talking(muted);
    muted.message({ toolCall: { functionCalls: [{ id: "m", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    muted.message(heard("vizzy", "Got it.", true));
    muted.ctl.toggleMute();
    muted.later(10);
    muted.watch();
    expect(nudges(muted)).toEqual([]);
    // Muted, the note goes back silently: Vizzy isn't asked to speak during the pause.
    expect(schedulings(muted)).toEqual(["SILENT"]);
    // Not the moment they unmute either.
    muted.ctl.toggleMute();
    muted.watch();
    expect(nudges(muted)).toEqual([]);
    muted.later(4);
    muted.watch();
    expect(nudges(muted)).toHaveLength(1);

    const time = harness();
    await talking(time);
    time.later(240);
    time.tick();
    time.message(heard("vizzy", "Thanks so much.", true));
    time.later(10);
    time.watch();
    expect(nudges(time)).toEqual([]);
  });

  it("asks at most three times a call", async () => {
    const h = harness();
    await talking(h);
    for (let i = 0; i < 5; i += 1) {
      h.message(voice);
      h.message(heard("vizzy", "Okay.", true));
      h.later(5);
      h.watch();
    }
    expect(nudges(h)).toHaveLength(3);
  });

  it("answers a note that comes while the quiet turn is judged with that turn; a later one waits for Vizzy's next turn", async () => {
    const h = harness();
    await talking(h);
    h.message(heard("member", "It's just me."));
    h.message(heard("vizzy", "Just you, got it.", true));
    h.later(0.5);
    h.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    expect(h.session.sendToolResponse).not.toHaveBeenCalled();
    h.later(1);
    h.watch();
    expect(h.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [{ id: "c1", name: "note_answer", response: { ok: true, open: ["run", "stage", "want"] }, scheduling: "WHEN_IDLE" }],
    });
    // Asked once: a note after that waits for Vizzy's next turn.
    h.message({ toolCall: { functionCalls: [{ id: "c2", name: "note_answer", args: { topic: "run", choice: "shop" } }] } });
    h.later(1);
    h.watch();
    expect(h.session.sendToolResponse).toHaveBeenCalledTimes(1);
    h.message(voice);
    h.message(heard("vizzy", "A shop! Where is it today?", true));
    expect(h.session.sendToolResponse).toHaveBeenLastCalledWith({
      functionResponses: [{ id: "c2", name: "note_answer", response: { ok: true }, scheduling: "SILENT" }],
    });
  });

  it("asks Vizzy to carry on after a turn that was only a note, with no words at all", async () => {
    const h = harness();
    await talking(h);
    h.message(heard("vizzy", "Hi! Who runs it?", true));
    h.sound();
    h.message(heard("member", "Just me."));
    h.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    h.message({ serverContent: { turnComplete: true } });
    h.later(SETTLE_MS / 1000);
    h.watch();
    expect(h.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [{ id: "c1", name: "note_answer", response: { ok: true, open: ["run", "stage", "want"] }, scheduling: "WHEN_IDLE" }],
    });
  });

  it("answers silently when the founder makes a sound before the turn is judged, and never counts Vizzy's own echo", async () => {
    const h = harness();
    await talking(h);
    h.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    h.message(heard("vizzy", "Got it, just you.", true));
    // Its voice coming back through the microphone, while it plays and just after: not the founder.
    h.player.playing = true;
    h.sound();
    h.watch();
    h.player.playing = false;
    h.later(0.1);
    h.sound();
    expect(h.session.sendToolResponse).not.toHaveBeenCalled();
    // A quiet chunk isn't a sound either.
    h.later(0.4);
    h.sound(0.001);
    expect(h.session.sendToolResponse).not.toHaveBeenCalled();
    // The founder starts to answer: the note goes back silently, and nothing asks Vizzy to speak.
    h.sound();
    expect(schedulings(h)).toEqual(["SILENT"]);
    h.later(SETTLE_MS / 1000);
    h.watch();
    expect(schedulings(h)).toEqual(["SILENT"]);
    // If they stop and nobody speaks, [Continue] still comes, counted from their last sound.
    h.later(4 - SETTLE_MS / 1000 - 0.25);
    h.watch();
    expect(nudges(h)).toEqual([]);
    h.later(0.25);
    h.watch();
    expect(nudges(h)).toEqual(["[Continue] Open topics: run, stage, want"]);
  });

  it("judges the turn with a piece of its words that comes after its end", async () => {
    const asked = harness();
    await talking(asked);
    asked.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    asked.message(heard("vizzy", "Got it. Where is it", true));
    asked.message(heard("vizzy", " today?"));
    asked.later(SETTLE_MS / 1000);
    asked.watch();
    expect(schedulings(asked)).toEqual(["SILENT"]);
    asked.later(10);
    asked.watch();
    expect(nudges(asked)).toEqual([]);

    // A late piece after the judgment that turns out to ask something: nothing waits any more.
    const later = harness();
    await talking(later);
    later.message(heard("vizzy", "Lovely. And what do you", true));
    later.later(2);
    later.watch();
    later.message(heard("vizzy", " want first?"));
    later.later(10);
    later.watch();
    expect(nudges(later)).toEqual([]);

    // A late piece never ends the quiet by itself: the call that stalled still gets [Continue].
    const stalled = harness();
    await talking(stalled);
    stalled.message(heard("vizzy", "Just you, got", true));
    stalled.later(2);
    stalled.message(heard("vizzy", " it."));
    stalled.later(2);
    stalled.watch();
    expect(nudges(stalled)).toEqual(["[Continue] Open topics: who, run, stage, want"]);
  });

  it("leaves out what a talked over turn says after it was cut off, and keeps the floor with the founder", async () => {
    const h = harness();
    await talking(h);
    h.message(voice);
    h.message(heard("vizzy", "Just you, so"));
    h.message({ serverContent: { interrupted: true } });
    h.message(heard("vizzy", " lovely."));
    h.message({ serverContent: { turnComplete: true } });
    h.later(10);
    h.watch();
    expect(nudges(h)).toEqual([]);
  });

  it("never takes the note in Vizzy's reply for the last turn's, so Vizzy doesn't ask twice", async () => {
    // The founder's words come late: the microphone heard them.
    const h = harness();
    await talking(h);
    h.message(heard("vizzy", "Lovely.", true));
    h.later(0.5);
    h.sound();
    h.later(2);
    h.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    h.later(1);
    h.watch();
    expect(h.session.sendToolResponse).not.toHaveBeenCalled();
    h.message(voice);
    h.message(heard("vizzy", "Just you, great. What do you run?", true));
    h.message(heard("member", "Just me."));
    expect(schedulings(h)).toEqual(["SILENT"]);

    // The founder's words came, then the note: it waits for the end of the reply.
    const words = harness();
    await talking(words);
    words.message(heard("vizzy", "Lovely.", true));
    words.later(0.5);
    words.message(heard("member", "Just me."));
    words.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    expect(words.session.sendToolResponse).not.toHaveBeenCalled();
    words.message(voice);
    words.later(2);
    words.watch();
    expect(words.session.sendToolResponse).not.toHaveBeenCalled();
    words.message(heard("vizzy", "Just you. What do you run?", true));
    expect(words.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [{ id: "c1", name: "note_answer", response: { ok: true }, scheduling: "SILENT" }],
    });
  });

  it("counts the quiet again from a WHEN_IDLE, so [Continue] doesn't go while Vizzy is answering it", async () => {
    const h = harness();
    await talking(h);
    h.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "solo" } }] } });
    h.message(heard("vizzy", "Got it.", true));
    h.later(SETTLE_MS / 1000);
    h.watch();
    expect(schedulings(h)).toEqual(["WHEN_IDLE"]);
    h.later(4 - SETTLE_MS / 1000);
    h.watch();
    expect(nudges(h)).toEqual([]);
    // Vizzy never spoke: [Continue] as a last resort, once.
    h.later(SETTLE_MS / 1000);
    h.watch();
    expect(nudges(h)).toHaveLength(1);
  });

  it("never sends Vizzy back to a topic noted unclear", async () => {
    const h = harness();
    await talking(h);
    h.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "unclear" } }] } });
    h.message(heard("vizzy", "No problem.", true));
    h.later(SETTLE_MS / 1000);
    h.watch();
    expect(h.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [{ id: "c1", name: "note_answer", response: { ok: true, open: ["run", "stage", "want"] }, scheduling: "WHEN_IDLE" }],
    });

    // Only unclear ones left: nothing asks Vizzy to speak, and the founder can talk about anything.
    const rest = harness();
    await talking(rest);
    for (const [topic, choice] of [["who", "solo"], ["run", "shop"], ["stage", "idea"], ["want", "unclear"]]) {
      rest.message({ toolCall: { functionCalls: [{ id: topic, name: "note_answer", args: { topic, choice } }] } });
    }
    rest.message(heard("vizzy", "That sounds like a big launch.", true));
    expect(schedulings(rest)).toEqual(["SILENT", "SILENT", "SILENT", "SILENT"]);
    rest.later(10);
    rest.watch();
    expect(nudges(rest)).toEqual([]);
  });

  it("asks Vizzy nothing after a request in words, and waits longer after a longer turn", async () => {
    const asked = harness();
    await talking(asked);
    asked.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "run", choice: "shop" } }] } });
    asked.message(heard("vizzy", "Got it, a plant shop. Tell me a bit about where it is today.", true));
    expect(schedulings(asked)).toEqual(["SILENT"]);
    asked.message(heard("member", "Hmm."));
    asked.message(heard("vizzy", "Take your time.", true));
    asked.later(20);
    asked.watch();
    expect(nudges(asked)).toEqual([]);

    const long = harness();
    await talking(long);
    long.message({ toolCall: { functionCalls: [{ id: "c1", name: "note_answer", args: { topic: "who", choice: "team" } }] } });
    long.message(heard("vizzy", "Lovely, so it's you and two friends selling plants online from Leeds.", true));
    long.later(4);
    long.watch();
    expect(schedulings(long)).toEqual(["SILENT"]);
    expect(nudges(long)).toEqual([]);
    long.later(4);
    long.watch();
    expect(nudges(long)).toEqual(["[Continue] Open topics: run, stage, want"]);
  });

  it("counts down from the open connection, says [Time] once with a minute left, and ends at 0", async () => {
    const h = harness({ end: { status: 200, body: { learned: true, answers: {} } } });
    await talking(h);
    h.message(heard("member", "We sell plants"));
    h.later(239);
    h.tick();
    expect(h.ctl.view.secondsLeft).toBe(61);
    expect(h.session.sendRealtimeInput).not.toHaveBeenCalledWith({ text: TIME_MESSAGE });
    h.later(1);
    h.tick();
    h.tick();
    expect(h.session.sendRealtimeInput.mock.calls.filter(([a]) => a.text === TIME_MESSAGE)).toHaveLength(1);
    h.later(60);
    h.tick();
    await h.settle();
    expect(h.ctl.view.phase).toBe("ended");
    expect(h.calls.at(-1)).toMatchObject({ url: "/api/admin/onboarding/conversations/oc_1/end", body: { reason: "time" } });
  });

  it("sends finished lines every few seconds, from where the server is", async () => {
    const h = harness({ turns: [{ status: 200, body: { ok: true, length: 1 } }, { status: 409, body: { error: "out_of_order", length: 0 } }] });
    await talking(h);
    h.message(heard("vizzy", "Hi!", true));
    h.message({ toolCall: { functionCalls: [{ id: "n", name: "note_answer", args: { topic: "run", choice: "shop" } }] } });
    h.flushTimer();
    await h.settle();
    expect(h.calls.at(-1)).toEqual({
      url: "/api/admin/onboarding/conversations/oc_1/turns",
      body: { from: 0, turns: [{ who: "vizzy", text: "Hi!", atSec: 0 }], notes: [{ topic: "run", choice: "shop" }] },
      keepalive: undefined,
    });
    // Nothing new: nothing sent.
    h.flushTimer();
    await h.settle();
    expect(h.calls.filter((c) => c.url.endsWith("/turns"))).toHaveLength(1);
    h.later(3);
    h.message(heard("member", "Hello"));
    h.message({ serverContent: { turnComplete: true } });
    h.flushTimer();
    await h.settle();
    expect(h.calls.at(-1)!.body).toMatchObject({ from: 1, turns: [{ who: "member", text: "Hello", atSec: 3 }], notes: [] });
  });

  it("mutes the microphone and tells Live the audio stopped", async () => {
    const h = harness();
    await talking(h);
    h.ctl.toggleMute();
    expect(h.mic.setMuted).toHaveBeenCalledWith(true);
    expect(h.session.sendRealtimeInput).toHaveBeenCalledWith({ audioStreamEnd: true });
    expect(h.ctl.view.muted).toBe(true);
    h.ctl.toggleMute();
    expect(h.mic.setMuted).toHaveBeenLastCalledWith(false);
    expect(h.ctl.view.muted).toBe(false);
  });

  it("ends on End: stops everything, sends the rest with the line being heard, and shows what the server learned", async () => {
    const h = harness({ end: { status: 200, body: { lengthSec: 80, covered: ["who", "run"], answers: { who: "solo", run: "shop" }, learned: true } } });
    await talking(h);
    h.message({ toolCall: { functionCalls: [{ id: "n", name: "note_answer", args: { topic: "who", choice: "team" } }] } });
    h.message(heard("vizzy", "Hi!", true));
    h.later(83);
    h.message(heard("member", "Just me, a plant shop"));
    h.ctl.end();
    expect(h.ctl.view.phase).toBe("ended");
    expect(h.ctl.view.ended).toEqual({ conversationId: "oc_1", seconds: 83, heard: { who: "team" }, learning: true, dropped: false });
    expect(h.mic.close).toHaveBeenCalled();
    expect(h.session.close).toHaveBeenCalled();
    expect(h.track.stop).toHaveBeenCalled();
    expect(h.audioClose).toHaveBeenCalled();
    expect(h.timersRunning()).toBe(0);
    await h.settle();
    expect(h.calls.at(-1)!.body).toEqual({
      from: 0,
      turns: [
        { who: "vizzy", text: "Hi!", atSec: 0 },
        { who: "member", text: "Just me, a plant shop", atSec: 83 },
      ],
      notes: [{ topic: "who", choice: "team" }],
      reason: "person",
    });
    expect(h.ctl.view.ended).toMatchObject({ learning: false, heard: { who: "solo", run: "shop" } });
  });

  it("tries the end once more when learning gave nothing, and keeps the notes if it still can't", async () => {
    const h = harness({ end: { status: 502, body: { error: "learn_failed" } } });
    await talking(h);
    h.message({ toolCall: { functionCalls: [{ id: "n", name: "note_answer", args: { topic: "stage", choice: "idea" } }] } });
    h.message(heard("member", "It's only an idea"));
    h.ctl.end();
    await h.settle();
    expect(h.calls.filter((c) => c.url.endsWith("/end"))).toHaveLength(2);
    expect(h.ctl.view.ended).toMatchObject({ learning: false, heard: { stage: "idea" } });
  });

  it("ends with reason vizzy once Vizzy calls finish_call and its goodbye has played", async () => {
    const h = harness({ end: { status: 200, body: { learned: true, answers: {} } } });
    await talking(h);
    h.message(heard("member", "Thanks!"));
    h.later(5);
    h.message({ toolCall: { functionCalls: [{ id: "n", name: "note_answer", args: { topic: "want", choice: "audience" } }] } });
    h.message({ toolCall: { functionCalls: [{ id: "f", name: "finish_call", args: {} }] } });
    // finish_call is answered at once, with any note still waiting, all silently.
    expect(h.session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [
        { id: "n", name: "note_answer", response: { ok: true }, scheduling: "SILENT" },
        { id: "f", name: "finish_call", response: { ok: true }, scheduling: "SILENT" },
      ],
    });
    await h.settle();
    expect(h.player.drained).toHaveBeenCalled();
    expect(h.ctl.view.phase).toBe("ended");
    expect(h.calls.at(-1)!.body).toMatchObject({ reason: "vizzy" });
  });

  it("says the microphone was blocked, and asks for no token", async () => {
    const h = harness();
    (h.deps.askForMicrophone as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
    h.ctl.start();
    await h.settle();
    expect(h.ctl.view).toMatchObject({ phase: "mic", problem: "blocked" });
    expect(h.calls).toEqual([]);
    expect(h.audioClose).toHaveBeenCalled();
  });

  it.each([
    [429, "voice_used_today", "used_today"],
    [429, "voice_starts_used", "used_today"],
    [409, "too_many_conversations", "full"],
    [503, "unavailable", "unavailable"],
    [403, "not_included", "unavailable"],
  ])("says why a call can't start (%s %s)", async (status, error, problem) => {
    const h = harness({ start: { status, body: { error } } });
    h.ctl.start();
    await h.settle();
    expect(h.ctl.view).toMatchObject({ phase: "mic", problem });
    expect(h.track.stop).toHaveBeenCalled();
    expect(h.deps.connect).not.toHaveBeenCalled();
  });

  it("a connection that drops before anyone spoke says voice isn't available, and closes the call", async () => {
    const h = harness();
    await talking(h);
    h.message(heard("vizzy", "Hi!", true));
    h.close();
    await h.settle();
    expect(h.ctl.view).toMatchObject({ phase: "mic", problem: "unavailable" });
    expect(h.calls.at(-1)).toMatchObject({ url: "/api/admin/onboarding/conversations/oc_1/end", body: { reason: "error" } });
  });

  it("a connection that drops after they spoke ends the call, keeping what was said", async () => {
    const h = harness({ end: { status: 200, body: { learned: true, answers: { who: "solo" } } } });
    await talking(h);
    h.message(heard("member", "Just me"));
    h.close();
    await h.settle();
    expect(h.ctl.view.phase).toBe("ended");
    expect(h.ctl.view.ended).toMatchObject({ dropped: true, learning: false });
    expect(h.calls.at(-1)!.body).toMatchObject({ reason: "error", turns: [{ who: "member", text: "Just me" }] });
  });

  it("a connection that closes before it opens ends the start as a drop, and closes the call once", async () => {
    const h = harness({}, { connect: "pending" });
    h.ctl.start();
    await h.settle();
    expect(h.deps.connect).toHaveBeenCalled();
    expect(h.ctl.view).toMatchObject({ phase: "mic", problem: null });
    // The SDK's connect never settles now: the close itself ends the start.
    h.close();
    expect(h.track.stop).toHaveBeenCalled();
    expect(h.audioClose).toHaveBeenCalled();
    await h.settle();
    expect(h.ctl.view).toMatchObject({ phase: "mic", problem: "unavailable", ended: null });
    expect(h.ends()).toHaveLength(1);
    expect(h.ends()[0]).toMatchObject({ url: "/api/admin/onboarding/conversations/oc_1/end", body: { reason: "error", turns: [] } });
    expect(h.mic.start).not.toHaveBeenCalled();
    expect(h.timersRunning()).toBe(0);
    // And a new call can start.
    h.ctl.start();
    expect(h.ctl.view).toMatchObject({ phase: "mic", problem: null });
  });

  it("an error before the connection opens ends the start as a drop, and the close after it changes nothing", async () => {
    const h = harness({}, { connect: "pending" });
    h.ctl.start();
    await h.settle();
    h.error();
    expect(h.track.stop).toHaveBeenCalled();
    expect(h.audioClose).toHaveBeenCalled();
    await h.settle();
    expect(h.ctl.view).toMatchObject({ phase: "mic", problem: "unavailable" });
    // A browser fires the close right after the error: the call is ended on the server once.
    h.close();
    await h.settle();
    expect(h.ends()).toHaveLength(1);
    expect(h.ends()[0]!.body).toMatchObject({ reason: "error", turns: [] });
    expect(h.ctl.view).toMatchObject({ phase: "mic", problem: "unavailable" });
  });

  it("closes a session the SDK hands over after the start ended, and leaves the screen as it is", async () => {
    const h = harness({}, { connect: "pending" });
    h.ctl.start();
    await h.settle();
    h.close();
    await h.settle();
    h.resolveConnect();
    await h.settle();
    expect(h.session.close).toHaveBeenCalled();
    expect(h.session.sendClientContent).not.toHaveBeenCalled();
    expect(h.mic.start).not.toHaveBeenCalled();
    expect(h.timersRunning()).toBe(0);
    expect(h.ctl.view).toMatchObject({ phase: "mic", problem: "unavailable" });
    expect(h.ends()).toHaveLength(1);
  });

  it("a connection that opens after a wait starts the call as before", async () => {
    const h = harness({}, { connect: "pending" });
    h.ctl.start();
    await h.settle();
    expect(h.ctl.view.phase).toBe("mic");
    h.resolveConnect();
    await h.settle();
    expect(h.ctl.view).toMatchObject({ phase: "talking", problem: null, secondsLeft: 300 });
    expect(h.session.sendClientContent).toHaveBeenCalledWith({ turns: [{ role: "user", parts: [{ text: START_MESSAGE }] }], turnComplete: true });
    expect(h.mic.start).toHaveBeenCalled();
    expect(h.session.close).not.toHaveBeenCalled();
    expect(h.ends()).toEqual([]);
  });

  it("sends what's left as the page closes, with keepalive", async () => {
    const h = harness();
    await talking(h);
    h.message(heard("member", "We open in"));
    h.hidePage();
    expect(h.calls.at(-1)).toEqual({
      url: "/api/admin/onboarding/conversations/oc_1/end",
      body: { from: 0, turns: [{ who: "member", text: "We open in", atSec: 0 }], notes: [], reason: "closed" },
      keepalive: true,
    });
    expect(h.mic.close).toHaveBeenCalled();
    // Nothing after that.
    h.ctl.end();
    h.hidePage();
    expect(h.calls.filter((c) => c.url.endsWith("/end"))).toHaveLength(1);
  });

  it("leaving before the call opened stops the microphone and sends nothing", async () => {
    const h = harness();
    h.ctl.start();
    h.ctl.leave();
    await h.settle();
    expect(h.deps.connect).not.toHaveBeenCalled();
    expect(h.calls).toEqual([]);
    expect(h.track.stop).toHaveBeenCalled();
  });

  it("tries the end again with a wait when it fails, then shows what was learned", async () => {
    const h = harness({ end: [{ status: 500, body: {} }, { status: 429, body: { error: "rate_limited" } }, { status: 200, body: { learned: true, answers: { who: "solo" }, kept: true } }] });
    const waits: number[] = [];
    h.deps.sleep = async (ms: number) => void waits.push(ms);
    await talking(h);
    h.message(heard("member", "Just me"));
    h.ctl.end();
    await h.settle();
    expect(h.calls.filter((c) => c.url.endsWith("/end"))).toHaveLength(3);
    expect(waits).toEqual([1000, 2000]);
    expect(h.ctl.view).toMatchObject({ phase: "ended", ended: { learning: false, heard: { who: "solo" } } });
  });

  it("never links to what Vizzy learned when the end didn't reach the server: the call dropped, its words so far are kept", async () => {
    const h = harness({ end: { status: 500, body: {} } });
    await talking(h);
    h.message(heard("member", "We sell plants"));
    h.ctl.end();
    await h.settle();
    expect(h.calls.filter((c) => c.url.endsWith("/end"))).toHaveLength(4);
    expect(h.ctl.view).toMatchObject({ phase: "mic", problem: "dropped", ended: null });

    // Signed out or refused: trying again won't help, so once.
    const out = harness({ end: { status: 401, body: { error: "unauthorized" } } });
    await talking(out);
    out.message(heard("member", "We sell plants"));
    out.ctl.end();
    await out.settle();
    expect(out.calls.filter((c) => c.url.endsWith("/end"))).toHaveLength(1);
    expect(out.ctl.view).toMatchObject({ phase: "mic", problem: "dropped" });
  });

  it("goes back to the welcome when End is pressed before they said anything: nothing is kept", async () => {
    const h = harness({ end: { status: 200, body: { learned: false, answers: {}, kept: false } } });
    await talking(h);
    h.message(heard("vizzy", "Hi! Tell me about your shop.", true));
    h.later(6);
    h.ctl.end();
    await h.settle();
    expect(h.calls.at(-1)).toMatchObject({ url: "/api/admin/onboarding/conversations/oc_1/end", body: { reason: "person" } });
    expect(h.ctl.view).toMatchObject({ phase: "first", ended: null, problem: null });
    // And a new call can start.
    h.ctl.start();
    expect(h.ctl.view.phase).toBe("mic");
  });

  it("shows no review when the server kept nothing from the member", async () => {
    const h = harness({ end: { status: 200, body: { learned: false, answers: {}, kept: false } } });
    await talking(h);
    h.message(heard("member", "Hello?"));
    h.ctl.end();
    await h.settle();
    expect(h.ctl.view).toMatchObject({ phase: "mic", problem: "unavailable", ended: null });
  });

  it("ends a call whose start came back after the screen went, with keepalive", async () => {
    const h = harness();
    let answer: (r: Response) => void = () => {};
    const real = h.deps.fetch;
    h.deps.fetch = vi.fn((url: string, init: RequestInit) =>
      url.endsWith("/voice/start")
        ? new Promise<Response>((resolve) => {
            answer = resolve;
          })
        : real(url, init),
    );
    h.ctl.start();
    await h.settle();
    h.ctl.leave();
    answer(new Response(JSON.stringify({ conversationId: "oc_2", token: "tok", model: "m", callSeconds: 300 }), { status: 200 }));
    await h.settle();
    expect(h.deps.connect).not.toHaveBeenCalled();
    expect(h.calls.at(-1)).toEqual({ url: "/api/admin/onboarding/conversations/oc_2/end", body: { reason: "error" }, keepalive: true });
  });
});
