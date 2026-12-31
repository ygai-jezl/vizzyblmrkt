import { expect, it, vi } from "vitest";
import { rememberer } from "./remember";

it("remembers the last few answers, even an empty one, but never that it couldn't find out", async () => {
  const remembered = rememberer<string | null>(2);
  const find = vi.fn(async (keep: string | null) => ({ keep }));
  const ask = (key: string, answer: string | null = key) => remembered(key, () => find(answer));
  expect([await ask("a"), await ask("b", null), await ask("a"), await ask("b", null)]).toEqual(["a", null, "a", null]);
  expect(find).toHaveBeenCalledTimes(2);

  await ask("c");
  await ask("b", null);
  expect(find).toHaveBeenCalledTimes(3);
  await ask("a"); // the oldest made room
  expect(find).toHaveBeenCalledTimes(4);

  expect(await remembered("d", async () => null)).toBeNull();
  expect(await ask("d")).toBe("d");
});
