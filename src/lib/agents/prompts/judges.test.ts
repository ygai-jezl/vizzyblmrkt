import { describe, expect, it } from "vitest";
import { getPrompt, listPrompts } from "./registry";

/**
 * Judges are the check against a bad change, never its advocate (harness step 3, the sceptical
 * judges): no prompt that judges may tell the model to default to yes, or show "safe":true as the
 * answer to copy. The code reading a verdict already fails closed (only an explicit true counts);
 * this keeps the words from leaning the other way.
 */
const LEANS_YES = [/default(s)?\s+to\s+safe/i, /safe\s*=\s*true\s+unless/i, /"safe"\s*:\s*true/i, /when (in doubt|unsure)[^.]*\b(safe|approve|adopt|accept)\b(?![^.]*\bnot\b)/i];

describe("judge prompts", () => {
  const judges = listPrompts().filter((p) => /judge|verdict/i.test(p.id));

  it("finds the judges it guards", () => {
    expect(judges.map((p) => p.id)).toEqual(expect.arrayContaining(["content.post_pattern_judge", "content.brand_fit_judge", "signals.judge_found"]));
  });

  it("never tells a judge to lean towards yes", () => {
    for (const p of judges) for (const re of LEANS_YES) expect(p.template, `${p.id} matches ${re}`).not.toMatch(re);
  });

  it("tells the post pattern judge to say not safe when unsure", () => {
    const p = getPrompt("content.post_pattern_judge");
    expect(p.version).toBeGreaterThanOrEqual(2);
    expect(p.template).toContain("Answer safe=false when you are unsure");
    expect(p.template).toContain('{"safe":false,');
  });
});
