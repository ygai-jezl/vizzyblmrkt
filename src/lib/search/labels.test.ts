import { describe, expect, it } from "vitest";
import { groupOf, KIND_GROUPS, KIND_LABEL, shownGroups } from "./labels";

describe("the Search card's groups", () => {
  it("leave out Decks while the Raise kit is off, so the card looks as it did before", () => {
    const off = shownGroups({ decks: false }).map((g) => g.label);
    expect(off).not.toContain("Decks");
    expect(off).toEqual(KIND_GROUPS.filter((g) => g.key !== "decks" && g.key !== "voice_chats" && g.key !== "applications").map((g) => g.label));
  });

  it("show Decks last while it is on", () => {
    expect(shownGroups({ decks: true }).map((g) => g.label).at(-1)).toBe("Decks");
    expect(shownGroups({ decks: true })).toHaveLength(KIND_GROUPS.length - 2);
  });

  it("show Applications only while application drafts are on, after Decks", () => {
    expect(shownGroups({ decks: true }).map((g) => g.label)).not.toContain("Applications");
    expect(shownGroups({ decks: true, applications: true }).map((g) => g.label).slice(-2)).toEqual(["Decks", "Applications"]);
    expect(groupOf("raise_application")).toBe("applications");
    expect(KIND_LABEL.raise_application).toBe("Application");
  });

  it("show Voice chats only when the server says the viewer may find them (ADR-0032)", () => {
    expect(shownGroups({ decks: true }).map((g) => g.label)).not.toContain("Voice chats");
    expect(shownGroups({ decks: true, voiceChats: false }).map((g) => g.label)).not.toContain("Voice chats");
    expect(shownGroups({ decks: true, voiceChats: true }).map((g) => g.label).at(-1)).toBe("Voice chats");
    expect(groupOf("voice_chat")).toBe("voice_chats");
    expect(KIND_LABEL.voice_chat).toBe("Voice chat");
  });
});
