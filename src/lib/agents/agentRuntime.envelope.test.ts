import { describe, it, expect } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";
import { contextEnvelope } from "./agentRuntime";
import { shellChatContext } from "@/lib/nav/vizzy";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", userId: "u1", source: "idtoken" };

/**
 * The agent now reads `[ctx:{...}]` as one JSON object (context_envelope.py). This keeps the older
 * engines' non-greedy `\{.*?\}\]`, the stricter of the two, so every value still reaches them whole.
 */
function parse(envelope: string): Record<string, unknown> {
  const m = /^\s*\[ctx:(\{.*?\})\]\s*/s.exec(envelope);
  if (!m) throw new Error(`no envelope in ${envelope}`);
  return JSON.parse(m[1]!) as Record<string, unknown>;
}

describe("contextEnvelope page context", () => {
  it("carries the page the admin is on", () => {
    const env = contextEnvelope(ctx, "t1", "fast", { page: "Launches › Fernlight Beta › Signups", campaignId: "c1" });
    expect(parse(env)).toMatchObject({ page: "Launches › Fernlight Beta › Signups", campaignId: "c1", tenantId: "ten_A" });
    expect(env).toContain("[mode:fast]");
  });

  it("leaves page out when there is none", () => {
    expect(parse(contextEnvelope(ctx, "t1", undefined, { page: null }))).not.toHaveProperty("page");
  });

  it("carries the programme and plan in view (nav v2 phase 4)", () => {
    const env = contextEnvelope(ctx, "t1", undefined, { workspaceId: "ws1", planId: "8e1ad6e8-afb0-4f3b-bb62-5102b5bcd7b2" });
    expect(parse(env)).toMatchObject({ workspaceId: "ws1", planId: "8e1ad6e8-afb0-4f3b-bb62-5102b5bcd7b2" });
    expect(parse(contextEnvelope(ctx, "t1"))).not.toHaveProperty("workspaceId");
  });
});


describe("contextEnvelope journey in view (journey styles)", () => {
  it("carries a journey, keeps an empty one (it clears the last), and leaves out none", () => {
    expect(parse(contextEnvelope(ctx, "t1", undefined, { connectionId: "pcn_1", journeyId: "lcj_1" }))).toMatchObject({
      connectionId: "pcn_1",
      journeyId: "lcj_1",
    });
    expect(parse(contextEnvelope(ctx, "t1", undefined, { journeyId: "" }))).toHaveProperty("journeyId", "");
    expect(parse(contextEnvelope(ctx, "t1", undefined, { journeyId: null }))).not.toHaveProperty("journeyId");
    expect(parse(contextEnvelope(ctx, "t1"))).not.toHaveProperty("journeyId");
    // The launch the same way.
    expect(parse(contextEnvelope(ctx, "t1", undefined, { campaignId: "" }))).toHaveProperty("campaignId", "");
    expect(parse(contextEnvelope(ctx, "t1", undefined, { campaignId: null }))).not.toHaveProperty("campaignId");
  });

  it("the Ask Vizzy panel moving from a journey page to a launch page stops naming the journey", () => {
    const opts = { phase4: false, journeyInContext: true };
    const onJourney = parse(contextEnvelope(ctx, "t1", undefined, shellChatContext("/admin/lifecycle/lcj_a", "Journeys › A", opts)));
    const onLaunch = parse(contextEnvelope(ctx, "t2", undefined, shellChatContext("/admin/launches/cmp_b", "Launches › B", opts)));
    expect(onJourney).toMatchObject({ journeyId: "lcj_a", campaignId: "" });
    // Agent-side, "" replaces lcj_a in the session, so the launch's welcome journey is the one in view.
    expect(onLaunch).toMatchObject({ campaignId: "cmp_b", journeyId: "" });
    // Flag off: exactly as before, no journey key at all.
    const off = parse(contextEnvelope(ctx, "t3", undefined, shellChatContext("/admin/lifecycle/lcj_a", "Journeys › A", { phase4: false })));
    expect(off).not.toHaveProperty("journeyId");
    expect(off).not.toHaveProperty("campaignId");
  });

  it("the Ask Vizzy panel moving from a launch page to Home stops naming the launch", () => {
    const opts = { phase4: false, journeyInContext: true };
    const onLaunch = parse(contextEnvelope(ctx, "t1", undefined, shellChatContext("/admin/launches/cmp_b/settings", "Launches › B", opts)));
    const onHome = parse(contextEnvelope(ctx, "t2", undefined, shellChatContext("/admin", "Home", opts)));
    expect(onLaunch).toMatchObject({ campaignId: "cmp_b", journeyId: "" });
    // Agent-side, "" replaces cmp_b too, so "this journey" on Home is no journey, not B's welcome journey.
    expect(onHome).toMatchObject({ campaignId: "", journeyId: "" });
    // Flag off: exactly as before, no launch key off a launch page.
    expect(parse(contextEnvelope(ctx, "t3", undefined, shellChatContext("/admin", "Home", { phase4: false })))).not.toHaveProperty(
      "campaignId",
    );
  });

  it("names the person in view by our id, and clears them off their page", () => {
    const opts = { phase4: false, personInContext: true };
    const onPerson = parse(contextEnvelope(ctx, "t1", undefined, shellChatContext("/admin/crm/people/pu_3f9a", "Audience › Product users › Person", opts)));
    expect(onPerson).toMatchObject({ personId: "pu_3f9a", page: "Audience › Product users › Person" });
    expect(parse(contextEnvelope(ctx, "t2", undefined, shellChatContext("/admin/crm", "Audience", opts)))).toMatchObject({ personId: "" });
    // Not sent at all while Vizzy can't read a person.
    expect(parse(contextEnvelope(ctx, "t3", undefined, shellChatContext("/admin/crm/people/pu_3f9a", "Page", { phase4: false })))).not.toHaveProperty("personId");
    expect(parse(contextEnvelope(ctx, "t4", undefined, { personId: null }))).not.toHaveProperty("personId");
  });
});

describe("contextEnvelope deck in view (VIZZY_RAISE_ENABLED)", () => {
  it("names the deck in view, keeps an empty one, and leaves out none or anything the envelope can't carry", () => {
    const opts = { phase4: false, raiseInContext: true };
    expect(parse(contextEnvelope(ctx, "t1", undefined, shellChatContext("/admin/raise/rd_abcdefghij12", "Content › Raise kit › Deck", opts)))).toMatchObject({
      raiseDocId: "rd_abcdefghij12",
      page: "Content › Raise kit › Deck",
    });
    // Moving off the deck clears it agent-side.
    expect(parse(contextEnvelope(ctx, "t2", undefined, shellChatContext("/admin/raise", "Content › Raise kit", opts)))).toHaveProperty("raiseDocId", "");
    // Off: exactly as before.
    expect(parse(contextEnvelope(ctx, "t3", undefined, shellChatContext("/admin/raise/rd_abcdefghij12", "Page", { phase4: false })))).not.toHaveProperty("raiseDocId");
    expect(parse(contextEnvelope(ctx, "t4", undefined, { raiseDocId: undefined }))).not.toHaveProperty("raiseDocId");
    expect(parse(contextEnvelope(ctx, "t5", undefined, { raiseDocId: null }))).not.toHaveProperty("raiseDocId");
    expect(parse(contextEnvelope(ctx, "t6", undefined, { raiseDocId: "rd_1}]" }))).not.toHaveProperty("raiseDocId");
  });
});

describe("contextEnvelope What investors said (RAISE_REASONS_ENABLED)", () => {
  it("carries 1 or an empty value, and leaves out none or anything else", () => {
    expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseReasons: "1" }))).toHaveProperty("raiseReasons", "1");
    expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseReasons: "" }))).toHaveProperty("raiseReasons", "");
    for (const raiseReasons of [undefined, null, "true", "11", "1}]"]) {
      expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseReasons }))).not.toHaveProperty("raiseReasons");
    }
  });
});

describe("contextEnvelope the data room (RAISE_ROOM_VIZZY_ENABLED)", () => {
  it("carries 1 or an empty value, and leaves out none or anything else", () => {
    expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseRoom: "1" }))).toHaveProperty("raiseRoom", "1");
    expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseRoom: "" }))).toHaveProperty("raiseRoom", "");
    for (const raiseRoom of [undefined, null, "true", "11", "1}]"]) {
      expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseRoom }))).not.toHaveProperty("raiseRoom");
    }
  });
});

describe("contextEnvelope decks in the brand's language (RAISE_DECK_LANGUAGES_ENABLED)", () => {
  it("carries 1 or an empty value, and leaves out none or anything else", () => {
    expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseDeckLanguages: "1" }))).toHaveProperty("raiseDeckLanguages", "1");
    expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseDeckLanguages: "" }))).toHaveProperty("raiseDeckLanguages", "");
    for (const raiseDeckLanguages of [undefined, null, "true", "11", "1}]"]) {
      expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseDeckLanguages }))).not.toHaveProperty("raiseDeckLanguages");
    }
  });
});

describe("contextEnvelope the cap table in application drafts (RAISE_CAP_TABLE_ENABLED)", () => {
  it("carries 1 or an empty value, and leaves out none or anything else", () => {
    expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseCapTable: "1" }))).toHaveProperty("raiseCapTable", "1");
    expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseCapTable: "" }))).toHaveProperty("raiseCapTable", "");
    for (const raiseCapTable of [undefined, null, "true", "11", "1}]"]) {
      expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseCapTable }))).not.toHaveProperty("raiseCapTable");
    }
  });
});

describe("contextEnvelope idea pages (VIZZY_SITES_ENABLED)", () => {
  it("carries 1 or an empty value, and leaves out none or anything else", () => {
    expect(parse(contextEnvelope(ctx, "t1", undefined, { sitePages: "1" }))).toHaveProperty("sitePages", "1");
    expect(parse(contextEnvelope(ctx, "t1", undefined, { sitePages: "" }))).toHaveProperty("sitePages", "");
    for (const sitePages of [undefined, null, "true", "11", "1}]"]) {
      expect(parse(contextEnvelope(ctx, "t1", undefined, { sitePages }))).not.toHaveProperty("sitePages");
    }
  });
});

describe("contextEnvelope brand profile rev (ONBOARDING_ENABLED)", () => {
  it("carries the rev as digits, keeps an empty one, and leaves out none or anything else", () => {
    expect(parse(contextEnvelope(ctx, "t1", undefined, { profileRev: "12" }))).toMatchObject({ profileRev: "12" });
    expect(parse(contextEnvelope(ctx, "t1", undefined, { profileRev: "" }))).toHaveProperty("profileRev", "");
    expect(parse(contextEnvelope(ctx, "t1", undefined, { profileRev: undefined }))).not.toHaveProperty("profileRev");
    expect(parse(contextEnvelope(ctx, "t1", undefined, { profileRev: null }))).not.toHaveProperty("profileRev");
    // Never anything that could end the envelope early.
    expect(parse(contextEnvelope(ctx, "t1", undefined, { profileRev: "1}]" }))).not.toHaveProperty("profileRev");
    expect(parse(contextEnvelope(ctx, "t1"))).not.toHaveProperty("profileRev");
  });

  it("carries skillsRev only as a hash, empty or x, and never otherwise", () => {
    for (const rev of ["0123456789ab", "", "x"]) expect(parse(contextEnvelope(ctx, "t1", undefined, { skillsRev: rev }))).toHaveProperty("skillsRev", rev);
    for (const rev of [undefined, null, "xx", "0123456789AB", "1}]"]) expect(parse(contextEnvelope(ctx, "t1", undefined, { skillsRev: rev }))).not.toHaveProperty("skillsRev");
  });
});

describe("contextEnvelope finding investors (CONNECTOR_INVESTORS_ENABLED)", () => {
  it("carries 1 or an empty value, and leaves out none or anything else", () => {
    for (const key of ["raiseFind", "raiseFirms", "raiseLists"] as const) {
      for (const value of ["1", ""]) expect(parse(contextEnvelope(ctx, "t1", undefined, { [key]: value }))).toHaveProperty(key, value);
      for (const value of [undefined, null, "true", "11", "1}]"]) expect(parse(contextEnvelope(ctx, "t1", undefined, { [key]: value }))).not.toHaveProperty(key);
    }
  });
});

describe("contextEnvelope pitch scripts (RAISE_SCRIPTS_ENABLED)", () => {
  it("carries 1 or an empty value, and leaves out none or anything else", () => {
    expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseScripts: "1" }))).toHaveProperty("raiseScripts", "1");
    expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseScripts: "" }))).toHaveProperty("raiseScripts", "");
    for (const raiseScripts of [undefined, null, "true", "11", "1}]"]) {
      expect(parse(contextEnvelope(ctx, "t1", undefined, { raiseScripts }))).not.toHaveProperty("raiseScripts");
    }
  });
});
