// @vitest-environment jsdom
import { act, createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SITE_PAGE_WORDS } from "@/lib/sites/words";
import { DraftSaved, savedWhen } from "./DraftSaved";

// The page says when its draft last saved, since it saves by itself and nothing said so.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse("2026-12-18T17:00:00Z");

describe("savedWhen", () => {
  it("gives the time today, the day and time before, and the year when it isn't this year", () => {
    expect(savedWhen("2026-12-18T16:42:10Z", NOW, "UTC")).toBe("16:42");
    expect(savedWhen("2026-12-18T00:05:00Z", NOW, "UTC")).toBe("00:05");
    expect(savedWhen("2026-12-17T09:05:00Z", NOW, "UTC")).toBe("17 Dec, 09:05");
    expect(savedWhen("2025-12-17T09:05:00Z", NOW, "UTC")).toBe("17 Dec 2025, 09:05");
  });

  it("tells today from yesterday in the viewer's own time zone", () => {
    const now = Date.parse("2026-12-19T00:10:00Z");
    expect(savedWhen("2026-12-18T23:30:00Z", now, "UTC")).toBe("18 Dec, 23:30");
    // Still the 18th in New York, five hours behind.
    expect(savedWhen("2026-12-18T23:30:00Z", now, "America/New_York")).toBe("18:30");
  });

  it("says nothing for a time that doesn't read", () => {
    expect(savedWhen("not a date", NOW, "UTC")).toBe("");
  });
});

describe("DraftSaved", () => {
  it("says only Draft saved in the server's HTML, which has no time zone to tell the time in", () => {
    const html = renderToStaticMarkup(createElement(DraftSaved, { updatedAt: "2026-12-18T16:42:10Z" }));
    expect(html).toContain(`>${SITE_PAGE_WORDS.draftSaved}<`);
    expect(html).not.toMatch(/\d\d:\d\d/);
  });

  it("takes over the server's HTML without a mismatch, then adds the time", async () => {
    const updatedAt = new Date().toISOString();
    const host = document.createElement("div");
    host.innerHTML = renderToString(createElement(DraftSaved, { updatedAt }));
    document.body.appendChild(host);
    const errors: unknown[] = [];
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(host, createElement(DraftSaved, { updatedAt }), { onRecoverableError: (e) => errors.push(e) });
    });
    expect(errors).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
    expect(host.textContent).toMatch(/^Draft saved \d\d:\d\d$/);
    logged.mockRestore();
    act(() => root!.unmount());
    host.remove();
  });
});
