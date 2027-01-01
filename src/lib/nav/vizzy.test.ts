import { afterEach, describe, it, expect, vi } from "vitest";
import { launchInView, vizzyPageLabel, vizzySuggestions, programmeInView, homePrompts, journeyInView, shellChatContext, PERSON_FIELD_SUGGESTIONS, PERSON_SUGGESTIONS } from "./vizzy";

describe("vizzyPageLabel", () => {
  it("joins the breadcrumb", () => {
    expect(vizzyPageLabel([{ label: "Launches" }, { label: "Fernlight Beta" }, { label: "Signups" }])).toBe(
      "Launches › Fernlight Beta › Signups",
    );
  });

  it("drops characters the context envelope can't carry, and caps the length", () => {
    expect(vizzyPageLabel([{ label: 'Launch {x}] "quoted" \\ok' }])).toBe("Launch x quoted ok");
    expect(vizzyPageLabel([{ label: "a".repeat(300) }])).toHaveLength(160);
  });
});

describe("launchInView", () => {
  it("reads the launch id from launch pages only", () => {
    expect(launchInView("/admin/launches/beta-launch/signups")).toBe("beta-launch");
    expect(launchInView("/admin/launches/new")).toBeNull();
    expect(launchInView("/admin/launches")).toBeNull();
    expect(launchInView("/admin/crm")).toBeNull();
  });
});

describe("vizzySuggestions", () => {
  it("has starters for every area, defaulting to Home's", () => {
    expect(vizzySuggestions("launches")[0]).toBe("Draft a broadcast for this launch");
    expect(vizzySuggestions(null)).toEqual(vizzySuggestions("home"));
  });

  it("says idea in the launches area's starters and Home's first prompts only with the Ideas words on", () => {
    expect(vizzySuggestions("launches", { ideas: true })).toEqual(["Draft a broadcast to this idea's waitlist", "Write a referral nudge for people who haven't shared"]);
    expect(homePrompts("first", { ideas: true })[0]).toBe("Help me plan and test my idea");
    expect(homePrompts("first")[0]).toBe("Help me plan a launch for my idea");
    for (const key of ["home", "launches", "content", "audience"] as const) {
      expect(vizzySuggestions(key, { ideas: true }).join(" "), key).not.toMatch(/launch/i);
    }
    for (const stage of ["first", "ready", "launch", "grow", "product", "retain"] as const) {
      expect(homePrompts(stage, { ideas: true }).join(" "), stage).not.toMatch(/launch/i);
    }
    // Only the launches area and first run change.
    expect(vizzySuggestions("content", { ideas: true })).toEqual(vizzySuggestions("content"));
    expect(homePrompts("grow", { ideas: true })).toEqual(homePrompts("grow"));
  });

  it("offers a carousel under Content only, and only to a brand that may make one", () => {
    expect(vizzySuggestions("content", { carousels: true })).toEqual([...vizzySuggestions("content"), "Make a carousel for a LinkedIn post"]);
    expect(vizzySuggestions("home", { carousels: true })).toEqual(vizzySuggestions("home"));
  });

  it("asks nothing about the website of a brand that has none", () => {
    expect(homePrompts("ready", { ideas: true }).join(" ")).toContain("from my website");
    expect(homePrompts("ready", { ideas: true, noWebsite: true })).toEqual(["Help me plan and test my idea", "What should I set up first?"]);
    for (const stage of ["first", "ready", "launch", "grow", "product", "retain"] as const) expect(homePrompts(stage, { noWebsite: true }).join(" "), stage).not.toMatch(/website/);
    expect(homePrompts("grow", { noWebsite: true })).toEqual(homePrompts("grow"));
  });

  it("offers Work's starters on Work only while Vizzy has its Work tools, else Home's", () => {
    expect(vizzySuggestions("work", { workVizzy: true })).toEqual(["What should I check today?", "Suggest next tasks"]);
    expect(vizzySuggestions("work")).toEqual(vizzySuggestions("home"));
    expect(vizzySuggestions("home", { workVizzy: true })).toEqual(vizzySuggestions("home"));
  });

  it("asks about Settings › Connections by its tab's name, not Integrations", () => {
    expect(vizzySuggestions("settings")[0]).toBe("Which accounts are connected?");
    expect(vizzySuggestions("settings").join(" ")).not.toMatch(/integrations/i);
  });
});

describe("programmeInView (nav v2 phase 4)", () => {
  it("reads the programme, and the plan on a plan's page", () => {
    expect(programmeInView("/admin/workspace/weekly-plate-a1b2c3/curate/idea-board")).toEqual({ workspaceId: "weekly-plate-a1b2c3", planId: null });
    expect(programmeInView("/admin/workspace/ws1/create/8e1ad6e8-afb0-4f3b-bb62-5102b5bcd7b2")).toEqual({
      workspaceId: "ws1",
      planId: "8e1ad6e8-afb0-4f3b-bb62-5102b5bcd7b2",
    });
    expect(programmeInView("/admin/workspace")).toEqual({ workspaceId: null, planId: null });
    expect(programmeInView("/admin/launches/beta")).toEqual({ workspaceId: null, planId: null });
  });
});

describe("invite starters (nav v2 phase 4)", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("appear only while invites are on", () => {
    expect(vizzySuggestions("launches")).not.toContain("Draft an invite wave for my top 100");
    for (const [k, v] of Object.entries({
      NEXT_PUBLIC_NAV_V2_ENABLED: "true",
      NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED: "true",
      NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED: "true",
      NEXT_PUBLIC_NAV_V2_PHASE4_ENABLED: "true",
      NEXT_PUBLIC_INVITES_ENABLED: "true",
    })) vi.stubEnv(k, v);
    expect(vizzySuggestions("launches")).toContain("Draft an invite wave for my top 100");
    expect(homePrompts("product")).toContain("Invite my waitlist to the product");
  });
});


describe("Insights starter (phase 4 follow-up)", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("appears only while the Insights hub (and so Vizzy's Insights tool) is on", () => {
    expect(vizzySuggestions("insights")).not.toContain("Which content brings signups?");
    for (const [k, v] of Object.entries({
      NEXT_PUBLIC_NAV_V2_ENABLED: "true",
      NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED: "true",
      NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED: "true",
      NEXT_PUBLIC_NAV_V2_PHASE4_ENABLED: "true",
      NEXT_PUBLIC_INSIGHTS_HUB_ENABLED: "true",
    })) vi.stubEnv(k, v);
    expect(vizzySuggestions("insights")).toEqual([
      "What drove signups this week?",
      "Which email has the best click rate?",
      "Which content brings signups?",
    ]);
    expect(vizzySuggestions("launches")).not.toContain("Which content brings signups?");
  });
});

describe("journeyInView (journey styles)", () => {
  it("reads the lifecycle journey id, a product journey's or a launch's welcome journey's", () => {
    expect(journeyInView("/admin/lifecycle/lcj_abcdefghijklmnopqrstuvwxyz234567")).toBe("lcj_abcdefghijklmnopqrstuvwxyz234567");
    expect(journeyInView(`/admin/lifecycle/lcjw_${"a".repeat(40)}/`)).toBe(`lcjw_${"a".repeat(40)}`);
    expect(journeyInView("/admin/lifecycle")).toBeNull();
    expect(journeyInView("/admin/launches/beta")).toBeNull();
  });

  it("gives none for an id the chat's envelope can't carry", () => {
    expect(journeyInView("/admin/lifecycle/lcj%7Bx%7D")).toBeNull();
    expect(journeyInView(`/admin/lifecycle/${"a".repeat(65)}`)).toBeNull();
    expect(journeyInView("/admin/lifecycle/a.b")).toBeNull();
  });
});

describe("shellChatContext", () => {
  const JOURNEY = "/admin/lifecycle/lcj_abc";
  it("without journeyInContext, is exactly what the panel sent before", () => {
    for (const path of [JOURNEY, "/admin/launches/beta/signups", "/admin/workspace/ws1/create/plan1", "/admin"]) {
      expect(shellChatContext(path, "Page", { phase4: false })).toEqual({ page: "Page", campaignId: launchInView(path) });
      expect(shellChatContext(path, "Page", { phase4: true, journeyInContext: false })).toEqual({
        page: "Page",
        campaignId: launchInView(path),
        ...programmeInView(path),
      });
    }
    expect(shellChatContext(JOURNEY, "Page", { phase4: true })).not.toHaveProperty("journeyId");
  });

  it("with it, names the journey in view, and an empty id elsewhere (never left out)", () => {
    expect(shellChatContext(JOURNEY, "Journeys › Onboarding", { phase4: false, journeyInContext: true })).toEqual({
      page: "Journeys › Onboarding",
      campaignId: "",
      journeyId: "lcj_abc",
    });
    // The panel's one conversation moves on from a journey page: Vizzy is told there's none now.
    expect(shellChatContext("/admin/launches/beta", "Page", { phase4: false, journeyInContext: true })).toEqual({
      page: "Page",
      campaignId: "beta",
      journeyId: "",
    });
    // And off a launch page, that there's no launch either (its welcome journey isn't "this journey").
    for (const path of ["/admin/lifecycle", "/admin", "/admin/launches/new"]) {
      expect(shellChatContext(path, "Page", { phase4: false, journeyInContext: true })).toEqual({
        page: "Page",
        campaignId: "",
        journeyId: "",
      });
    }
  });
});

describe("the person in view", () => {
  const PERSON = "/admin/crm/people/pu_3f9a";

  it("is named only when Vizzy can read a person, by our id, and cleared everywhere else", () => {
    expect(shellChatContext(PERSON, "Audience › Product users › Person", { phase4: false })).not.toHaveProperty("personId");
    expect(shellChatContext(PERSON, "Audience › Product users › Person", { phase4: false, personInContext: true })).toMatchObject({ personId: "pu_3f9a" });
    for (const path of ["/admin/crm", "/admin", "/admin/crm/people", "/admin/lifecycle/lcj_abc"]) {
      expect(shellChatContext(path, "Page", { phase4: false, personInContext: true })).toMatchObject({ personId: "" });
    }
    // Nothing the chat's envelope can't carry: an id with other characters is no person.
    expect(shellChatContext("/admin/crm/people/pu_{x}", "Page", { phase4: false, personInContext: true })).toMatchObject({ personId: "" });
  });

  it("gets its own starter questions", () => {
    expect(vizzySuggestions("audience", { person: true })).toEqual(["What's happened with this person so far?", "Why have they stalled?", "What should they get next?"]);
    expect(vizzySuggestions("audience")).toContain("Who joined this week?");
  });

  it("is named on a whole person's page when only fields can be read, and the starters match what Vizzy can do", () => {
    // AUDIENCE_VIZZY_FIELDS_ENABLED without the lifecycle brief: the layout still passes personInContext.
    expect(shellChatContext("/admin/crm/people/ct_0123abcd", "People › Sam", { phase4: false, personInContext: true })).toMatchObject({ personId: "ct_0123abcd" });
    expect(vizzySuggestions("audience", { personFields: true })).toEqual(PERSON_FIELD_SUGGESTIONS);
    // The brief, where it is on, wins: it can answer the fields questions too.
    expect(vizzySuggestions("audience", { person: true, personFields: true })).toEqual(PERSON_SUGGESTIONS);
    for (const s of PERSON_FIELD_SUGGESTIONS) expect(s).not.toMatch(/stalled|journey|email/i);
  });
});

describe("the deck in view", () => {
  const DECK = "/admin/raise/rd_abcdefghij12";

  it("is named only while Vizzy can work on decks, by its id, and cleared everywhere else", () => {
    expect(shellChatContext(DECK, "Content › Raise kit › Deck", { phase4: false })).not.toHaveProperty("raiseDocId");
    expect(shellChatContext(DECK, "Content › Raise kit › Deck", { phase4: false, raiseInContext: true })).toMatchObject({ raiseDocId: "rd_abcdefghij12" });
    expect(shellChatContext(`${DECK}/present`, "Page", { phase4: false, raiseInContext: true })).toMatchObject({ raiseDocId: "rd_abcdefghij12" });
    for (const path of ["/admin/raise", "/admin", "/admin/workspace", "/admin/raise/new", "/admin/raise/rd_SHOUTING1234", "/admin/crm/people/rd_abcdefghij12"]) {
      expect(shellChatContext(path, "Page", { phase4: false, raiseInContext: true })).toMatchObject({ raiseDocId: "" });
    }
  });
});
