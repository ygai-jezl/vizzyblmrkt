import { afterEach, describe, expect, it, vi } from "vitest";
import { DrawingBusyError, inTurn } from "./queue";

/** A slide being drawn, that ends when the test says so. */
function slide() {
  const log: string[] = [];
  let end!: (error?: Error) => void;
  const drawn = new Promise<string>((resolve, reject) => (end = (error) => (error ? reject(error) : resolve("a slide"))));
  return { log, end, draw: vi.fn(() => drawn) };
}
const soon = () => new Promise((resolve) => setImmediate(resolve));

afterEach(() => vi.useRealTimers());

describe("drawing slides in turn", () => {
  it("draws one at a time, in the order they were asked for", async () => {
    const [a, b, c] = [slide(), slide(), slide()];
    const all = [a, b, c].map((s) => inTurn(s.draw));
    await soon();
    expect([a, b, c].map((s) => s.draw.mock.calls.length)).toEqual([1, 0, 0]);
    a.end();
    await soon();
    expect([a, b, c].map((s) => s.draw.mock.calls.length)).toEqual([1, 1, 0]);
    b.end();
    c.end();
    expect(await Promise.all(all)).toEqual(["a slide", "a slide", "a slide"]);
  });

  it("goes on to the next when one fails, and tells only the one who asked", async () => {
    const [a, b] = [slide(), slide()];
    const [first, second] = [inTurn(a.draw), inTurn(b.draw)];
    a.end(new Error("no font"));
    b.end();
    await expect(first).rejects.toThrow("no font");
    await expect(second).resolves.toBe("a slide");
  });

  it("goes on to the next when one hangs", async () => {
    vi.useFakeTimers();
    const [stuck, next] = [slide(), slide()];
    const first = inTurn(stuck.draw);
    void inTurn(next.draw);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(next.draw).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(next.draw).toHaveBeenCalledTimes(1);
    stuck.end();
    next.end();
    await expect(first).resolves.toBe("a slide");
  });

  it("says it's busy when 40 are waiting, and has room again once they are drawn", async () => {
    const one = slide();
    const all = Array.from({ length: 40 }, () => inTurn(one.draw));
    await expect(inTurn(one.draw)).rejects.toBeInstanceOf(DrawingBusyError);
    one.end();
    await Promise.all(all);
    await expect(inTurn(one.draw)).resolves.toBe("a slide");
  });
});
