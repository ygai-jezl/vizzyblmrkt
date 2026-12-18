import { describe, expect, it } from "vitest";
import { asCard } from "@/components/admin/chat/cardData";
import { allConnectors } from "@/lib/connectors/registry";
import { capNotCheckedWords } from "@/lib/raise/capTableMatch";
import { dashesIn } from "@/lib/content/writingRules";
import { CAP_NOTICE_MAX, CAP_TABLE_COPY } from "./words";

// Round 7 correctness C2: a notice that the numbers went unchecked is shown whole wherever it goes,
// and the chat card shows at most UNCHECKED_MAX characters of it. Every notice this piece and the
// cap table figures piece can put on a card, for every connector's name, none, and the longest name
// a manifest allows, fits, so the card never cuts it off mid sentence.
const TOOLS = [...new Set([...allConnectors().map((m) => m.name), "Ledgerly", "", "N".repeat(60)])];
const NOTICES: Array<[string, (tool: string) => string]> = [
  ["an application's save", CAP_TABLE_COPY.saveNotice],
  ["a new application's name", CAP_TABLE_COPY.nameNotice],
  ["an application Vizzy reads", CAP_TABLE_COPY.readNotice],
  ["an application's save, for a cause that lasts", CAP_TABLE_COPY.saveLastingNotice],
  ["a new application's name, for a cause that lasts", CAP_TABLE_COPY.nameLastingNotice],
  ["an application Vizzy reads, for a cause that lasts", CAP_TABLE_COPY.readLastingNotice],
  ["an application a member reads through Vizzy", () => CAP_TABLE_COPY.memberReadNotice],
  ["a deck or an update", capNotCheckedWords],
];

describe("every notice fits the chat card whole", () => {
  for (const [what, say] of NOTICES) {
    it(what, () => {
      for (const tool of TOOLS) {
        const notice = say(tool);
        expect(notice.length, `${tool}: ${notice}`).toBeLessThanOrEqual(CAP_NOTICE_MAX);
        const card = asCard({ card: { kind: "raise_application", id: "rap_a", url: "/admin/raise/applications/rap_a", title: "Spring", stats: [], warnings: 0, unchecked: notice } });
        expect(card?.unchecked, tool).toBe(notice);
        expect(notice.endsWith("."), tool).toBe(true);
        expect(dashesIn(notice), tool).toEqual([]);
      }
    });
  }

  it("names the tool when it fits, and leaves it out only when it doesn't", () => {
    expect(CAP_TABLE_COPY.saveNotice("Ledgerly")).toBe(
      "We couldn't read all of your cap table in Ledgerly, so some numbers weren't checked. An answer or a name with a number stays out of brand search until you change it while Ledgerly can be read. Check any figures before you share them.",
    );
    expect(CAP_TABLE_COPY.saveNotice("N".repeat(60))).toBe(CAP_TABLE_COPY.saveNotice(""));
    expect(CAP_TABLE_COPY.nameNotice("Ledgerly")).toContain("in Ledgerly");
    expect(CAP_TABLE_COPY.saveLastingNotice("Ledgerly")).toBe(
      "Some of your cap table in Ledgerly can't be read until the reason under From your cap table changes, so some numbers weren't checked and an answer or a name with a number stays out of brand search. Check any figures before you share them.",
    );
    for (const say of [CAP_TABLE_COPY.saveLastingNotice, CAP_TABLE_COPY.nameLastingNotice, CAP_TABLE_COPY.readLastingNotice]) expect(say("Ledgerly")).toContain("in Ledgerly");
    // Round 9 R9-7: true in every case, so it never says opening the application checks them.
    expect(CAP_TABLE_COPY.memberReadNotice).toBe("The numbers in these answers weren't checked against your cap table in this chat. Check any figures before you share them.");
    expect(CAP_TABLE_COPY.memberReadNotice).not.toMatch(/opening|checks them/i);
  });
});
