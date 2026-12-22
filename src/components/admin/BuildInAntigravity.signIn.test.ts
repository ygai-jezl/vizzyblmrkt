// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EDITOR_DOOR_WORDS as W, SIGN_IN_DOOR_WORDS as S } from "@/lib/sites/words";
import { SIGN_IN_LINE_WORDS } from "@/lib/work/keys/screenWords";

// Build in your editor with Sign in with YouGrow (MCP_SIGN_IN_ENABLED, website builder 9): How it
// connects, signing in first, and today's sheet while the switch is off. Made up brands and copies.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@radix-ui/react-dialog", async (orig) => {
  const real = await orig<typeof import("@radix-ui/react-dialog")>();
  const Pass = ({ children }: { children?: unknown }) => children as never;
  return { ...real, Portal: Pass };
});
const fetchMock = vi.fn();
const { BuildInAntigravity } = await import("./BuildInAntigravity");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const repo = { slug: "acme/yougrow", url: "https://github.com/acme/yougrow", folder: "plugins/yougrow" };
const door = {
  urls: { mcp: "https://app.fernhill.test/api/mcp/work", rest: "https://app.fernhill.test/api/v2/work", plugin: "https://github.com/acme/yougrow/tree/main/plugins/yougrow", pluginRepo: repo },
  brandName: "Fernhill Plants",
  launch: { id: "spring", name: "Spring plant swap" },
  afterSignIn: "/admin/launches/spring/widget?build=antigravity",
};

let root: Root | null = null;
function mount(d: Record<string, unknown>) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(BuildInAntigravity, { open: true, onClose: () => {}, door: { ...door, ...d } as never, ideaWord: "idea" })));
  return host;
}
const text = () => document.body.textContent ?? "";
const radio = (name: string, value: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`)!;
const click = (el: HTMLElement) => act(() => el.click());
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("while the switch is off", () => {
  it("is today's sheet: no How it connects, and a key to make first", () => {
    mount({});
    expect(text()).not.toContain(S.choiceTitle);
    expect(document.querySelector('input[name="how"]')).toBeNull();
    expect(button(W.makeKey)).toBeTruthy();
    expect(text()).toContain(W.setupWait);
    expect(text()).not.toContain(S.cantRecord);
  });
});

describe("while Sign in with YouGrow is on", () => {
  it("leads with Sign in with YouGrow: the editor's lines with no key, then how it signs in", () => {
    vi.stubGlobal("fetch", fetchMock);
    mount({ signIn: true });
    expect(text()).toContain(S.choiceTitle);
    expect(radio("how", "sign_in").checked).toBe(true);
    expect(text()).toContain(S.signInAbout);
    expect(text()).toContain(`${S.withKeyAbout} ${S.withKeyRecords}`);
    // Claude Code, as the sheet picks it, with its lines in step 1 and its sign in in step 2.
    expect(text()).toContain("Add YouGrow to Claude Code");
    expect(text()).toContain(SIGN_IN_LINE_WORDS.intro);
    expect(text()).toContain("claude mcp add --transport http --scope user yougrow-sites https://app.fernhill.test/api/mcp/sites");
    expect(text()).not.toContain("yougrow-work https://");
    expect(text()).toContain(S.signInTitle);
    expect(text()).toContain(S.steps.claude_code.replace("{brand}", "Fernhill Plants"));
    expect(text()).toContain(S.connected);
    expect(text()).toContain(S.editorNote);
    // No key, no wait for one, and no recording: that needs With a key.
    expect(button(W.makeKey)).toBeUndefined();
    expect(text()).not.toContain(W.setupWait);
    expect(text()).not.toContain(W.recordTick);
    expect(text()).not.toMatch(/Bearer|YOUGROW_WORK_KEY|Authorization/);
    expect(text()).toContain(S.cantRecord);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("adds Work's server and its sign in when Work is ticked", () => {
    mount({ signIn: true });
    const work = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(work.checked).toBe(false);
    click(work);
    expect(text()).toContain("claude mcp add --transport http --scope user yougrow-work https://app.fernhill.test/api/mcp/work");
    expect(text()).toContain(S.workToo);
  });

  it("changes steps 1 and 2 with the editor: Grok Build's file and its port, Antigravity's code, VS Code's menu", () => {
    mount({ signIn: true });
    click(radio("editor", "cursor"));
    expect(text()).toContain("Add YouGrow to Grok Build (Cursor)");
    // Grok Build's chats aren't recorded with a key either, so neither way promises it.
    expect(text()).not.toContain(S.withKeyRecords);
    expect(text()).not.toContain(S.cantRecord);
    expect(text()).toContain("~/.cursor/mcp.json");
    expect(text()).toContain(S.grokPort);
    expect(text()).toContain(S.steps.cursor.replace("{brand}", "Fernhill Plants"));
    click(radio("editor", "antigravity"));
    expect(text()).toContain("agy mcp add yougrow-sites https://app.fernhill.test/api/mcp/sites");
    expect(text()).toContain(S.antigravityAbout);
    expect(text()).not.toContain(S.grokPort);
    click(radio("editor", "vscode"));
    expect(text()).toContain(S.steps.vscode.replace("{brand}", "Fernhill Plants"));
  });

  it("is today's steps with a key: picking With a key brings the key back, and recording with it", () => {
    mount({ signIn: true });
    click(radio("how", "key"));
    expect(button(W.makeKey)).toBeTruthy();
    expect(text()).toContain(W.setupWait);
    expect(text()).not.toContain(S.cantRecord);
    expect(text()).not.toContain(S.connected);
    expect(text()).not.toContain("claude mcp add");
    click(document.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    expect(text()).toContain(W.recordTick);
  });

  it("starts With a key when the address says so, as after a fresh sign in to make one", () => {
    mount({ signIn: true, how: "key" });
    expect(radio("how", "key").checked).toBe(true);
    expect(button(W.makeKey)).toBeTruthy();
  });

  it("keeps Build in Antigravity, the sheet without Build in your editor, to today's steps with a key", () => {
    mount({ signIn: true, urls: { ...door.urls, pluginRepo: undefined } });
    expect(document.querySelector('input[name="editor"]')).toBeNull();
    expect(document.querySelector('input[name="how"]')).toBeNull();
    expect(text()).not.toContain(S.choiceTitle);
    expect(button(W.makeKey)).toBeTruthy();
    expect(text()).not.toContain("agy mcp add");
  });
});
