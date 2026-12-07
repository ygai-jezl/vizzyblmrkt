import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { searchSdkOf } from "./searchIndex";

/**
 * webpack's `__webpack_require__.t` (what a Next build compiles `await import(external)` to), as
 * the built chunk calls it: mode 23 = require it (1), copy its properties into a namespace (2),
 * pass an ES module through (4), pass a promise through (16). Properties are copied only while the
 * value is an object, so a CommonJS module whose exports are a function keeps only `default`.
 */
function webpackNamespace(value: unknown, mode = 23): unknown {
  if (mode & 8) return value;
  if (typeof value === "object" && value) {
    if (mode & 4 && (value as { __esModule?: boolean }).__esModule) return value;
    if (mode & 16 && typeof (value as { then?: unknown }).then === "function") return value;
  }
  const ns: Record<string, unknown> = Object.create(null);
  const leaf = [null, Object.getPrototypeOf({}), Object.getPrototypeOf([]), Object.getPrototypeOf(Object.getPrototypeOf)];
  for (let current: unknown = mode & 2 && value; typeof current === "object" && !leaf.includes(current as object); current = Object.getPrototypeOf(current)) {
    for (const key of Object.getOwnPropertyNames(current)) Object.defineProperty(ns, key, { enumerable: true, get: () => (value as Record<string, unknown>)[key] });
  }
  Object.defineProperty(ns, "default", { enumerable: true, get: () => value });
  return ns;
}

describe("searchSdkOf", () => {
  const real = createRequire(import.meta.url)("@google-cloud/firestore") as Record<string, unknown>;

  it("finds the client in a Next build, where the namespace holds only `default`", () => {
    const ns = webpackNamespace(real) as Record<string, unknown>;
    // The bug this guards: destructuring the names gave undefined ("f is not a constructor").
    expect(ns.Firestore).toBeUndefined();
    const sdk = searchSdkOf(ns);
    expect(sdk.Firestore).toBe(real.Firestore);
    expect(sdk.FieldValue).toBe(real.FieldValue);
    expect(typeof sdk.FieldValue.delete).toBe("function");
  });

  it("finds the client under Node and in tests, where the names are on the module", () => {
    const sdk = searchSdkOf(real);
    expect(sdk.Firestore).toBe(real.Firestore);
    expect(sdk.FieldValue).toBe(real.FieldValue);
  });

  it("fails loudly when the client isn't there", () => {
    expect(() => searchSdkOf({})).toThrow("search_client_missing");
    expect(() => searchSdkOf({ default: {} })).toThrow("search_client_missing");
    expect(() => searchSdkOf(undefined)).toThrow("search_client_missing");
  });
});
