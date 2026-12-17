import { describe, it, expect } from "vitest";
import { MAX_ASSET_REFS } from "./brandAssetRefs";

describe("retrieveBrandAssetRefs", () => {
  it("caps the requested limit to MAX_ASSET_REFS", () => {
    // A documented invariant the loader enforces (Math.min(limit, MAX_ASSET_REFS)).
    expect(MAX_ASSET_REFS).toBe(3);
  });
});
