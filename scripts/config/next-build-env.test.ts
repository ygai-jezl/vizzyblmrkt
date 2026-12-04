import { describe, expect, it, vi } from "vitest";

const spawned = vi.hoisted(() => ({ calls: 0 }));
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  const count =
    <A extends unknown[], R>(fn: (...args: A) => R) =>
    (...args: A): R => {
      spawned.calls += 1;
      return fn(...args);
    };
  return { ...real, spawnSync: count(real.spawnSync), spawn: count(real.spawn), execSync: count(real.execSync), execFileSync: count(real.execFileSync) };
});

describe("next.config.ts under Vitest", () => {
  it("runs no git and gives empty build values", async () => {
    const { default: nextConfig } = await import("../../next.config");
    expect(nextConfig.env).toEqual({ BUILD_COMMIT: "", BUILD_REPO: "", BUILD_BRANCH: "", BUILD_FROM: "", BUILD_SWITCHES: "" });
    expect(spawned.calls).toBe(0);
    // Still a plain object: the header tests call headers() on it.
    expect(typeof nextConfig.headers).toBe("function");
  });
});
