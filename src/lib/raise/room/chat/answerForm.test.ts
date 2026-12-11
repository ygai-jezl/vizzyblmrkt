import { describe, expect, it } from "vitest";
import { answerFormStart, questionStatus } from "./answerForm";

/** Where Answer it starts (round 2, M1 on a fresh load): never from an answer the FAQ no longer has. */
const row = (over: Record<string, unknown> = {}) => ({ answer: null, faq: null, joined: false, draft: null, ...over }) as Parameters<typeof answerFormStart>[0];

describe("Answer it's start", () => {
  it("starts a question already in the FAQ from the FAQ's answer as it is now, and says it changed", () => {
    const changed = row({ joined: true, answer: { text: "Answer A", at: "", byYou: true }, faq: { id: "fq_aaaaaaaa", q: "Is there a demo?", answer: "Answer B", byVizzy: false } });
    expect(answerFormStart(changed)).toEqual({ text: "Answer B", faqNow: { id: "fq_aaaaaaaa", q: "Is there a demo?", answer: "Answer B" }, changedSince: true });
    const same = row({ joined: true, answer: { text: "Answer B", at: "", byYou: true }, faq: { id: "fq_aaaaaaaa", q: "Is there a demo?", answer: "Answer B", byVizzy: false } });
    expect(answerFormStart(same).changedSince).toBe(false);
  });

  it("otherwise starts from the team's answer, the FAQ's person answer, Vizzy's draft, then the FAQ's draft", () => {
    expect(answerFormStart(row({ answer: { text: "Ours", at: "", byYou: true }, draft: "Vizzy's" })).text).toBe("Ours");
    expect(answerFormStart(row({ faq: { id: "fq_aaaaaaaa", q: "q", answer: "A person's", byVizzy: false }, draft: "Vizzy's" })).text).toBe("A person's");
    expect(answerFormStart(row({ faq: { id: "fq_aaaaaaaa", q: "q", answer: "FAQ draft", byVizzy: true }, draft: "Vizzy's" })).text).toBe("Vizzy's");
    expect(answerFormStart(row({ faq: { id: "fq_aaaaaaaa", q: "q", answer: "FAQ draft", byVizzy: true } })).text).toBe("FAQ draft");
    expect(answerFormStart(row()).text).toBe("");
    expect(answerFormStart(row()).faqNow).toBeNull();
  });
});

describe("a question's status on the person page (dev check, 11 Dec)", () => {
  const base = { outcome: "handed_off", declineKind: null, labels: [], answer: null } as unknown as Parameters<typeof questionStatus>[0];
  it("says the team answered once they have, never Not answered beside their answer", () => {
    expect(questionStatus(base)).toBe("Not answered");
    expect(questionStatus({ ...base, answer: { text: "Yes, on a call.", at: "2026-12-11T10:00:00.000Z", byYou: true } })).toBe("Answered by your team");
    expect(questionStatus({ ...base, outcome: "capped", answer: { text: "Yes.", at: "2026-12-11T10:00:00.000Z", byYou: false } })).toBe("Answered by your team");
    expect(questionStatus({ ...base, outcome: "capped" })).toBe("Over the cap");
  });

  it("keeps how Ask the room itself answered or turned one down", () => {
    expect(questionStatus({ ...base, outcome: "answered", labels: ["From Acme's FAQ"] })).toBe("Answered · From Acme's FAQ");
    expect(questionStatus({ ...base, outcome: "declined", declineKind: "terms" })).toContain("Turned down");
  });
});
