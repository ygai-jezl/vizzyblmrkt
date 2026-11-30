import { describe, expect, it } from "vitest";
import { companyReadOnly, personReadOnly, readOnlyFieldDefs } from "./readOnlyFields";
import type { Signup } from "@/lib/types/signup";

const AT = "2026-11-14T10:00:00.000Z";
const catalog = {
  events: [],
  onboardingSteps: [],
  glossary: [],
  entityKinds: [],
  traits: [{ key: "role", type: "string" as const, label: "Role in app", description: "" }, { key: "trial_ends", type: "timestamp" as const, label: "", description: "" }],
  facts: [
    { id: "projects", label: "Projects created", type: "number" as const, unit: null, description: "", source: "" },
    { id: "share", label: "Share of voice", type: "number" as const, unit: "%", description: "", source: "", kind: "brand" },
  ],
};
const app = { id: "pcn_1", name: "Acme App", catalog } as never;

describe("fields from elsewhere", () => {
  it("lists what a brand's launches, products, enrichment and voice chats bring, read only", () => {
    const defs = readOnlyFieldDefs("person", {
      campaigns: [{ id: "camp1", waitlistName: "Spring launch", questions: [{ question_value: "Your role?", optional: true, answer_value: null }], aiConversation: { enabled: true } as never }],
      connections: [app],
    });
    expect(defs.map((d) => [d.label, d.typeLabel, d.source, d.inFilters])).toEqual([
      ["Name, email, phone", "text", "YouGrow", "Search"],
      ["Your role?", "text", "Sign-up answer · Spring launch", "No"],
      ["Stage", "status", "Acme App", "Yes"],
      ["Role in app", "text", "Acme App trait", "No"],
      ["trial_ends", "date", "Acme App trait", "No"],
      ["Projects created", "number", "Acme App fact", "No"],
      ["Company size", "text", "Company enrichment", "No"],
      ["Voice chat", "text", "Sign-up voice chat", "No"],
    ]);
    expect(readOnlyFieldDefs("person", { campaigns: [], connections: [] }).map((d) => d.label)).not.toContain("Voice chat");
    // An unnamed launch, in the words in use.
    const unnamed = { campaigns: [{ id: "camp2", waitlistName: "", questions: [{ question_value: "Your role?", optional: true, answer_value: null }] }], connections: [] };
    expect(readOnlyFieldDefs("person", unnamed)[1]?.source).toBe("Sign-up answer · A launch");
    expect(readOnlyFieldDefs("person", unnamed, { ideas: true })[1]?.source).toBe("Sign-up answer · An idea");
    expect(readOnlyFieldDefs("company", { campaigns: [], connections: [] }).every((d) => d.source === "YouGrow" || d.source === "Company enrichment")).toBe(true);
  });

  it("reads a person's answers from every sign-up, each product's stage, traits and facts, and their company's size", () => {
    const r = personReadOnly({
      signups: [
        {
          signup: { id: "s1", answers: [{ question_value: "Your role?", optional: true, answer_value: "Head of growth" }, { question_value: "Team size?", optional: true, answer_value: " " }] },
          launchName: "Spring launch",
        },
        { signup: { id: "s2", answers: [{ question_value: "Your role?", optional: true, answer_value: "Founder" }] }, launchName: "Autumn launch" },
      ],
      products: [{ connectionId: "pcn_1", productUserId: "pu_1", stage: "activated" }],
      users: [{ id: "pu_1", traits: { role: "admin", trial_ends: AT }, facts: { projects: { value: 9, at: AT }, share: { value: 12, at: AT } } }],
      connections: new Map([["pcn_1", app]]),
      company: { domain: "example.com", profile: { employeeRange: "51-200" } },
    });
    expect(r.values.map((v) => [v.label, v.value, v.source])).toEqual([
      ["Your role?", "Head of growth", "Sign-up answer · Spring launch"],
      ["Your role?", "Founder", "Sign-up answer · Autumn launch"],
      ["Stage", "Activated", "Acme App"],
      ["Role in app", "admin", "Acme App trait"],
      ["trial_ends", AT, "Acme App trait"],
      ["Projects created", "9", "Acme App fact"],
      ["Company size", "51 to 200", "Company enrichment"],
    ]);
    expect(r.values.find((v) => v.label === "trial_ends")?.kind).toBe("time");
    expect(r.voiceChats).toEqual([]);
  });

  it("gives a voice chat's day and size, never what was said or a summary the browser sent", () => {
    // Stored by an older browser: a summary nobody could check, never read now.
    const stored = { completed: true, transcript: [{ role: "user", text: "We export to sheets every Monday" }], summary: "Wants exports to Sheets.", capturedAt: AT, bonusApplied: true } as Signup["aiConversation"];
    const r = personReadOnly({
      signups: [
        {
          signup: {
            id: "s1",
            aiConversation: stored,
          },
          launchName: "Spring launch",
        },
        { signup: { id: "s2", aiConversation: { completed: false, transcript: [], capturedAt: AT, bonusApplied: false } }, launchName: "Autumn launch" },
        // Saved by the old browser code when the call dropped: no words from the person.
        { signup: { id: "s3", aiConversation: { completed: true, transcript: [], capturedAt: AT, bonusApplied: true } }, launchName: "Winter launch" },
      ],
      products: [],
      users: [],
      connections: new Map(),
      company: null,
    });
    expect(r.voiceChats).toEqual([{ signupId: "s1", launchName: "Spring launch", at: AT, turns: 1 }]);
    expect(JSON.stringify(r)).not.toContain("every Monday");
    expect(JSON.stringify(r)).not.toContain("Sheets");
  });

  it("gives AI's summary and topics, and whether Sum up this chat is offered, only when asked for an admin (ADR-0032)", () => {
    const insight = { summary: "Grows herbs on a balcony.", topics: ["What they grow"], model: "m", promptVersion: 1, at: AT, state: "done" as const, tries: 1 };
    const chat = { completed: true, transcript: [{ role: "user" as const, text: "I grow herbs" }], capturedAt: AT, bonusApplied: false, notice: "v1", insight };
    const input = {
      signups: [
        { signup: { id: "s1", aiConversation: chat }, launchName: "Spring sale" },
        { signup: { id: "s2", aiConversation: { ...chat, insight: undefined }, voiceInsightDue: false }, launchName: "Autumn sale" },
      ],
      products: [],
      users: [],
      connections: new Map(),
      company: null,
    };
    // A member, or the switch off: the row as before, and the words never reach the page.
    const member = personReadOnly(input);
    expect(member.voiceChats.map((c) => Object.keys(c).sort())).toEqual([["at", "launchName", "signupId", "turns"], ["at", "launchName", "signupId", "turns"]]);
    expect(JSON.stringify(member)).not.toContain("balcony");
    const admin = personReadOnly({ ...input, insights: { nowMs: Date.parse(AT) } });
    expect(admin.voiceChats.find((c) => c.signupId === "s1")).toMatchObject({ insight: { summary: "Grows herbs on a balcony.", topics: ["What they grow"] }, canSumUp: false });
    expect(admin.voiceChats.find((c) => c.signupId === "s2")).toMatchObject({ insight: null, canSumUp: true });
  });

  it("reads a company's enrichment, only what it has", () => {
    expect(companyReadOnly({ domain: "example.com", profile: { industry: "Software", employeeRange: "11-50", foundedYear: 2019 } }).map((v) => [v.label, v.value])).toEqual([
      ["Industry", "Software"],
      ["Company size", "11 to 50"],
      ["Founded", "2019"],
    ]);
    expect(companyReadOnly({ domain: "example.com", profile: null })).toEqual([]);
  });
});
