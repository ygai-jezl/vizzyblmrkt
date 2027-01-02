import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { ANSWERS_WORDS, COUNT_WORDS, PROGRESS_WORDS, STEP_WORDS } from "@/lib/ideas/signalWords";
import { ANSWER_KINDS, QUESTION_COPY } from "@/lib/waitlist/questionWords";

/**
 * Counting what happens after people join (Work task 87, IDEA_SIGNALS_ENABLED) on the help page: what a
 * step counts, counts typed by hand, and asking a price. A server switch, so each case loads the
 * modules afresh.
 */
async function load(on: boolean, more: Record<string, string> = {}) {
  vi.resetModules();
  for (const name of ["NEXT_PUBLIC_HELP_PAGES_ENABLED", "NEXT_PUBLIC_NAV_V2_ENABLED", "LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED"]) vi.stubEnv(name, "true");
  vi.stubEnv("IDEA_SIGNALS_ENABLED", on ? "true" : "");
  for (const [name, value] of Object.entries(more)) vi.stubEnv(name, value);
  const { helpPageMarkdown } = await import("./agentFiles");
  return helpPageMarkdown("launch-and-waitlist", "https://app.example.com")!;
}

describe("the help on counting what happens next", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("off: says YouGrow doesn't count the steps yet, and compares as it did", async () => {
    const md = await load(false);
    expect(md).toContain("YouGrow doesn't count them for you yet.");
    expect(md).toContain("the line under it is the share of the step before");
    for (const words of ["## Count what happens next", "## Ask people something", COUNT_WORDS.add, QUESTION_COPY.how, PROGRESS_WORDS.title]) expect(md, words).not.toContain(words);
  });

  it("on: says what a step counts, how to type a count and how to ask a price, in the screens' own words", async () => {
    const md = await load(true);
    expect(md).not.toContain("YouGrow doesn't count them for you yet.");
    for (const words of [
      "## Count what happens next",
      STEP_WORDS.counts,
      STEP_WORDS.once,
      STEP_WORDS.twice,
      STEP_WORDS.isYes,
      STEP_WORDS.noProduct,
      PROGRESS_WORDS.title,
      PROGRESS_WORDS.notCounted,
      PROGRESS_WORDS.notPicked,
      COUNT_WORDS.title,
      COUNT_WORDS.add,
      COUNT_WORDS.full,
      "## Ask people something as they join",
      QUESTION_COPY.how,
      QUESTION_COPY.health,
      ...ANSWER_KINDS.map((k) => k.label),
      ANSWERS_WORDS.title,
      "then its own steps, how close it is to its yes, and what it costs",
      "Your shop or app doesn't send that action any more. Pick another one for the step.",
    ]) expect(md, words).toContain(words);
    const { HELP_BODIES } = await import("@/components/help/bodies");
    const html = renderToStaticMarkup(HELP_BODIES["launch-and-waitlist"]!({}));
    for (const id of ["count", "questions"]) expect(html).toContain(`id="${id}"`);
  });

  it("needs the lines, as the steps are one of them", async () => {
    expect(await load(true, { IDEA_OFFER_ENABLED: "" })).not.toContain("Count what happens next");
  });

  it("keeps house style", async () => {
    const [on, off] = [await load(true), await load(false)];
    expect(dashesIn(on)).toEqual([]);
    expect(aiTellsIn(on).sort()).toEqual(aiTellsIn(off).sort());
  });
});
