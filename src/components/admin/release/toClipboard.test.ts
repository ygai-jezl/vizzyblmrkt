import { afterEach, describe, expect, it, vi } from "vitest";
import { toClipboard } from "./toClipboard";

const clipboard = { writeText: vi.fn(async () => undefined), write: vi.fn(async (_items: { parts: Record<string, Blob> }[]) => undefined) };
class Item {
  constructor(readonly parts: Record<string, Blob>) {}
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a copy on the clipboard", () => {
  it("is what was shown, and HTML is both code and something an editor can read", async () => {
    vi.stubGlobal("navigator", { clipboard });
    vi.stubGlobal("ClipboardItem", Item);
    await toClipboard("Words", "text");
    await toClipboard("# Words", "markdown");
    expect(clipboard.writeText.mock.calls).toEqual([["Words"], ["# Words"]]);
    await toClipboard("<h1>Words</h1>", "html");
    const { parts } = clipboard.write.mock.calls[0]![0][0]!;
    expect(Object.keys(parts)).toEqual(["text/html", "text/plain"]);
    expect(await Promise.all(Object.values(parts).map((b) => b.text()))).toEqual(["<h1>Words</h1>", "<h1>Words</h1>"]);
  });

  it("is the code alone in a browser that can't hold both", async () => {
    vi.stubGlobal("navigator", { clipboard });
    vi.stubGlobal("ClipboardItem", undefined);
    await toClipboard("<h1>Words</h1>", "html");
    expect(clipboard.writeText.mock.calls).toEqual([["<h1>Words</h1>"]]);
  });
});
