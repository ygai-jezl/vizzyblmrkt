import { describe, expect, it } from "vitest";
import { PAGE_PICTURE_LIMITS } from "@/lib/sites/blocks/pictures";
import { climbPictureLadder, isPictureType, PICTURE_MAX_WIDTH, PICTURE_TARGET_BYTES, pictureAttempts, pictureFileName, pictureSize, type PictureStep } from "./pictureShrink";

const MB = 1024 * 1024;

describe("pictureSize", () => {
  it("never draws a picture larger, and keeps its shape", () => {
    expect(pictureSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(pictureSize(4000, 3000)).toEqual({ width: PICTURE_MAX_WIDTH, height: 1500 });
    expect(pictureSize(4000, 3000, 1200)).toEqual({ width: 1200, height: 900 });
  });

  it("keeps a tall picture within the tallest a page picture may be", () => {
    expect(pictureSize(1000, 8000)).toEqual({ width: 512, height: PAGE_PICTURE_LIMITS.height });
  });

  it("has no size for a picture without one", () => {
    expect(pictureSize(0, 100)).toBeNull();
    expect(pictureSize(100, Number.NaN)).toBeNull();
  });
});

describe("pictureAttempts", () => {
  it("always draws a JPEG again, so a phone photo turns the right way up and loses its details", () => {
    const steps = pictureAttempts({ type: "image/jpeg", opaque: true, width: 800, height: 600 });
    expect(steps).not.toContain("original");
    expect(steps.every((s) => s !== "original" && s.mime === "image/jpeg")).toBe(true);
    expect(steps.map((s) => (s === "original" ? 0 : s.maxWidth))).toEqual([2000, 2000, 1600, 1200]);
  });

  it("tries an opaque PNG or WebP as it is first, when it already fits", () => {
    expect(pictureAttempts({ type: "image/png", opaque: true, width: 800, height: 600 })[0]).toBe("original");
    expect(pictureAttempts({ type: "image/webp", opaque: true, width: 3000, height: 600 })[0]).not.toBe("original");
  });

  it("keeps see-through parts: a transparent picture stays a PNG and only gets narrower", () => {
    const steps = pictureAttempts({ type: "image/webp", opaque: false, width: 3000, height: 2000 });
    expect(steps).toEqual([
      { maxWidth: 2000, mime: "image/png" },
      { maxWidth: 1600, mime: "image/png" },
      { maxWidth: 1200, mime: "image/png" },
    ]);
    expect(pictureAttempts({ type: "image/png", opaque: false, width: 900, height: 600 })[0]).toBe("original");
  });
});

describe("climbPictureLadder", () => {
  const steps: PictureStep[] = ["original", { maxWidth: 2000, mime: "image/jpeg", quality: 0.85 }, { maxWidth: 1200, mime: "image/jpeg", quality: 0.8 }];
  const sizes = (list: Array<number | null>) => {
    const tried: PictureStep[] = [];
    const encode = async (step: PictureStep) => {
      tried.push(step);
      const size = list[tried.length - 1];
      return size === null || size === undefined ? null : { size };
    };
    return { tried, encode };
  };

  it("stops at the first result within the target", async () => {
    const { tried, encode } = sizes([3 * MB, PICTURE_TARGET_BYTES, 10]);
    const out = await climbPictureLadder(steps, encode);
    expect(out).toEqual({ step: steps[1], result: { size: PICTURE_TARGET_BYTES } });
    expect(tried).toHaveLength(2);
  });

  it("sends the smallest result within the upload limit when none reaches the target", async () => {
    const out = await climbPictureLadder(steps, sizes([3 * MB, 2 * MB, 2.5 * MB]).encode);
    expect(out).toEqual({ step: steps[1], result: { size: 2 * MB } });
  });

  it("says too big when nothing fits the limit, and unreadable when a step can't be drawn", async () => {
    expect(await climbPictureLadder(steps, sizes([5 * MB, 5 * MB, PAGE_PICTURE_LIMITS.bytes + 1]).encode)).toBe("too_big");
    expect(await climbPictureLadder(steps, sizes([5 * MB, null]).encode)).toBe("unreadable");
  });
});

describe("isPictureType and pictureFileName", () => {
  it("takes PNG, JPG and WebP only", () => {
    expect(["image/png", "image/jpeg", "image/webp"].every(isPictureType)).toBe(true);
    expect(isPictureType("image/gif")).toBe(false);
    expect(isPictureType("image/svg+xml")).toBe(false);
  });

  it("keeps the picked name without its folder or old extension", () => {
    expect(pictureFileName("C:\\photos\\Fern on sill.HEIC", "image/jpeg")).toBe("Fern on sill.jpg");
    expect(pictureFileName("/tmp/leaf.webp", "image/webp")).toBe("leaf.webp");
    expect(pictureFileName(".png", "image/png")).toBe("Page picture.png");
    expect(pictureFileName(`${"a".repeat(300)}.png`, "image/png")).toHaveLength(200);
  });
});
