import { describe, expect, it } from "vitest";
import { choicesWait, withKind, withTick } from "./choices";

const IN = { key: "acme-example/app#1", written: true, kind: "feature" as const };
const OUT = { key: "acme-example/app#2", written: false, kind: "fix" as const };

describe("a person's ticks and kinds before Draft again", () => {
  it("keeps what differs from the draft, and nothing once it is put back", () => {
    const one = withTick({}, IN, false);
    expect(one).toEqual({ [IN.key]: "out" });
    const two = withTick(one, OUT, true);
    expect(two).toEqual({ [IN.key]: "out", [OUT.key]: "in" });
    expect(withTick(two, IN, true)).toEqual({ [OUT.key]: "in" });
    expect(withTick(withTick(two, IN, true), OUT, false)).toEqual({});
  });

  it("does the same for a kind", () => {
    const one = withKind({}, OUT, "improvement");
    expect(one).toEqual({ [OUT.key]: "improvement" });
    expect(withKind(one, OUT, "fix")).toEqual({});
  });

  it("says when any wait", () => {
    expect(choicesWait({}, {})).toBe(false);
    expect(choicesWait({ [IN.key]: "out" }, {})).toBe(true);
    expect(choicesWait({}, { [OUT.key]: "feature" })).toBe(true);
  });
});
