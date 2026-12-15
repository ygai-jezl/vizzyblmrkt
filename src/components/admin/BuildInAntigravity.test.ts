import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MakeWorkKeyBodySchema } from "@/lib/work/keys/service";
import { EDITOR_DOOR_WORDS } from "@/lib/sites/words";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@radix-ui/react-dialog", async (orig) => {
  const real = await orig<typeof import("@radix-ui/react-dialog")>();
  // Render the dialog's content inline, so the static markup holds it.
  const Pass = ({ children }: { children?: unknown }) => children as never;
  return { ...real, Portal: Pass };
});

const { BuildInAntigravity, editorKeyRequest } = await import("./BuildInAntigravity");

// Build in Antigravity (SITES_EDITOR_DOOR_ENABLED): the sheet's key request and its four steps.

const door = {
  urls: { mcp: "https://app.fernhill.test/api/mcp/work", rest: "https://app.fernhill.test/api/v2/work", plugin: "https://github.com/acme/yougrow/tree/main/plugins/yougrow" },
  brandName: "Fernhill Plants",
  launch: { id: "spring", name: "Spring plant swap" },
  afterSignIn: "/admin/launches/spring/widget?build=antigravity",
};

describe("the key the sheet makes", () => {
  it("is for Antigravity, opens Sites alone unless Work is ticked, and is a body the keys API takes", () => {
    const body = editorKeyRequest("Spring plant swap");
    expect(body).toMatchObject({ name: "Antigravity: Spring plant swap", app: "antigravity", permissions: ["sites"], sessions: false });
    expect(MakeWorkKeyBodySchema.safeParse(body).success).toBe(true);
    const both = editorKeyRequest("Spring plant swap", true);
    expect(both.permissions).toEqual(["work", "sites"]);
    expect(MakeWorkKeyBodySchema.safeParse(both).success).toBe(true);
  });

  it("records the person's chats in Work when Work is ticked, unless they untick that, and never keeps transcripts", () => {
    expect(editorKeyRequest("Spring plant swap", true)).toMatchObject({ sessions: true, transcripts: false });
    expect(editorKeyRequest("Spring plant swap", true, false)).toMatchObject({ sessions: false, transcripts: false });
    // Recording needs Work: a Sites only key never records, whatever the second tick says.
    expect(editorKeyRequest("Spring plant swap", false, true)).toMatchObject({ sessions: false });
  });
});

describe("the sheet", () => {
  it("shows its four steps, the prompt naming the launch, and what it can and can't do", () => {
    const out = renderToStaticMarkup(createElement(BuildInAntigravity, { open: true, onClose: () => {}, door, ideaWord: "idea" }));
    for (const words of [EDITOR_DOOR_WORDS.keyTitle, EDITOR_DOOR_WORDS.setupTitle, EDITOR_DOOR_WORDS.askTitle, EDITOR_DOOR_WORDS.liveTitle, EDITOR_DOOR_WORDS.makeKey, "Make a key for Fernhill Plants.", "Build the page for my YouGrow idea “Spring plant swap”", "Publish or host anything for you"]) {
      expect(out, words).toContain(words.replace(/'/g, "&#x27;"));
    }
    expect(out).toContain('href="/help/build-in-antigravity"');
    expect(out).not.toContain("{one}");
    expect(out).not.toContain("{brand}");
  });

  it("asks for the key first: the terminal block comes with it, and there's no address to type", () => {
    const out = renderToStaticMarkup(createElement(BuildInAntigravity, { open: true, onClose: () => {}, door, ideaWord: "idea" }));
    expect(out).toContain(EDITOR_DOOR_WORDS.setupWait);
    expect(out).not.toContain("agy mcp add");
    expect(out).not.toContain("without https://");
  });

  it("offers Work as a tick, off, with recording only under it", () => {
    const out = renderToStaticMarkup(createElement(BuildInAntigravity, { open: true, onClose: () => {}, door, ideaWord: "idea" }));
    expect(out).toContain(EDITOR_DOOR_WORDS.workTick);
    expect(out).toMatch(/<input type="checkbox"(?![^>]*checked)[^>]*>/);
    // Recording shows once Work is ticked; the static render starts with Work off.
    expect(out).not.toContain(EDITOR_DOOR_WORDS.recordTick);
  });
});
