import { afterEach, describe, expect, it, vi } from "vitest";
import { isMainBrand, mainBrandId } from "./mainBrand";

afterEach(() => vi.unstubAllEnvs());

describe("the main brand", () => {
  it("is the one the copy names, and nobody when it names none", () => {
    vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", " ten_main ");
    expect(mainBrandId()).toBe("ten_main");
    expect(isMainBrand("ten_main")).toBe(true);
    expect(isMainBrand("ten_other")).toBe(false);
    for (const unset of ["", "  "]) {
      vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", unset);
      expect(mainBrandId()).toBeNull();
      expect(isMainBrand("")).toBe(false);
      expect(isMainBrand("ten_main")).toBe(false);
    }
  });
});
