import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isSitesBlocksEnabled,
  isSitesCanvasEnabled,
  isSitesComponentsEnabled,
  isSitesEditorDoorEnabled,
  isSitesEditorEnabled,
  isSitesFullEditorEnabled,
  isSitesMcpEnabled,
  isSitesMoreEditorsEnabled,
  isSitesPageKeysEnabled,
  isSitesPagesEnabled,
  isSitesLooksEnabled,
  isSitesPanelEnabled,
  isSitesPublishEnabled,
  isSitesTagVerifyEnabled,
  isSitesTestSignupsEnabled,
  isSitesVisitsEnabled,
  isVizzySitesEnabled,
} from "./flags";

// The waitlist on any page and its visits: each switch on only at exactly "true".

afterEach(() => vi.unstubAllEnvs());

const NOT_ON = ["", "TRUE", "True", "1", "yes", "true ", " true"];

describe("each switch", () => {
  const cases: Array<[string, () => boolean]> = [
    ["SITES_COMPONENTS_ENABLED", isSitesComponentsEnabled],
    ["SITES_PAGE_KEYS_ENABLED", isSitesPageKeysEnabled],
    ["SITES_VISITS_ENABLED", isSitesVisitsEnabled],
    ["SITES_PAGES_ENABLED", isSitesPagesEnabled],
    ["SITES_LOOKS_ENABLED", isSitesLooksEnabled],
  ];
  for (const [name, read] of cases) {
    it(`${name} is off when unset and on only at exactly "true"`, () => {
      expect(read()).toBe(false);
      vi.stubEnv(name, "true");
      expect(read()).toBe(true);
      for (const v of NOT_ON) {
        vi.stubEnv(name, v);
        expect(read(), JSON.stringify(v)).toBe(false);
      }
    });
  }
});

describe("test sign-ups", () => {
  it("need page keys on too, since a test still names its launch with a page key", () => {
    vi.stubEnv("SITES_TEST_SIGNUPS_ENABLED", "true");
    expect(isSitesTestSignupsEnabled()).toBe(false);
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    expect(isSitesTestSignupsEnabled()).toBe(true);
    for (const v of NOT_ON) {
      vi.stubEnv("SITES_TEST_SIGNUPS_ENABLED", v);
      expect(isSitesTestSignupsEnabled(), JSON.stringify(v)).toBe(false);
    }
  });
});

describe("page addresses proven by a tag", () => {
  it("need page keys on too, since those pages still name their launch with a page key", () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
    expect(isSitesTagVerifyEnabled()).toBe(false);
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    expect(isSitesTagVerifyEnabled()).toBe(true);
    for (const v of NOT_ON) {
      vi.stubEnv("SITES_TAG_VERIFY_ENABLED", v);
      expect(isSitesTagVerifyEnabled(), JSON.stringify(v)).toBe(false);
    }
  });
});

describe("the Page & widget section", () => {
  it("shows only with the parts and page keys both on", () => {
    expect(isSitesPanelEnabled()).toBe(false);
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "true");
    expect(isSitesPanelEnabled()).toBe(false);
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    expect(isSitesPanelEnabled()).toBe(true);
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "");
    expect(isSitesPanelEnabled()).toBe(false);
  });
});

describe("the editor tools and the Build in Antigravity sheet", () => {
  const workOn = () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
  };

  it("the tools need Work keys on, and are on only at exactly \"true\"", () => {
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    expect(isSitesMcpEnabled()).toBe(false);
    workOn();
    expect(isSitesMcpEnabled()).toBe(true);
    for (const v of NOT_ON) {
      vi.stubEnv("SITES_MCP_ENABLED", v);
      expect(isSitesMcpEnabled(), JSON.stringify(v)).toBe(false);
    }
  });

  it("the sheet needs the tools on too", () => {
    workOn();
    vi.stubEnv("SITES_EDITOR_DOOR_ENABLED", "true");
    expect(isSitesEditorDoorEnabled()).toBe(false);
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    expect(isSitesEditorDoorEnabled()).toBe(true);
    vi.stubEnv("WORK_KEYS_ENABLED", "");
    expect(isSitesEditorDoorEnabled()).toBe(false);
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    for (const v of NOT_ON) {
      vi.stubEnv("SITES_EDITOR_DOOR_ENABLED", v);
      expect(isSitesEditorDoorEnabled(), JSON.stringify(v)).toBe(false);
    }
  });
});

describe("Build in your editor", () => {
  it("needs the Build in Antigravity sheet on, and is on only at exactly \"true\"", () => {
    vi.stubEnv("SITES_MORE_EDITORS_ENABLED", "true");
    expect(isSitesMoreEditorsEnabled()).toBe(false);
    for (const k of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "SITES_EDITOR_DOOR_ENABLED"]) vi.stubEnv(k, "true");
    expect(isSitesMoreEditorsEnabled()).toBe(true);
    vi.stubEnv("SITES_EDITOR_DOOR_ENABLED", "");
    expect(isSitesMoreEditorsEnabled()).toBe(false);
    vi.stubEnv("SITES_EDITOR_DOOR_ENABLED", "true");
    for (const v of NOT_ON) {
      vi.stubEnv("SITES_MORE_EDITORS_ENABLED", v);
      expect(isSitesMoreEditorsEnabled(), JSON.stringify(v)).toBe(false);
    }
  });
});

describe("block pages, publishing and the editor", () => {
  const groundOn = () => {
    vi.stubEnv("SITES_PAGES_ENABLED", "true");
    vi.stubEnv("SITES_LOOKS_ENABLED", "true");
  };

  it("block pages need the Page card and the looks on, and are on only at exactly \"true\"", () => {
    vi.stubEnv("SITES_BLOCKS_ENABLED", "true");
    expect(isSitesBlocksEnabled()).toBe(false);
    vi.stubEnv("SITES_PAGES_ENABLED", "true");
    expect(isSitesBlocksEnabled()).toBe(false);
    vi.stubEnv("SITES_LOOKS_ENABLED", "true");
    expect(isSitesBlocksEnabled()).toBe(true);
    for (const v of NOT_ON) {
      vi.stubEnv("SITES_BLOCKS_ENABLED", v);
      expect(isSitesBlocksEnabled(), JSON.stringify(v)).toBe(false);
    }
  });

  it("publishing needs block pages, and the editor needs publishing", () => {
    groundOn();
    vi.stubEnv("SITES_PUBLISH_ENABLED", "true");
    vi.stubEnv("SITES_EDITOR_ENABLED", "true");
    expect(isSitesPublishEnabled()).toBe(false);
    expect(isSitesEditorEnabled()).toBe(false);
    vi.stubEnv("SITES_BLOCKS_ENABLED", "true");
    expect(isSitesPublishEnabled()).toBe(true);
    expect(isSitesEditorEnabled()).toBe(true);
    vi.stubEnv("SITES_PUBLISH_ENABLED", "");
    expect(isSitesEditorEnabled()).toBe(false);
    vi.stubEnv("SITES_PUBLISH_ENABLED", "true");
    vi.stubEnv("SITES_LOOKS_ENABLED", "");
    expect(isSitesPublishEnabled()).toBe(false);
    expect(isSitesEditorEnabled()).toBe(false);
    vi.stubEnv("SITES_LOOKS_ENABLED", "true");
    for (const v of NOT_ON) {
      vi.stubEnv("SITES_PUBLISH_ENABLED", v);
      expect(isSitesPublishEnabled(), JSON.stringify(v)).toBe(false);
      vi.stubEnv("SITES_PUBLISH_ENABLED", "true");
      vi.stubEnv("SITES_EDITOR_ENABLED", v);
      expect(isSitesEditorEnabled(), JSON.stringify(v)).toBe(false);
    }
  });
});

describe("Vizzy writing an idea's page", () => {
  const editorOn = () => {
    for (const k of ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED"]) vi.stubEnv(k, "true");
  };

  it("needs the editor on, and is on only at exactly \"true\"", () => {
    vi.stubEnv("VIZZY_SITES_ENABLED", "true");
    expect(isVizzySitesEnabled()).toBe(false);
    editorOn();
    expect(isVizzySitesEnabled()).toBe(true);
    vi.stubEnv("SITES_EDITOR_ENABLED", "");
    expect(isVizzySitesEnabled()).toBe(false);
    vi.stubEnv("SITES_EDITOR_ENABLED", "true");
    vi.stubEnv("SITES_BLOCKS_ENABLED", "");
    expect(isVizzySitesEnabled()).toBe(false);
    vi.stubEnv("SITES_BLOCKS_ENABLED", "true");
    for (const v of NOT_ON) {
      vi.stubEnv("VIZZY_SITES_ENABLED", v);
      expect(isVizzySitesEnabled(), JSON.stringify(v)).toBe(false);
    }
  });
});

describe("the full page editor", () => {
  const editorOn = () => {
    for (const k of ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED"]) vi.stubEnv(k, "true");
  };

  it("needs the editor on, and is on only at exactly \"true\"", () => {
    vi.stubEnv("SITES_FULL_EDITOR_ENABLED", "true");
    expect(isSitesFullEditorEnabled()).toBe(false);
    editorOn();
    expect(isSitesFullEditorEnabled()).toBe(true);
    vi.stubEnv("SITES_EDITOR_ENABLED", "");
    expect(isSitesFullEditorEnabled()).toBe(false);
    vi.stubEnv("SITES_EDITOR_ENABLED", "true");
    for (const v of NOT_ON) {
      vi.stubEnv("SITES_FULL_EDITOR_ENABLED", v);
      expect(isSitesFullEditorEnabled(), JSON.stringify(v)).toBe(false);
    }
  });
});

describe("the page canvas", () => {
  it("needs the editor on, and is on only at exactly \"true\"", () => {
    vi.stubEnv("SITES_CANVAS_ENABLED", "true");
    expect(isSitesCanvasEnabled()).toBe(false);
    for (const k of ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED"]) vi.stubEnv(k, "true");
    expect(isSitesCanvasEnabled()).toBe(true);
    vi.stubEnv("SITES_EDITOR_ENABLED", "");
    expect(isSitesCanvasEnabled()).toBe(false);
    vi.stubEnv("SITES_EDITOR_ENABLED", "true");
    for (const v of NOT_ON) {
      vi.stubEnv("SITES_CANVAS_ENABLED", v);
      expect(isSitesCanvasEnabled(), JSON.stringify(v)).toBe(false);
    }
  });
});
