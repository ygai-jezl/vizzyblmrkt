import { describe, expect, it } from "vitest";
import { workHookItem } from "./review";

// The Review card for a key whose hook needs updating: an Antigravity key's line installs for
// Antigravity (website builder slice 4), so following it never touches the Claude Code hook.

const hook = { alert: "caught" as const, at: "2026-12-14T10:00:00.000Z", scan: null };

describe("the hook's Review card", () => {
  it("gives a Claude Code key the Claude Code line, and an Antigravity key its own", () => {
    const claude = workHookItem({ id: "wk_laptopaaaaaaaaaaaaaa", name: "Laptop", app: "claude_code", hook }, "Europe/London", "https://app.hearth.example");
    expect(claude?.work).toMatchObject({ kind: "hook_old", line: "npx -y @yougrowai/node@0.8.0 work-hook install https://app.hearth.example" });
    expect(claude?.detail).toBe("Update it in your own terminal: npx -y @yougrowai/node@0.8.0 work-hook install https://app.hearth.example");

    const ag = workHookItem({ id: "wk_studioaaaaaaaaaaaaaa", name: "Studio Mac", app: "antigravity", hook }, "Europe/London", "https://app.hearth.example");
    expect(ag?.work).toMatchObject({ kind: "hook_old", line: "npx -y @yougrowai/node@0.8.0 work-hook install https://app.hearth.example --for antigravity" });
    expect(ag?.detail).toBe("Update it in your own terminal: npx -y @yougrowai/node@0.8.0 work-hook install https://app.hearth.example --for antigravity");
  });

  it("shows nothing for a key whose hook is fine", () => {
    expect(workHookItem({ id: "wk_laptopaaaaaaaaaaaaaa", name: "Laptop", app: "antigravity", hook: null }, "Europe/London", "https://app.hearth.example")).toBeNull();
  });
});
