import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { buildProductOnboardingDraft } from "@/lib/lifecycle/templates/productOnboarding";
import type { ConnectionCatalog } from "@/lib/types/productConnection";
import {
  BASE44_BACKFILL_FUNCTION,
  BASE44_FUNCTION,
  BASE44_SDK_IMPORT,
  BASE44_SECRET,
  base44BackfillCode,
  base44DeleteCode,
  base44FetchCode,
  base44FunctionCode,
} from "./base44Code";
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

/** One step of the prompt, from its title to the next one's. */
const stepOf = (p: string, title: string) => p.slice(p.indexOf(`. ${title}\n`)).split("\n#### ")[0]!;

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

  it("puts the steps in order, with the product's own steps and facts before the people it already has, so they are sent with them", () => {
    const titles = [...buildBase44Prompt(input).matchAll(/^#### \d+\. (.+)$/gm)].map((m) => m[1]);
    expect(titles).toEqual(["The secret", "The function", "New sign ups", "Consent", "Deleting an account", "Getting started steps and facts", "People you already have", "Hand off"]);
  });

  it("calls the function from the app after sign up and at each sign in, never from a workflow", () => {
    const p = buildBase44Prompt(input);
    expect(p).toContain(`base44.functions.invoke("${BASE44_FUNCTION}", {})\` in the app right after someone signs up, and each time they sign in`);
    expect(p).toContain("Don't run it from a workflow");
    expect(p).toContain("never let it take a user id from the request");
    expect(p).not.toMatch(/body\.userId|as `userId`/);
  });

  it("says people who weren't asked still get the getting started emails and no marketing, and offers to ask them", () => {
    const consent = stepOf(buildBase44Prompt(input), "Consent");
    expect(consent).not.toMatch(/nothing after it/);
    expect(consent).toContain("people still get the welcome and the getting started emails, which need no yes, and no marketing, such as offers, news and the journeys that follow getting started");
    // An older journey may still have them as marketing, and this prompt can't see which it is.
    expect(consent).toContain("/help/troubleshooting#only-welcome says how to change that");
    expect(consent).toContain("**Ask me** whether to add an unticked box for it where people sign up.");
    // Base44's older login page can't be edited, so a box can't go on it.
    expect(consent).toContain("If this app uses Base44's own login page, which can't be changed, ask them once on the first screen after they sign in instead.");
    // As the journey YouGrow starts a product with really is.
    const items = buildProductOnboardingDraft({ onboardingSteps: [], events: [], traits: [], facts: [] } as unknown as ConnectionCatalog).pools.flatMap((pool) => pool.items);
    expect(items.filter((i) => i.messageClass !== "service")).toEqual([]);
    expect(items.length).toBeGreaterThan(5);
  });

  it("sends a change of mind both ways, as it happens, and nothing for anyone never asked", () => {
    const consent = stepOf(buildBase44Prompt(input), "Consent");
    expect(consent).toContain("keep that in a field of its own and send `subscribed: false`, and `subscribed: true` when they turn it back on: call the function as soon as they change it");
    // Someone opted out in the product is in no journey at all, so a no to marketing at sign up isn't one.
    expect(consent).toContain("Never send `subscribed: false` for a box left unticked at sign up, which would stop the welcome and the getting started emails too.");
    // A field with a default would answer for people who were never asked.
    expect(consent).toContain("in a field with no default");
    expect(consent).toContain("Leave `consent` out for anyone who was never asked, such as people who joined before the app asked: YouGrow keeps the answer it has.");
  });

  it("erases a person in YouGrow before the app deletes them, and keeps the account when that fails", () => {
    const step = stepOf(buildBase44Prompt(input), "Deleting an account");
    expect(step).toContain(base44DeleteCode());
    expect(step).toContain(`erase the person in YouGrow first (\`DELETE ${ORIGIN}/api/v2/users/{userId}\`)`);
    expect(step).toContain("If it fails, don't delete the account: say it didn't work and to try again");
    // Anyone can call a function's address, so it can't take the person to erase from the call alone.
    expect(step).toContain("check which in the function, never from the request alone");
    expect(step).toContain("If nothing in this app deletes accounts, build nothing here.");
  });

  it("asks before sending the people the app already has, and sends their steps with them", () => {
    const step = stepOf(buildBase44Prompt(input), "People you already have");
    expect(step).toContain(`**Ask me** before this step. Write \`${BASE44_BACKFILL_FUNCTION}\` as the guide shows`);
    expect(step).toContain(`with all that \`${BASE44_FUNCTION}\` sends by now: without their steps, YouGrow would ask people to do what they've already done.`);
    // Read as the admin who runs it, everyone would get the admin's own steps.
    expect(step).toContain("read each person's own records with `base44.asServiceRole`, filtered by their id, never mine");
    // Nothing failed is not enough: a send with no details fails nothing.
    expect(step).toContain("with their email and the steps they've done.");
    // With no steps or facts of its own yet, there are none to send.
    expect(stepOf(buildBase44Prompt({ ...input, steps: [], facts: [] }), "People you already have")).not.toMatch(/steps|asServiceRole/);
  });

  it("changes an app that's already connected, in place of building it twice", () => {
    const p = buildBase44Prompt(input);
    const opening = p.slice(0, p.indexOf("#### 1."));
    expect(opening).toContain("If this app already sends people to YouGrow, change the code that's there until it matches these steps. Don't build a second copy");
    // Another product's prompt has another key id, and the secret that is there won't match it.
    expect(opening).toContain(`Don't ask for the secret again when the code already uses the key id \`ygk_fernhill\` and the Secrets page lists \`${BASE44_SECRET}\`: with any other key id, I need to give you a new one.`);
  });

  it("says where to look by the product's own tab, and to publish before the live app is tried", () => {
    const p = buildBase44Prompt(input);
    expect(p).toContain("YouGrow → Products → Fernhill → **Users** → Look up");
    expect(p).not.toContain("YouGrow → Users");
    expect(stepOf(p, "Hand off")).toContain("Tell me to publish, since the live app has the secret and the new code only after that");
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
    expect(buildBase44Prompt({ ...input, docs: false })).not.toMatch(/\/developers|as the guide shows/);
  });

  it("keeps to the house style: no dashes as punctuation, no AI tells", () => {
    for (const line of buildBase44Prompt(input).split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

const SAM = { id: "u_sam", email: "sam@example.com", full_name: "Sam Fern", created_date: "2026-12-06T10:15:00" };

/** Runs a function as Base44 would, signed in as `me`, and gives back what it answered and what it sent, as it crosses the network. */
async function runFunction(source: string, me: Record<string, unknown>, everyone: Array<Record<string, unknown>> = []) {
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const sent: Array<Record<string, unknown>> = [];
  const wire = (v: unknown) => JSON.parse(JSON.stringify(v)) as Record<string, unknown>;
  class YouGrow {
    users = {
      update: async (userId: string, state: unknown) => void sent.push({ userId, ...wire(state) }),
      batch: async (people: unknown[]) => (sent.push(...people.map(wire)), { applied: people.length, failed: 0 }),
    };
  }
  const base44 = {
    auth: { me: async () => me },
    asServiceRole: { entities: { User: { list: async (_sort: string, limit: number, skip: number) => everyone.slice(skip, skip + limit) } } },
  };
  const modules: Record<string, unknown> = {
    "npm:@base44/sdk": { createClientFromRequest: () => base44 },
    "base44:runtime": { secrets: { get: () => "s" } },
    [BASE44_SDK_IMPORT]: { YouGrow },
  };
  const exports: { default?: (req: Request) => Promise<Response> } = {};
  new Function("exports", "require", outputText)(exports, (id: string) => modules[id]);
  const res = await exports.default!(new Request("https://fernhill.base44.app/"));
  return { sent, status: res.status, answer: await res.json() };
}

/** The code with one of its commented lines switched on, as Base44's AI would. */
const withLine = (source: string, line: string) => {
  expect(source).toContain(`// ${line}`);
  return source.replace(`// ${line}`, line);
};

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

  it("sends a yes, a no, or nothing for someone who was never asked, once the app asks", async () => {
    const asks = withLine(base44FunctionCode(code), "consent: user.marketing_ok");
    const sent = async (answer: Record<string, unknown>) => (await runFunction(asks, { ...SAM, ...answer })).sent[0]!;
    expect(await sent({ marketing_ok: true })).toHaveProperty("consent", "consent");
    expect(await sent({ marketing_ok: false })).toHaveProperty("consent", "none");
    for (const never of [{}, { marketing_ok: null }]) {
      const { userId, ...state } = await sent(never);
      expect(userId).toBe("u_sam");
      expect(state).not.toHaveProperty("consent");
      expect(UserPatchSchema.safeParse(state).success).toBe(true);
    }
  });

  it("opts someone out only when they turn marketing email off, never for a no at sign up", async () => {
    const both = withLine(withLine(base44FunctionCode(code), "consent: user.marketing_ok"), "subscribed: user.marketing_off");
    const sent = async (answer: Record<string, unknown>) => (await runFunction(both, { ...SAM, ...answer })).sent[0]!;
    expect(await sent({ marketing_ok: false })).not.toHaveProperty("subscribed");
    expect(await sent({ marketing_ok: true, marketing_off: true })).toHaveProperty("subscribed", false);
    expect(await sent({ marketing_ok: true, marketing_off: false })).toHaveProperty("subscribed", true);
  });

  it("sends everyone with their own details, and only for an admin", async () => {
    const lee = { id: "u_lee", email: "lee@example.com", full_name: "Lee Oak", created_date: "2026-11-02T08:00:00" };
    // A step read from the app's data: the reason stateOf has to be waited for.
    const withStep = base44BackfillCode(code).replace("  updatedAt:", "  steps: await Promise.resolve({ first_plant: utc(user.created_date) }),\n  updatedAt:");
    const run = await runFunction(withStep, { ...SAM, role: "admin" }, [SAM, lee]);
    expect(run.answer).toEqual({ sent: 2, failed: 0 });
    expect(run.sent).toMatchObject([
      { userId: "u_sam", email: "sam@example.com", firstName: "Sam", signedUpAt: "2026-12-06T10:15:00Z", steps: { first_plant: "2026-12-06T10:15:00Z" } },
      { userId: "u_lee", email: "lee@example.com", firstName: "Lee", signedUpAt: "2026-11-02T08:00:00Z", steps: { first_plant: "2026-11-02T08:00:00Z" } },
    ]);
    const refused = await runFunction(withStep, { ...SAM, role: "user" }, [SAM, lee]);
    expect([refused.status, refused.sent]).toEqual([403, []]);
  });

  it("erases the person being deleted before their account goes, waits longer than for other calls, and stops when it fails", async () => {
    const erase = async (answer: () => Promise<void>) => {
      const seen: Array<[string, unknown]> = [];
      class YouGrow {
        constructor(readonly opts: { timeoutMs?: number }) {}
        users = { delete: (id: string) => (seen.push([id, this.opts.timeoutMs]), answer()) };
      }
      let accountDeleted = false;
      const run = new Function("YouGrow", "KEY_ID", "ORIGIN", "secret", "user", "personId", "deleteAccount", `return (async () => {\n${base44DeleteCode()}\ndeleteAccount();\n})()`);
      const error = await run(YouGrow, "ygk_fernhill", ORIGIN, "s", { id: "u_admin" }, "u_sam", () => (accountDeleted = true)).then(() => null, (e: Error) => e.message);
      return { seen, accountDeleted, error };
    };
    expect(await erase(async () => {})).toEqual({ seen: [["u_sam", 30_000]], accountDeleted: true, error: null });
    expect(await erase(async () => Promise.reject(new Error("503")))).toEqual({ seen: [["u_sam", 30_000]], accountDeleted: false, error: "503" });
  });

  it("says the function that sends everyone needs what the first one was given since", () => {
    expect(base44BackfillCode(code)).toContain(`First give stateOf all that\n// ${BASE44_FUNCTION} sends by now`);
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
