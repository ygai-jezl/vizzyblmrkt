import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { addMissing, apphostingDoc, coreSections, entryMap, formatEntry, parseEntries, renderEnvFile, secretEntry, setEntries, switchesEntry, switchNames, switchOn, turnOnSwitches, valueEntry } from "./envfile.mjs";
import { parseSwitchList } from "../../src/lib/switches/expand.mjs";
import { KEPT_OFF, RUNTIME_ROLES, switchesForAddon } from "./spec.mjs";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const list = readFileSync(join(REPO, "src/lib/switches/switches.json"), "utf8");

const sample = renderEnvFile({ project: "my-project", envName: "live" }, [
  { title: "Project", entries: [valueEntry("GOOGLE_CLOUD_PROJECT", "my-project"), secretEntry("API_KEY", "api-key", ["BUILD", "RUNTIME"])] },
  { title: "Switches", entries: [valueEntry("A_ENABLED", "true"), valueEntry("B_ENABLED", "true")] },
]);

describe("env file entries", () => {
  it("read back what they wrote: values, secrets and availability", () => {
    const env = entryMap(sample);
    expect(env.get("GOOGLE_CLOUD_PROJECT")).toMatchObject({ value: "my-project", availability: ["RUNTIME"] });
    expect(env.get("API_KEY")).toMatchObject({ secret: "api-key", availability: ["BUILD", "RUNTIME"] });
    expect(parseEntries(sample).map((e) => e.name)).toEqual(["GOOGLE_CLOUD_PROJECT", "API_KEY", "A_ENABLED", "B_ENABLED"]);
  });

  it("quote values safely", () => {
    const text = `env:\n${formatEntry(valueEntry("EMAIL_FROM", 'Acme "Team" <hi@acme.test> # not a comment'))}\n`;
    expect(entryMap(text).get("EMAIL_FROM")?.value).toBe('Acme "Team" <hi@acme.test> # not a comment');
  });

  it("only add what is missing and report what differs, never changing it", () => {
    const edited = sample.replace('value: "my-project"', 'value: "their-project"');
    const r = addMissing(edited, [valueEntry("GOOGLE_CLOUD_PROJECT", "my-project"), valueEntry("C_ENABLED", "true")], "added");
    expect(r.added).toEqual(["C_ENABLED"]);
    expect(r.differs.map((d) => d.name)).toEqual(["GOOGLE_CLOUD_PROJECT"]);
    expect(entryMap(r.text).get("GOOGLE_CLOUD_PROJECT")?.value).toBe("their-project");
    expect(entryMap(r.text).get("C_ENABLED")?.value).toBe("true");
    expect(addMissing(r.text, [valueEntry("C_ENABLED", "true")]).text).toBe(r.text);
  });

  it("let an add-on replace its own entries in place", () => {
    const r = setEntries(sample, [valueEntry("A_ENABLED", "false"), valueEntry("D_ENABLED", "true")]);
    expect(r.changed).toEqual(["A_ENABLED", "D_ENABLED"]);
    const names = parseEntries(r.text).map((e) => e.name);
    expect(names.indexOf("A_ENABLED")).toBe(2);
    expect(entryMap(r.text).get("A_ENABLED")?.value).toBe("false");
    expect(setEntries(r.text, [valueEntry("A_ENABLED", "false")]).changed).toEqual([]);
  });
});

describe("a deployment's own settings file, read without a YAML library", () => {
  it("takes a comment after a variable, a value or an availability, as YAML does", () => {
    const env = entryMap(`env:
  - variable: A_KEY        # transactional
    secret: a-key
    availability:
      - RUNTIME   # why
  - variable: B
    value: "x # not a comment"   # a comment
  - variable: C
    value: plain # comment
  - variable: D
    value: 'it''s' # comment
`);
    expect(env.get("A_KEY")).toMatchObject({ secret: "a-key", availability: ["RUNTIME"] });
    expect(env.get("B")?.value).toBe("x # not a comment");
    expect(env.get("C")?.value).toBe("plain");
    expect(env.get("D")?.value).toBe("it's");
  });

  it("gives the document App Hosting merges: runConfig's values and every entry", () => {
    const doc = apphostingDoc(`runConfig:
  # A warm instance.
  minInstances: 1
  memoryMiB: 1024 # since November
  vpcAccess:
    egress: ALL_TRAFFIC
env:
  - variable: A
    value: "1"
  - variable: S
    secret: s-name
    availability:
      - BUILD
`);
    expect(doc.runConfig).toEqual({ minInstances: 1, memoryMiB: 1024 });
    expect(doc.env).toEqual([
      { variable: "A", value: "1" },
      { variable: "S", secret: "s-name", availability: ["BUILD"] },
    ]);
  });
});

describe("SWITCHES_ON, every switch that is on in one entry (ADR-0047)", () => {
  const listed = `env:
  # Switches that are on.
  - variable: SWITCHES_ON
    value: >-
      A_ENABLED
      B_ENABLED

      C_ENABLED
    availability:
      - BUILD
      - RUNTIME

  # Held off while it is tested.
  - variable: B_ENABLED
    value: "false"
    availability:
      - RUNTIME
  - variable: NOTE
    value: |
      line one
        indented
      line two
    availability:
      - RUNTIME
  - variable: AFTER
    value: "x"
`;

  it("reads block values as YAML does, and keeps the entries after them", () => {
    const env = entryMap(listed);
    expect(env.get("SWITCHES_ON")).toMatchObject({ value: "A_ENABLED B_ENABLED\nC_ENABLED", availability: ["BUILD", "RUNTIME"] });
    expect(env.get("NOTE")?.value).toBe("line one\n  indented\nline two\n");
    expect(parseEntries(listed).map((e) => e.name)).toEqual(["SWITCHES_ON", "B_ENABLED", "NOTE", "AFTER"]);
    expect(env.get("AFTER")?.value).toBe("x");
  });

  it("is written one name a line, so turning one on is a one line change", () => {
    const text = `env:\n${formatEntry(switchesEntry(["A_ENABLED", "B_ENABLED"]))}\n`;
    expect(text).toBe("env:\n  - variable: SWITCHES_ON\n    value: >-\n      A_ENABLED\n      B_ENABLED\n    availability:\n      - BUILD\n      - RUNTIME\n");
    expect(entryMap(text).get("SWITCHES_ON")?.value).toBe("A_ENABLED B_ENABLED");
  });

  it("turns a switch on unless the switch's own entry says otherwise", () => {
    expect(switchOn(listed, "A_ENABLED")).toBe(true);
    expect(switchOn(listed, "C_ENABLED")).toBe(true);
    expect(switchOn(listed, "B_ENABLED")).toBe(false);
    expect(switchOn(listed, "D_ENABLED")).toBe(false);
  });

  it("merges on a re-run: adds the switches it lacks in place, never one with an entry of its own", () => {
    const r = addMissing(listed, [switchesEntry(["A_ENABLED", "B_ENABLED", "E_ENABLED"])]);
    expect(r.added).toEqual(["E_ENABLED"]);
    expect(r.differs).toEqual([]);
    expect(parseSwitchList(entryMap(r.text).get("SWITCHES_ON")?.value).names).toEqual(["A_ENABLED", "B_ENABLED", "C_ENABLED", "E_ENABLED"]);
    expect(entryMap(r.text).get("B_ENABLED")?.value).toBe("false");
    expect(parseEntries(r.text).map((e) => e.name)).toEqual(["SWITCHES_ON", "B_ENABLED", "NOTE", "AFTER"]);
    expect(addMissing(r.text, [switchesEntry(["E_ENABLED"])]).text).toBe(r.text);
    // A file without a list gets one, leaving out switches that have an entry of their own.
    const old = addMissing(sample, [switchesEntry(["A_ENABLED", "C_ENABLED"])]);
    expect(old.added).toEqual(["C_ENABLED"]);
    expect(entryMap(old.text).get("SWITCHES_ON")).toMatchObject({ value: "C_ENABLED", availability: ["BUILD", "RUNTIME"] });
  });

  it("lets an add-on turn its switches on: its own entry in place, else in the list", () => {
    const r = turnOnSwitches(listed, ["B_ENABLED", "D_ENABLED", "A_ENABLED"], "addon:test");
    expect(r.changed).toEqual(["B_ENABLED", "D_ENABLED"]);
    const env = entryMap(r.text);
    expect(env.get("B_ENABLED")).toMatchObject({ value: "true", availability: ["RUNTIME"] });
    expect(parseSwitchList(env.get("SWITCHES_ON")?.value).names).toEqual(["A_ENABLED", "B_ENABLED", "C_ENABLED", "D_ENABLED"]);
    expect(turnOnSwitches(r.text, ["B_ENABLED", "D_ENABLED"]).changed).toEqual([]);
    // A file without a list gets one at the end.
    const fresh = turnOnSwitches(sample, ["D_ENABLED"], "addon:test");
    expect(fresh.text).toContain("# addon:test\n  - variable: SWITCHES_ON\n    value: >-\n      D_ENABLED\n");
    expect(switchOn(fresh.text, "D_ENABLED")).toBe(true);
  });
});

describe("the switches npm run selfhost leaves off", () => {
  const switches = new Set(switchNames(list));

  it("are all in the switch list (a renamed switch would otherwise turn on)", () => {
    for (const name of Object.keys(KEPT_OFF)) expect(switches.has(name), name).toBe(true);
  });

  it("are turned on only by the add-on named for them", () => {
    for (const addon of ["x", "linkedin", "vizzy", "knowledge", "github-app", "bigquery", "recaptcha"]) {
      for (const name of switchesForAddon(addon)) expect(switches.has(name), `${addon}: ${name}`).toBe(true);
    }
    expect(switchesForAddon("linkedin")).toContain("DISTRIBUTE_CAROUSEL_ENABLED");
    expect(switchesForAddon("vizzy")).toContain("VIZZY_TRACE_ENABLED");
    expect(switchesForAddon("x")).not.toContain("DISTRIBUTE_CAROUSEL_ENABLED");
    expect(Object.entries(KEPT_OFF).filter(([, k]) => k.addon === null).map(([n]) => n)).toEqual(
      expect.arrayContaining(["SITE_HOME_ENABLED", "NEXT_PUBLIC_GA_ENABLED", "AI_CREDITS_ENABLED", "NEXT_PUBLIC_AI_CREDITS_ENABLED"]),
    );
  });

  it("keep X revoke off on a new copy, and no add-on turns it on", () => {
    // An X account connected to two brands may share one grant, so revoking it on one
    // brand's Disconnect can end the other's access (ADR-0006). GitLab and classic
    // GitHub revoke end only that brand's token, so CONNECTOR_REVOKE_ENABLED is turned on.
    expect(KEPT_OFF).toHaveProperty("CONNECTOR_REVOKE_X_ENABLED");
    expect(KEPT_OFF.CONNECTOR_REVOKE_X_ENABLED.addon).toBeNull();
    for (const addon of ["x", "linkedin", "vizzy", "knowledge", "github-app", "bigquery", "recaptcha", "search"]) {
      expect(switchesForAddon(addon), addon).not.toContain("CONNECTOR_REVOKE_X_ENABLED");
    }
    expect(KEPT_OFF).not.toHaveProperty("CONNECTOR_REVOKE_ENABLED");
  });

  it("keep Connectors 2 off on a new copy: collect and signals by hand, search text with brand search", () => {
    expect(KEPT_OFF.CONNECTORS_COLLECT_ENABLED.addon).toBeNull();
    expect(KEPT_OFF.CONNECTOR_SIGNALS_ENABLED.addon).toBeNull();
    expect(KEPT_OFF.CONNECTORS_SEARCH_TEXT_ENABLED.addon).toBe("search");
    for (const addon of ["x", "linkedin", "vizzy", "knowledge", "github-app", "bigquery", "recaptcha", "search"]) {
      expect(switchesForAddon(addon), addon).not.toContain("CONNECTOR_SIGNALS_ENABLED");
    }
  });

  it("keep organisation sharing off on a new copy, and no add-on turns it on", () => {
    // Sharing needs plans on (ADR-0015): a copy turns it on by hand once every organisation is on Self-hosted.
    expect(KEPT_OFF.CONNECTORS_SHARING_ENABLED.addon).toBeNull();
    for (const addon of ["x", "linkedin", "vizzy", "knowledge", "github-app", "bigquery", "recaptcha", "search"]) {
      expect(switchesForAddon(addon), addon).not.toContain("CONNECTORS_SHARING_ENABLED");
    }
  });

  it("keep Save to Google Slides off on a new copy, and no add-on turns it on", () => {
    // Saving needs the Drive connection and the Slides API, both turned on by hand; with the switch
    // on and the API off, the button shows and every save is refused.
    expect(KEPT_OFF.RAISE_SLIDES_EXPORT_ENABLED.addon).toBeNull();
    expect(KEPT_OFF.RAISE_SLIDES_EXPORT_ENABLED.why).toContain("CONNECTOR_GOOGLE_DRIVE_ENABLED");
    expect(KEPT_OFF.RAISE_SLIDES_EXPORT_ENABLED.why).toContain("Google Slides API");
    expect(dashesIn(KEPT_OFF.RAISE_SLIDES_EXPORT_ENABLED.why)).toEqual([]);
    expect(aiTellsIn(KEPT_OFF.RAISE_SLIDES_EXPORT_ENABLED.why)).toEqual([]);
    for (const addon of ["x", "linkedin", "vizzy", "knowledge", "github-app", "bigquery", "recaptcha", "search", "password"]) {
      expect(switchesForAddon(addon), addon).not.toContain("RAISE_SLIDES_EXPORT_ENABLED");
    }
    const written = coreSections({ project: "my-project", switches: [...switches] }).flatMap((s) => s.entries);
    const on = parseSwitchList(written.find((e) => e.name === "SWITCHES_ON")?.value).names;
    expect(on).not.toContain("RAISE_SLIDES_EXPORT_ENABLED");
    expect(on).toContain("RAISE_KIT_ENABLED");
    expect(written.map((e) => e.name)).not.toContain("RAISE_KIT_ENABLED");
  });

  it("keep the in-app join off on a new copy, and no add-on turns it on", () => {
    // Bring in and Move out need plans on and owners added by hand (ADR-0015).
    expect(KEPT_OFF.ORGANISATION_JOIN_ENABLED.addon).toBeNull();
    for (const addon of ["x", "linkedin", "vizzy", "knowledge", "github-app", "bigquery", "recaptcha", "search"]) {
      expect(switchesForAddon(addon), addon).not.toContain("ORGANISATION_JOIN_ENABLED");
    }
  });

  it("keep talking with Vizzy by voice off on a new copy, and turn the 4 quick questions on", () => {
    // The welcome and its questions need no AI, so a new copy gets them. Voice sends audio to the
    // Gemini API through AI Studio, outside the project, so a copy turns it on by hand.
    expect(KEPT_OFF.ONBOARDING_VOICE_ENABLED.addon).toBeNull();
    expect(dashesIn(KEPT_OFF.ONBOARDING_VOICE_ENABLED.why)).toEqual([]);
    expect(aiTellsIn(KEPT_OFF.ONBOARDING_VOICE_ENABLED.why)).toEqual([]);
    expect(KEPT_OFF).not.toHaveProperty("ONBOARDING_ENABLED");
    expect(switches.has("ONBOARDING_ENABLED")).toBe(true);
    for (const addon of ["x", "linkedin", "vizzy", "knowledge", "github-app", "bigquery", "recaptcha", "search", "password"]) {
      expect(switchesForAddon(addon), addon).not.toContain("ONBOARDING_VOICE_ENABLED");
    }
  });

  it("keep Edit mode learning following Vizzy off on a new copy, and no add-on turns it on", () => {
    // On, a hold on edit_vizzy_learning in GRANTED_ONLY_FEATURES no longer covers Edit mode for
    // brands in the agent's region (ADR-0021), so a copy turns it on by hand.
    expect(KEPT_OFF.EDIT_MODE_LEARNING_FOLLOWS_VIZZY_ENABLED.addon).toBeNull();
    expect(dashesIn(KEPT_OFF.EDIT_MODE_LEARNING_FOLLOWS_VIZZY_ENABLED.why)).toEqual([]);
    expect(aiTellsIn(KEPT_OFF.EDIT_MODE_LEARNING_FOLLOWS_VIZZY_ENABLED.why)).toEqual([]);
    for (const addon of ["x", "linkedin", "vizzy", "knowledge", "github-app", "bigquery", "recaptcha", "search", "password"]) {
      expect(switchesForAddon(addon), addon).not.toContain("EDIT_MODE_LEARNING_FOLLOWS_VIZZY_ENABLED");
    }
  });

  it("keep Work's delivery line off until the GitHub App add-on turns it on", () => {
    // The line reads pull requests, checks and commit statuses through the read only GitHub App
    // (ADR-0038), so only addon:github-app turns it on. An App made before this version needs the
    // three reads added on GitHub, and the why says so.
    expect(KEPT_OFF.WORK_DELIVERY_ENABLED.addon).toBe("github-app");
    expect(switchesForAddon("github-app")).toContain("WORK_DELIVERY_ENABLED");
    expect(dashesIn(KEPT_OFF.WORK_DELIVERY_ENABLED.why)).toEqual([]);
    expect(aiTellsIn(KEPT_OFF.WORK_DELIVERY_ENABLED.why)).toEqual([]);
    for (const addon of ["x", "linkedin", "vizzy", "knowledge", "bigquery", "recaptcha", "search", "password", "work-transcripts"]) {
      expect(switchesForAddon(addon), addon).not.toContain("WORK_DELIVERY_ENABLED");
    }
    // The line needs no new role: it reads GitHub, not Google Cloud.
    expect(RUNTIME_ROLES.map((r) => r.role)).toEqual(["roles/aiplatform.user"]);
  });

  it("keep the weekly retro off on a new copy, and no add-on turns it on", () => {
    // The retro reads the home organisation's Work for the people LOOPS_OPERATOR_EMAILS names, so a
    // copy turns it on by hand once that is set and an owner picked the home (learning loops step 6).
    expect(KEPT_OFF.LOOPS_RETRO_ENABLED.addon).toBeNull();
    expect(KEPT_OFF.LOOPS_RETRO_ENABLED.why).toContain("LOOPS_OPERATOR_EMAILS");
    expect(dashesIn(KEPT_OFF.LOOPS_RETRO_ENABLED.why)).toEqual([]);
    expect(aiTellsIn(KEPT_OFF.LOOPS_RETRO_ENABLED.why)).toEqual([]);
    for (const addon of ["x", "linkedin", "vizzy", "knowledge", "github-app", "bigquery", "recaptcha", "search", "password", "work-transcripts"]) {
      expect(switchesForAddon(addon), addon).not.toContain("LOOPS_RETRO_ENABLED");
    }
  });

  it("keep plans off on a new copy, and no add-on turns them on", () => {
    // Plans are the hosted service's (ADR-0009). Off, every brand may use every feature its
    // switch turns on, and GRANTED_ONLY_FEATURES still works.
    for (const name of ["PLANS_ENABLED", "NEXT_PUBLIC_PLANS_ENABLED"] as const) {
      expect(KEPT_OFF[name].addon, name).toBeNull();
      for (const addon of ["x", "linkedin", "vizzy", "knowledge", "github-app", "bigquery", "recaptcha", "search"]) {
        expect(switchesForAddon(addon), `${addon}: ${name}`).not.toContain(name);
      }
    }
  });
});
