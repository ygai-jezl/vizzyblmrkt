import { describe, expect, it } from "vitest";
import { wrenfold } from "./testing/wrenfold";
import type { Release } from "./types";
import { releaseHref, whatChanged, whatIsLeft } from "./vizzy";

/** What Vizzy is told about a release. What it can do to one is in src/lib/canvas/kinds/contentPlan.release.test.ts. Wrenfold Cycles, its people and its numbers are made up. */

const was = wrenfold();
const [quote, paragraph] = was.blocks as [Extract<Release["blocks"][number], { kind: "quote" }>, Extract<Release["blocks"][number], { kind: "words" }>];
const changed = (over: Partial<Release>) => whatChanged(was, wrenfold(over));

describe("what is left on a release", () => {
  it("is what stops an admin approving it, each thing once, then what to look at", () => {
    expect(whatIsLeft(was, "2027-02-01")).toEqual({ toDo: [], look: [] });
    const gaps = wrenfold({ place: "", date: "", blocks: [{ ...quote, agreed: null }, { ...paragraph, text: "It costs [Add the price]. A pass costs [Add the price]!" }], unsure: ["12"] });
    const { toDo, look } = whatIsLeft(gaps, "2027-02-01");
    expect(toDo).toEqual(["Add the place.", "Add the date.", "Ida Marsh hasn't agreed to this quote yet.", "Fill in “[Add the price]”, or take out its square brackets."]);
    expect(look).toEqual(["Check “in 12 villages”. The AI wrote it, and YouGrow can't tell where it came from.", "News has no exclamation marks. Take them out."]);
    expect(whatIsLeft(was, "2027-02-04").look).toEqual(["The first line says 3 February, which has passed."]);
  });

  it("never says whether there is a press contact, which is its page's to say", () => {
    expect(JSON.stringify(whatIsLeft(wrenfold({ place: "" }), "2027-02-01"))).not.toMatch(/press can reach|contact/i);
  });
});

describe("what changed in a release", () => {
  it("is read from the two, in a person's words", () => {
    expect(changed({})).toEqual([]);
    expect(changed({ version: 7, approved: null, unsure: ["12"] })).toEqual([]);
    expect(changed({ headline: "Wrenfold Cycles Sends a Red Van" })).toEqual(["Changed the headline."]);
    expect(changed({ place: "Ashby", date: "2027-02-09", opening: "A van.", blocks: [{ ...quote, words: "Ride." }, { ...paragraph, text: "The van is red." }] })).toEqual(["Changed the place, the day, the first paragraph, 1 paragraph and 1 quote."]);
  });

  it("tells new, gone and moved ones apart", () => {
    const more = ["a", "b"].map((id) => ({ kind: "words" as const, id, text: "A van." }));
    expect(changed({ blocks: [quote, ...more, paragraph] })).toEqual(["Added 2 paragraphs."]);
    expect(changed({ blocks: [paragraph] })).toEqual(["Took out 1 quote."]);
    expect(changed({ blocks: [paragraph, quote] })).toEqual(["Changed the order."]);
    expect(changed({ blocks: [paragraph, { ...quote, words: "Ride." }, more[0]!] })).toEqual(["Changed 1 quote.", "Added 1 paragraph.", "Changed the order."]);
  });
});

it("links to the release's own page", () => {
  expect(releaseHref("ws_1", "plan_1")).toBe("/admin/workspace/ws_1/create/plan_1/release");
});
