import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MakeWorkKeyBodySchema } from "@/lib/work/keys/service";
import { EDITOR_DOOR_WORDS, MORE_EDITORS_WORDS } from "@/lib/sites/words";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@radix-ui/react-dialog", async (orig) => {
  const real = await orig<typeof import("@radix-ui/react-dialog")>();
  // Render the dialog's content inline, so the static markup holds it.
  const Pass = ({ children }: { children?: unknown }) => children as never;
  return { ...real, Portal: Pass };
});

const { BuildInAntigravity, editorKeyRequest, recordsChats } = await import("./BuildInAntigravity");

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

describe("Build in your editor (website builder 8, SITES_MORE_EDITORS_ENABLED)", () => {
  const repo = { slug: "acme/yougrow", url: "https://github.com/acme/yougrow", folder: "plugins/yougrow" };
  const more = { ...door, urls: { ...door.urls, pluginRepo: repo } };
  const render = (d: typeof door & { editor?: "antigravity" | "claude_code" | "cursor" | "vscode" }) => renderToStaticMarkup(createElement(BuildInAntigravity, { open: true, onClose: () => {}, door: d, ideaWord: "idea" }));

  it("is today's sheet while the switch is off", () => {
    const out = render(door);
    expect(out).toContain(EDITOR_DOOR_WORDS.title);
    expect(out).not.toContain(`>${MORE_EDITORS_WORDS.editorTitle}</legend>`);
    expect(out).not.toContain('type="radio"');
    expect(out).toContain(EDITOR_DOOR_WORDS.setupTitle);
    expect(out).toContain('href="/help/build-in-antigravity"');
  });

  it("offers the four editors, with Claude Code picked unless the address names another", () => {
    const out = render(more);
    expect(out).toContain(MORE_EDITORS_WORDS.title);
    expect(out).toContain(`>${MORE_EDITORS_WORDS.editorTitle}</legend>`);
    for (const name of ["Antigravity", "Claude Code", "Grok Build (Cursor)", "VS Code"]) expect(out, name).toContain(`>${name}</span>`);
    for (const about of Object.values(MORE_EDITORS_WORDS.about)) expect(out, about).toContain(about);
    expect(out).toMatch(/<input type="radio" name="editor" checked="" value="claude_code"/);
    expect(out).toContain("Set up Claude Code");
    expect(out).toContain("tasks, plans and the Log, for when you also plan your work in Claude Code");
    expect(out).toContain('href="/help/build-in-your-editor"');
    expect(out).toContain(MORE_EDITORS_WORDS.help);
    const vscode = render({ ...more, editor: "vscode" });
    expect(vscode).toMatch(/<input type="radio" name="editor" checked="" value="vscode"/);
    expect(vscode).toContain("Set up VS Code");
    // The step waits for the key whichever editor is picked.
    expect(vscode).toContain(EDITOR_DOOR_WORDS.setupWait);
  });

  it("makes the key for the picked editor, named for it, and records chats only where Work records them", () => {
    expect(["antigravity", "claude_code", "cursor", "vscode"].filter((e) => recordsChats(e as never))).toEqual(["antigravity", "claude_code"]);
    const claude = editorKeyRequest("Rare plant box", true, true, "claude_code");
    expect(claude).toMatchObject({ name: "Claude Code: Rare plant box", app: "claude_code", permissions: ["work", "sites"], sessions: true });
    expect(editorKeyRequest("Rare plant box", true, true, "cursor")).toMatchObject({ name: "Grok Build (Cursor): Rare plant box", app: "cursor", sessions: false });
    const vscode = editorKeyRequest("Rare plant box", true, true, "vscode");
    expect(vscode).toMatchObject({ name: "VS Code: Rare plant box", app: "vscode", sessions: false });
    for (const body of [claude, vscode, editorKeyRequest("Rare plant box", false, true, "cursor")]) expect(MakeWorkKeyBodySchema.safeParse(body).success, body.app).toBe(true);
  });
});
