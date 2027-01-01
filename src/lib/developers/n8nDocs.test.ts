import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import N8nDocs from "@/app/developers/n8n/page";
import { GET as n8nMarkdown } from "@/app/developers/n8n.md/route";
import { buildBuilderPrompt, builderExtras } from "@/lib/connect/builders/prompt";
import { N8N_LINES, N8N_NAMES } from "@/lib/connect/n8nNames";
import { N8N_NODE_TYPES } from "@/lib/connect/n8nNodes";
import { N8N_WORDS } from "@/lib/connect/n8nWords";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { buildProductOnboardingDraft } from "@/lib/lifecycle/templates/productOnboarding";
import type { ConnectionCatalog } from "@/lib/types/productConnection";
import { llmsFullTxt, llmsTxt, pageMarkdown } from "./agentDocs";
import { DOC_PAGES, isDocPageShown } from "./docs";
import { docsOrigin } from "./flags";

// Products built with n8n (Work task 85, N8N_CONNECT_ENABLED): the guide with the nodes in full.

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const APP = "https://app.example.com";
const guide = () => pageMarkdown("n8n", APP)!;

beforeEach(() => {
  for (const k of ["API_V2_ENABLED", "N8N_CONNECT_ENABLED", "DEVELOPERS_DOCS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("Products built with n8n", () => {
  it("is listed and served only while its own switch is on", async () => {
    const page = DOC_PAGES.find((p) => p.slug === "n8n")!;
    expect(page).toMatchObject({ path: "/developers/n8n", onlyWhen: "n8n" });
    expect(isDocPageShown(page)).toBe(true);
    expect(llmsTxt(APP)).toContain(`(${APP}/developers/n8n.md)`);
    expect((await n8nMarkdown()).status).toBe(200);

    vi.stubEnv("N8N_CONNECT_ENABLED", "false");
    for (const name of ["BASE44_CONNECT_ENABLED", "LOVABLE_CONNECT_ENABLED"]) vi.stubEnv(name, "true");
    expect(isDocPageShown(page)).toBe(false);
    for (const text of [llmsTxt(APP), llmsFullTxt(APP)]) expect(text).not.toMatch(/n8n/i);
    expect((await n8nMarkdown()).status).toBe(404);
    expect(() => N8nDocs()).toThrow("NEXT_NOT_FOUND");
  });

  it("gives the same nodes as the Copy buttons, whole", () => {
    const blocks = [...guide().matchAll(/```[a-z]*\n([\s\S]*?)\n```/g)].map((m) => m[1]!);
    const extras = builderExtras("n8n", docsOrigin())!;
    const signUp = buildBuilderPrompt("n8n", { productName: "", keyId: "", origin: docsOrigin(), docs: true, steps: [], facts: [] });
    expect(blocks).toEqual([signUp, extras.changes, extras.everyone, extras.remove]);
  });

  it("names the oldest n8n with every node they use", () => {
    // Edit Fields 3.4 came last of the three, in n8n 1.47. A newer version of any needs a look at which n8n has it.
    expect(Object.values(N8N_NODE_TYPES).map((n) => n.typeVersion)).toEqual([3.4, 4.2, 2]);
    expect(section("Before you start")).toContain("n8n 1.47 or later");
  });

  it("names each node where it says what to do with it, and what beta means", () => {
    const prose = guide().replace(/```[\s\S]*?```/g, "");
    for (const name of [N8N_NAMES.person, N8N_NAMES.send, N8N_NAMES.everyone]) expect(prose, name).toContain(`**${name}**`);
    expect(prose).toContain(N8N_WORDS.beta);
    expect(prose).toContain("/help/connect-your-n8n-product");
    for (const line of Object.values(N8N_LINES)) expect(prose, line).toContain(`\`${line}\``);
  });

  const section = (title: string) => {
    const md = guide();
    const at = md.indexOf(`## ${title}`);
    expect(at, title).toBeGreaterThan(-1);
    return md.slice(at, md.indexOf("\n## ", at + 4));
  };

  it("warns that a date sent again replaces the one held, and never has a person put the secret in a node", () => {
    expect(section("New sign ups")).toMatch(/drag your own sign up date onto `signedUpAt`\. Each call replaces the date YouGrow holds/);
    expect(section("What someone does later")).toMatch(/hold no sign up date, so no one gets a late welcome/);
    expect(section("What someone does later")).toContain("until your workflow sends a step, YouGrow takes it as not done");
    expect(section("New sign ups")).toContain("every run has to bring it: a run without one counts as a no");
    expect(section("People you already have")).toContain("so your table has to hold each person's latest answer about marketing email");
    expect(section("The key")).toContain("Never put the secret in a node's own fields");
    expect(section("The key")).toContain("Make a new one even if you have some already.");
    expect(guide()).not.toMatch(/ygs_/);
  });

  it("says what someone gets without a yes to marketing email, as the journey we start them with has it", () => {
    expect(section("Consent for marketing email")).toContain("Without a yes, people still get the welcome and the getting started emails. Marketing needs one");
    const items = buildProductOnboardingDraft({ onboardingSteps: [], events: [], traits: [], facts: [] } as unknown as ConnectionCatalog).pools.flatMap((pool) => pool.items);
    expect(items.filter((i) => i.messageClass !== "service")).toEqual([]);
  });

  it("keeps to the house style", () => {
    const prose = guide().replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
    for (const line of prose.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});
