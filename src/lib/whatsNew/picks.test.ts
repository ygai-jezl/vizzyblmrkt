import { describe, expect, it } from "vitest";
import type { WhatsNewDraft, WhatsNewDraftLine, WhatsNewDraftPull } from "@/lib/types/whatsNew";
import { changedTicks, pickRows, writtenByDefault } from "./picks";

/** What a person chose on a What's new draft against what YouGrow would have done (Work task 54). The pull requests are made up. */

const pull = (n: number, over: Partial<WhatsNewDraftPull> = {}): WhatsNewDraftPull => ({
  key: `acme-example/app#${n}`,
  repo: "acme-example/app",
  number: n,
  title: `Change ${n}`,
  url: `https://github.com/acme-example/app/pull/${n}`,
  labels: [],
  kind: "feature",
  off: false,
  sortedBy: "ai",
  reason: null,
  why: "",
  evidence: "",
  written: true,
  ticked: null,
  byDefault: true,
  ...over,
});
const OUT = { written: false, ticked: "out" } as const;
const IN = { kind: "fix", written: true, ticked: "in", byDefault: false } as const;
const line = (n: number): WhatsNewDraftLine => ({ id: `L${n}`, pulls: [`acme-example/app#${n}`], title: "", text: "A line.", check: "passed", problems: [], note: "" });
const draft = (pulls: WhatsNewDraftPull[], over: Partial<Pick<WhatsNewDraft, "groups" | "ai" | "lines">> = {}) => ({ pulls, groups: [], ai: [], lines: [], ...over });
const seen = (d: ReturnType<typeof draft>) => pickRows(d).map((r) => [r.pull.number, r.before, r.after, r.changed]);

describe("what a person chose over the default", () => {
  it("is each tick that changed whether a pull request was written about", () => {
    const d = draft([pull(1), pull(2, OUT), pull(3, IN), pull(4, { kind: "internal", written: false, byDefault: false })]);
    expect(seen(d)).toEqual([
      [1, true, true, false],
      [2, true, false, true],
      [3, false, true, true],
      [4, false, false, false],
    ]);
    expect(changedTicks(d)).toBe(2);
  });

  it("is nothing on a draft taken as offered, whatever was ticked to agree with it", () => {
    expect(changedTicks(draft([pull(1), pull(2, { ticked: "in" }), pull(3, { kind: "fix", written: false, byDefault: false, ticked: "out" })]))).toBe(0);
    // Ticks saved and never drafted with changed nothing yet.
    expect(changedTicks(draft([pull(1, { ticked: "out" }), pull(2, { kind: "fix", written: false, byDefault: false, ticked: "in" })]))).toBe(0);
  });

  it("leaves out a pull request with no default kept, and one the sorter never reads", () => {
    const d = draft([pull(1, { ...OUT, byDefault: undefined }), pull(2, { ...IN, kind: "internal", sortedBy: "code", reason: "chore_title" }), pull(3, { ...OUT, sortedBy: "code", reason: "not_analysed" })]);
    expect(pickRows(d)).toEqual([]);
  });

  it("leaves out one the sorter gave no answer for: what it is isn't known", () => {
    expect(pickRows(draft([pull(1, { ...IN, kind: "unclear", reason: "ai_unavailable" }), pull(2, { ...IN, kind: "unclear", reason: "no_answer" })]))).toEqual([]);
    // An answer with nothing to back it is still an answer.
    expect(seen(draft([pull(3, { ...IN, kind: "unclear", reason: "unbacked" })]))).toEqual([[3, false, true, true]]);
  });

  it("leaves out what ships turned off and what is grouped with it: a tick there says it's on now", () => {
    const d = draft([pull(1, { off: true, byDefault: false, ticked: "in" }), pull(2, { byDefault: false }), pull(3, OUT)], { groups: [{ keys: ["acme-example/app#1", "acme-example/app#2"] }] });
    expect(seen(d)).toEqual([[3, true, false, true]]);
  });

  it("reads a kind a person set as a fact: their tick counts only over the rule for that kind", () => {
    // Sorted as internal, then a person said it's a feature: written about by the rule, tick or no tick.
    expect(seen(draft([pull(1, { sortedBy: "person", byDefault: false })]))).toEqual([[1, true, true, false]]);
    expect(seen(draft([pull(1, { sortedBy: "person", byDefault: false, ticked: "in" })]))).toEqual([[1, true, true, false]]);
    // They said it's a fix and ticked it in: the kind is a fact, the tick is the choice.
    expect(seen(draft([pull(1, { ...IN, sortedBy: "person", byDefault: true })]))).toEqual([[1, false, true, true]]);
  });

  it("leaves out a pull request whose line a person took out, which another loop learns from", () => {
    const d = draft([pull(1), pull(2), pull(3, OUT)], { ai: [line(1), line(2)], lines: [line(1)] });
    expect(seen(d)).toEqual([
      [1, true, true, false],
      [3, true, false, true],
    ]);
  });

  it("starts from features and improvements that don't ship turned off", () => {
    expect((["feature", "improvement", "fix", "internal", "unclear"] as const).filter((kind) => writtenByDefault({ kind, off: false }))).toEqual(["feature", "improvement"]);
    expect(writtenByDefault({ kind: "feature", off: true })).toBe(false);
  });

  it("follows what was learned over the kind, and never over one that ships turned off", () => {
    expect(writtenByDefault({ kind: "feature", off: false, pick: "out" })).toBe(false);
    expect(writtenByDefault({ kind: "fix", off: false, pick: "in" })).toBe(true);
    expect(writtenByDefault({ kind: "fix", off: true, pick: "in" })).toBe(false);
  });
});
