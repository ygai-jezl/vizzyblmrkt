import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseOperatorArgs } from "./operatorCli";

// What the operator scripts take. They delete and move whole brands, so one flag given two ways is
// refused, never read as one of them.
class Exit extends Error {}
const said: string[] = [];
beforeEach(() => {
  said.length = 0;
  vi.spyOn(console, "error").mockImplementation((line) => void said.push(String(line)));
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Exit();
  });
});
afterEach(() => void vi.restoreAllMocks());

const parse = (...argv: string[]) => parseOperatorArgs("a-script", argv, ["tenant", "without"], ["apply"]);

it("reads each flag, and one that may be given again as a list", () => {
  const args = parse("--tenant", "ten_a", "--apply", "--without", "ONE,TWO", "--without", "THREE");
  expect([args.get("tenant"), args.has("apply"), args.all("without"), args.get("by"), args.has("local")]).toEqual(["ten_a", true, ["ONE", "TWO", "THREE"], undefined, false]);
  expect(parse("--tenant", "ten_a", "--tenant", "ten_a").get("tenant")).toBe("ten_a");
});

it("refuses two brands for one", () => {
  const args = parse("--tenant", "ten_a", "--tenant", "ten_b");
  expect(() => args.get("tenant")).toThrow(Exit);
  expect(said).toEqual(["[a-script] --tenant was given 2 times, as ten_a and ten_b. Give it once."]);
});

it.each([
  [["ten_a"], 'Unexpected "ten_a". Flags start with --.'],
  [["--tenant"], "--tenant needs a value."],
  [["--tenant", "--apply"], "--tenant needs a value."],
  [["--force"], "Unknown flag --force. Flags: --tenant, --without, --apply."],
])("refuses %j", (argv, why) => {
  expect(() => parse(...argv)).toThrow(Exit);
  expect(said).toEqual([`[a-script] ${why}`]);
});
