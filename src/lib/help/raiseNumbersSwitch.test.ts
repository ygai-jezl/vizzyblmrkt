import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/**
 * Real numbers in Raise kit decks (RAISE_NUMBERS_ENABLED, which needs RAISE_KIT_ENABLED). While it is
 * on, the Raise kit page lists every number in the measure registry by where it comes from, the Needs
 * for numbers investors and lenders expect, the fix pass and its messages, and Connect your product
 * says how a deck counts active people. The claim check isn't behind it, so its messages show
 * whenever the kit is on. Server switches, so the How to drawer gets it from the admin shell. Each
 * case loads the modules afresh.
 */
async function load(kit: boolean, numbers: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("RAISE_KIT_ENABLED", kit ? "true" : "false");
  vi.stubEnv("RAISE_NUMBERS_ENABLED", numbers ? "true" : "false");
  const [agent, pages, words, measures, bodies, markdown, drawer] = await Promise.all([
    import("./agentFiles"),
    import("./pages"),
    import("@/lib/raise/docs/words"),
    import("@/lib/metrics/measures"),
    import("@/components/help/bodies"),
    import("@/lib/developers/markdown"),
    import("@/components/help/HowToDrawer"),
  ]);
  const md = (slug: string) => agent.helpPageMarkdown(slug, ORIGIN)!;
  return { ...agent, ...pages, ...words, ...measures, ...bodies, ...markdown, ...drawer, md };
}

const ORIGIN = "https://app.example.com";

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the real numbers help switch", { timeout: 30_000 }, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("off: the Raise kit page keeps today's numbers and still quotes the claim check, with no registry, Needs for numbers or fix pass", async () => {
    const { md, CHANGE_WARNINGS, CHECK_WORDS, CLAIM_WORDS, LABEL_WORDS } = await load(true, false);
    const kit = md("raise-kit");
    expect(kit).toContain(CHECK_WORDS.claim_beyond_number.noun("teams", CLAIM_WORDS.counts.activeProductUsers, "people"));
    expect(kit).toContain("Sign-ups leave out removed ones");
    expect(kit).toContain("at least 10 sign-ups, so 2 then 10 never reads as +400%");
    expect(kit).not.toContain("Sign-ups count as Insights counts them");
    expect(kit).not.toContain("Where it comes from");
    expect(kit).not.toContain(`${LABEL_WORDS.seen}, ${LABEL_WORDS.from("Search Console")}`);
    expect(kit).not.toContain("monthly recurring revenue");
    expect(kit).not.toContain(CHANGE_WARNINGS.claimsFixed(5));
    expect(kit).not.toContain("rewrites those slides once");
    const product = md("connect-your-product");
    expect(product).not.toContain("Counting active people");
    expect(product).not.toContain("raise-kit");
    // PR 2: what investors look for, filling in a slide's Needs, and the deck line on Connected data.
    expect(kit).not.toContain("## What investors and lenders look for");
    expect(kit).not.toContain("## Fill in what a slide needs");
    expect(kit).not.toContain("What we can show");
    expect(kit).not.toMatch(/ChartMogul|churn/);
    expect(md("connected-data")).not.toContain("A deck in the [Raise kit]");
  });

  it("on: lists every number in the measure registry, the Needs words, the fix pass and its messages", async () => {
    const { md, MEASURES, BLOCK_SHORT, CHANGE_WARNINGS, LABEL_WORDS, needCalloutOnly } = await load(true, true);
    const kit = md("raise-kit");
    const lower = kit.toLowerCase();
    // Every number by its short words; the help says waitlist for one launch's people, whatever ideas are called.
    for (const e of MEASURES) expect(lower, e.key).toContain(e.key === "launchSignups" ? "people on one of your waitlists" : BLOCK_SHORT[e.key]);
    expect(kit).toContain("| From YouGrow: your sign-ups, People and invites |");
    // Stripe gives the payments numbers and ChartMogul ARR, churn and net retention, so they read from tools, not typed.
    expect(kit).toContain("| From your tools, once they are connected | Visits, search clicks, key actions, monthly recurring revenue, revenue by month, paying customers, annual recurring revenue, monthly customer churn, net revenue retention. |");
    expect(kit).toContain("| Typed by you: nothing in YouGrow reads these yet | The share still using it, gross margin, net burn, months of runway, profit, loan repayments, cash flow forecast, sales forecast. |");
    expect(kit).toContain(`${LABEL_WORDS.seen}, ${LABEL_WORDS.from("Search Console")}, 26 Nov`);
    expect(kit).toContain(needCalloutOnly("monthly recurring revenue"));
    expect(kit).toContain(needCalloutOnly("sales for each of the last 12 months"));
    expect(kit).toContain('its visits say "Cloudflare estimate"');
    expect(kit).toContain("rewrites those slides once");
    expect(kit).toContain(CHANGE_WARNINGS.claimsFixed(5));
    expect(kit).toContain(CHANGE_WARNINGS.keptFigure("Google Analytics", 11, "26 Nov"));
    expect(kit).toContain(CHANGE_WARNINGS.keptMonthsOff(2, "26 Nov"));
    // The numbers only a month has, from a tool that counts subscriptions.
    expect(kit).toContain('Each is one figure for the last finished month, such as 3.1% with "of 72 customers, Oct 2026", and never a chart.');
    expect(kit).toContain("Churn needs at least 10 customers when that month started. Net revenue retention needs at least 10 who were paying a year before");
    expect(kit).toContain("Annual recurring revenue from ChartMogul is your monthly recurring revenue times 12, not what customers have signed for a year. If you count contracts instead, add your own figure with **Type a number**.");
    expect(kit).toContain('a seed deck asks for "People who stay" in place of "Still using it after 3 months", and the tool fills it in. A shop isn\'t asked to connect one.');
    expect(kit).toContain("A number already on a slide keeps its tool, and another figure of it on that deck comes from the same one.");
    expect(kit).toContain("The subscription numbers here come from Stripe and ChartMogul, which can count customers and revenue differently. Check they agree, or show only one tool's.");
    expect(kit).toContain("Slide 2's monthly recurring revenue now comes from ChartMogul, as Stripe is no longer connected and shared with your team and Vizzy.");
    expect(kit).toContain("Monthly customer churn needs at least 10 customers at the start of the month, and Oct 2026 started with 8, so it's left out.");
    expect(kit).toContain("ChartMogul gave no monthly customer churn for Nov 2026, so slide 2 keeps its 26 Nov figure.");
    expect(kit).toContain(`[Counting active people](${ORIGIN}/help/connect-your-product.md)`);
  });

  it("with Stripe: Connected data says a deck reads 3, 6 or 12 whole months and only Vizzy reaches 13", async () => {
    for (const k of ["NEXT_PUBLIC_CONNECTORS_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_STRIPE_ENABLED"]) vi.stubEnv(k, "true");
    const { md } = await load(true, true);
    const connected = md("connected-data");
    expect(connected).toContain("Where your copy reads Stripe by month, a deck reads 3, 6 or 12 whole months from it and Vizzy up to 13, so a lender pack's 12 months of sales come from Stripe.");
    expect(connected).not.toContain("a deck or Vizzy can read up to 13");
  });

  it("on: says what investors and lenders look for, each state's words, and how to fill in a slide's Needs", async () => {
    const { md, EVIDENCE_WORDS, NEW_DECK_WORDS, WHERE_WORDS, NUMBER_DIALOG, CHECKS_TAB, KIND_LABEL, BLOCK_SHORT, STUDIO_WORDS, needCalloutOnly } = await load(true, true);
    const kit = md("raise-kit");
    expect(kit).toContain("## What investors and lenders look for");
    expect(kit).toContain("## Fill in what a slide needs: connect a tool or type it");
    for (const o of ["investor_pre_seed", "investor_seed", "lender_loan"] as const) expect(kit).toContain(`| ${KIND_LABEL[o]} | What its readers look for |`);
    expect(kit).toContain("| Traction | Expected: monthly recurring revenue, still using it after 3 months.");
    expect(kit).toContain("| How it repays | Expected: profit, last 12 months, loan repayments each month, cash flow forecast, next 12 months. |");
    expect(kit).toContain(EVIDENCE_WORDS.shareTo("Google Analytics", "visits to your website"));
    expect(kit).toContain(EVIDENCE_WORDS.connectTo("Stripe", "monthly recurring revenue"));
    expect(kit).toContain(EVIDENCE_WORDS.expectsIt("investor", "seed"));
    expect(kit).toContain(NEW_DECK_WORDS.title);
    expect(kit).toContain(WHERE_WORDS.notListed);
    expect(kit).toContain(WHERE_WORDS.key);
    expect(kit).toContain(NUMBER_DIALOG.pasteLine);
    expect(kit).toContain(CHECKS_TAB.fixWithVizzy);
    expect(kit).toContain("a month with no sales counts as nothing sold, including the months before your account opened.");
    expect(kit).toContain("On a layout that shows numbers, the sales slide gets the 12 months, read month by month: a Chart draws each month, and Big number shows their total. When you or Vizzy ask for that same figure it comes once, and other months that you or Vizzy ask for show as asked, beside them.");
    expect(kit).toContain("Sales from a tool over fewer months leave the Need for 12 months on the slide; a number holding all 12, or sales you type, meet it.");
    expect(kit).toContain(`If Stripe leaves a month out, the 12 months give no figure, and the slide shows "${needCalloutOnly(BLOCK_SHORT.monthlyRevenue)}" instead. Sales you type don't clear that one: add them with **${NUMBER_DIALOG.typed}**, then press **${STUDIO_WORDS.dismiss}** on it.`);
    expect(kit).toContain("A chart slide draws the run that covers the most months, of the number its first run shows; another number never takes its place.");
    expect(kit).toContain("A figure read in an earlier month stays as it was until you choose **More**, then **Refresh numbers**.");
    expect(kit).toContain("on a slide with no chart they show the last month's figure, named for that month, never one figure over the months.");
    expect(kit).toContain(`[who can read it](${ORIGIN}/help/connected-data.md)`);
    expect(md("connected-data")).toContain(`A deck in the [Raise kit](${ORIGIN}/help/raise-kit.md) uses a tool's numbers only when your team and Vizzy can both read it.`);
    for (const line of kit.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("on: Connect your product says how a deck counts active people, by last_active_at and the product's clock", async () => {
    const { md } = await load(true, true);
    const product = md("connect-your-product");
    expect(product).toContain("## Counting active people");
    expect(product).toContain("**Active people on Acme app**, in the last 14 days");
    expect(product).toContain("`last_active_at`");
    expect(product).toContain("**Quiet after** sets the period: 14 days unless you change it, up to 90.");
    expect(product).toContain("**People signed up to Acme app**, all time, instead");
  });

  it("on: both pages keep house style, with no dashes as punctuation and none of the AI tells", async () => {
    const { md } = await load(true, true);
    for (const slug of ["raise-kit", "connect-your-product"]) {
      for (const line of md(slug).split("\n")) {
        expect(dashesIn(line), `${slug}: ${line}`).toEqual([]);
        expect(aiTellsIn(line), `${slug}: ${line}`).toEqual([]);
      }
    }
  });

  it("needs the Raise kit: on alone, there is no Raise kit page and no active people section", async () => {
    const { md, shownHelpPages } = await load(false, true);
    expect(shownHelpPages().map((p) => p.slug)).not.toContain("raise-kit");
    expect(md("connect-your-product")).not.toContain("Counting active people");
  });

  it("follows the admin shell in the How to drawer, where server switches read off", async () => {
    const { drawerBodyProps, HELP_BODIES, docToMarkdown, CHANGE_WARNINGS } = await load(true, false);
    expect(drawerBodyProps(null).raiseNumbers).toBe(false);
    const props = drawerBodyProps({ raiseKit: true, raiseNumbers: true } as never);
    expect(props.raiseNumbers).toBe(true);
    expect(docToMarkdown(HELP_BODIES["raise-kit"]!(props), ORIGIN)).toContain(CHANGE_WARNINGS.claimsFixed(5));
    expect(docToMarkdown(HELP_BODIES["connect-your-product"]!(props), ORIGIN)).toContain("## Counting active people");
    expect(docToMarkdown(HELP_BODIES["raise-kit"]!(drawerBodyProps(null)), ORIGIN)).not.toContain(CHANGE_WARNINGS.claimsFixed(5));
  });
});
