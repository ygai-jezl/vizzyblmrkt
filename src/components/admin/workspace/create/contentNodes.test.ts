import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { POST_GAP_WORDS } from "@/lib/content/create/postGapWords";
import { EmailNode, HubNode } from "./contentNodes";

// A card on the canvas says what went wrong in plain words, and never a code of ours.

const card = (Node: typeof EmailNode, warnings: string[]) =>
  renderToStaticMarkup(
    createElement(ReactFlowProvider, null, createElement(Node, { data: { cn: { id: "e1", type: "email", role: "Welcome", channel: "email", status: "generated", body: "Hello.", warnings } } } as unknown as NodeProps)),
  );

describe("a card's warnings", () => {
  it.each([["an email's", EmailNode], ["a hub's", HubNode]])("are in words on %s", (_, Node) => {
    const html = card(Node, ["ideas_unread"]);
    expect(html).toContain(POST_GAP_WORDS.ideas_unread.split(":")[0]!.replace(/'/g, "&#x27;"));
    expect(html).not.toContain("ideas_unread");
    expect(card(Node, [])).not.toContain("⚠");
  });
});
