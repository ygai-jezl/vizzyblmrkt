import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { BASE44_BACKFILL_FUNCTION, BASE44_FUNCTION, BASE44_SECRET, base44BackfillCode, base44FetchCode, base44FunctionCode } from "./base44Code";
import { buildBase44Prompt, type Base44PromptInput } from "./base44Prompt";
import { buildIntegrationGuide } from "./integrationGuide";
import { SANDBOX_CATALOG } from "./sandbox";
import { UserPatchSchema } from "./v2/contract";

// Built with Base44: the prompt for Base44's AI chat, and the code it and the guide share.

const ORIGIN = "https://yougrow.test";
const input: Base44PromptInput = {
  productName: "Fernhill",
  keyId: "ygk_fernhill",
  origin: ORIGIN,
  docs: true,
  steps: [{ id: "first_booking", label: "Made a first booking", completion: "a booking is saved", how: null, per: null }],
  facts: [{ id: "last_booked_at", label: "Last booking", unit: null, source: "Booking.created_date", per: null, appliesWhen: null, date: true }],
  proposed: { steps: false, facts: false },
};

afterEach(() => vi.unstubAllEnvs());

describe("the Base44 prompt", () => {
  it("asks for the secret by name through a Set secrets request, and never holds one", () => {
    const p = buildBase44Prompt(input);
    expect(p).toContain(`**Ask me** for \`${BASE44_SECRET}\` with a Set secrets request`);
    expect(p).toContain("never in this chat");
    expect(p).toContain("The key id `ygk_fernhill` and the address `https://yougrow.test` aren't secret");
    expect(p).not.toMatch(/ygks?_live|secret:\s*"[^"]+"/);
  });

  it("gives the function in full, with this connection's key id and address", () => {
    const p = buildBase44Prompt(input);
    expect(p).toContain(`Write a backend function named \`${BASE44_FUNCTION}\``);
    expect(p).toContain(base44FunctionCode({ origin: ORIGIN, keyId: "ygk_fernhill" }));
    expect(p).toContain('const KEY_ID = "ygk_fernhill";');
    expect(p).toContain(`const ORIGIN = "${ORIGIN}";`);
    expect(p).toContain(`PATCH ${ORIGIN}/api/v2/users/{userId}`);
  });

  it("puts the steps in order: secret, function, sign ups, consent, deletion, existing people, catalog, hand off", () => {
    const titles = [...buildBase44Prompt(input).matchAll(/^#### \d+\. (.+)$/gm)].map((m) => m[1]);
    expect(titles).toEqual(["The secret", "The function", "New sign ups", "Consent", "Deleting an account", "People you already have", "Getting started steps and facts", "Hand off"]);
  });

  it("calls the function from the app after sign up and at each sign in, never from a workflow", () => {
    const p = buildBase44Prompt(input);
    expect(p).toContain(`base44.functions.invoke("${BASE44_FUNCTION}", {})\` in the app right after someone signs up, and each time they sign in`);
    expect(p).toContain("Don't run it from a workflow");
    expect(p).toContain("never let it take a user id from the request");
    expect(p).not.toMatch(/body\.userId|as `userId`/);
  });

  it("asks before sending the people the app already has", () => {
    expect(buildBase44Prompt(input)).toContain(`**Ask me** before this step. Write \`${BASE44_BACKFILL_FUNCTION}\``);
  });

  it("lists the catalog's ids, marks proposals, and leaves the step out with no catalog", () => {
    const p = buildBase44Prompt(input);
    expect(p).toContain("- `first_booking`: Made a first booking, done when a booking is saved");
    expect(p).toContain("- `last_booked_at`: Last booking. A date: send the date itself as text, never a count of days");
    expect(p).not.toContain("**proposals**");
    expect(buildBase44Prompt({ ...input, proposed: { steps: true, facts: false } })).toContain("These step ids are **proposals** from YouGrow");
    const bare = buildBase44Prompt({ ...input, steps: [], facts: [] });
    expect(bare).not.toContain("Getting started steps and facts");
    expect(bare).toContain("#### 7. Hand off");
  });

  it("links the guide only when this YouGrow publishes docs", () => {
    expect(buildBase44Prompt(input)).toContain(`${ORIGIN}/developers/base44.md`);
    expect(buildBase44Prompt({ ...input, docs: false })).not.toContain("/developers");
  });

  it("keeps to the house style: no dashes as punctuation, no AI tells", () => {
    for (const line of buildBase44Prompt(input).split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("the Base44 code", () => {
  const code = { origin: ORIGIN, keyId: "ygk_fernhill" };

  it("reads the secret inside the handler and never prints it", () => {
    for (const c of [base44FunctionCode(code), base44BackfillCode(code)]) {
      expect(c).toContain('import { secrets } from "base44:runtime";');
      expect(c.indexOf(`secrets.get("${BASE44_SECRET}")`)).toBeGreaterThan(c.indexOf("export default async function"));
      expect(c).not.toMatch(/console\.\w+\([^)]*secret/);
    }
    expect(base44FetchCode()).toContain("btoa(`${KEY_ID}:${secret}`)");
  });

  it("sends only the signed in person, never a user a request names, and lets only an admin send everyone", () => {
    const fn = base44FunctionCode(code);
    expect(fn).toContain("const user = await base44.auth.me().catch(() => null);");
    expect(fn).toContain('if (!user) return Response.json({ error: "sign_in_first" }, { status: 401 });');
    expect(fn).not.toMatch(/userId|req\.json|asServiceRole/);
    expect(base44BackfillCode(code)).toContain('if (me?.role !== "admin")');
  });

  it("sends only fields API v2 takes", () => {
    const state = { signedUpAt: "2026-12-06T10:15:00Z", email: "sam@example.com", firstName: "Sam", consent: "consent", updatedAt: "2026-12-15T09:00:00Z" };
    for (const k of Object.keys(state)) expect(base44FunctionCode(code), k).toContain(`${k}:`);
    expect(UserPatchSchema.safeParse(state).success).toBe(true);
  });
});

describe("the integration guide for a Base44 product", () => {
  const connection = { keyId: "ygk_fernhill", catalog: SANDBOX_CATALOG, contextEndpoint: null, webhookEndpoint: null, health: {} };
  const builtWith = { platform: "base44" as const, appId: null, by: "chosen" as const, at: "2026-12-15T09:00:00Z" };

  it("adds the Base44 prompt only for a product built with Base44, with the switch on", () => {
    vi.stubEnv("API_V2_ENABLED", "true");
    vi.stubEnv("BASE44_CONNECT_ENABLED", "true");
    const g = buildIntegrationGuide({ connection: { ...connection, builtWith }, origin: ORIGIN, productName: "Fernhill" });
    expect(g.base44Prompt).toContain("# Connect Fernhill to YouGrow");
    expect(g.base44Prompt).toContain("`create_brand`");
    expect(g.agentPrompt).toContain("# Connect Fernhill to YouGrow lifecycle email");
    expect(buildIntegrationGuide({ connection, origin: ORIGIN }).base44Prompt).toBeNull();
    vi.stubEnv("BASE44_CONNECT_ENABLED", "false");
    expect(buildIntegrationGuide({ connection: { ...connection, builtWith }, origin: ORIGIN }).base44Prompt).toBeNull();
  });
});
