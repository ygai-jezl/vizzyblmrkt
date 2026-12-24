import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WHATS_NEW_WORDS as W } from "@/lib/whatsNew/words";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

const { ApproveButton, ChoicesWait } = await import("./WhatsNewCard");

/** Approve on the What's new card: it never approves a section written without a person's ticks. */

const button = (over: Partial<Parameters<typeof ApproveButton>[0]> = {}) =>
  renderToStaticMarkup(createElement(ApproveButton, { busy: false, empty: false, editing: false, waiting: false, whyId: "why-1", onApprove: () => undefined, ...over }));

describe("Approve on the What's new card", () => {
  it("is ready when nothing waits", () => {
    expect(button()).not.toContain("disabled=\"\"");
    expect(renderToStaticMarkup(createElement(ChoicesWait, { id: "why-1", waiting: false }))).not.toContain(W.approveWaits);
  });

  it("waits while ticks or kinds are not used yet, and says why", () => {
    const html = button({ waiting: true });
    expect(html).toContain("disabled=\"\"");
    const why = renderToStaticMarkup(createElement(ChoicesWait, { id: "why-1", waiting: true }));
    expect(why).toContain("Draft again to use that, or put it back, then approve.");
    expect(html).toContain('aria-describedby="why-1"');
    expect(why).toContain('id="why-1"');
  });

  it("still waits while lines are being edited, while busy and with nothing to approve", () => {
    for (const over of [{ editing: true }, { busy: true }, { empty: true }]) expect(button(over)).toContain("disabled=\"\"");
  });
});
