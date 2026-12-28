import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { N8N } from "@/lib/connect/builders/n8n";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import { N8N_LINES, N8N_NAMES } from "@/lib/connect/n8nNames";
import { n8nChangeNodes, n8nEveryoneNodes, n8nRemoveNodes, n8nSignUpNodes, type N8nPaste } from "@/lib/connect/n8nNodes";
import { N8N_WORDS } from "@/lib/connect/n8nWords";
import { BatchResponseSchema } from "@/lib/connect/v2/contract";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { docToMarkdown } from "@/lib/developers/markdown";
import { helpPage, isHelpPageShown, nextHelpPage } from "@/lib/help/pages";
import ConnectYourN8nProductHelp from "./connect-your-n8n-product";
import ConnectYourProductHelp from "./connect-your-product";

// Connect your n8n product (Work task 85, N8N_CONNECT_ENABLED): shown only with the switch on, in the screens'
// own words, and Connect your product names n8n only then.

const md = (body: () => unknown) => docToMarkdown(body() as Parameters<typeof docToMarkdown>[0], "https://app.example.com");
const page = () => md(() => ConnectYourN8nProductHelp());

beforeEach(() => {
  for (const k of ["API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "LOVABLE_CONNECT_ENABLED", "N8N_CONNECT_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("Connect your n8n product", () => {
  it("is listed only while Built with n8n is on, after Lovable's page", () => {
    const listed = helpPage("connect-your-n8n-product")!;
    expect(listed).toMatchObject({ path: "/help/connect-your-n8n-product", group: "product", onlyWhen: "n8n" });
    expect(isHelpPageShown(listed)).toBe(true);
    expect(nextHelpPage("grow-your-lovable-app")?.slug).toBe("connect-your-n8n-product");
    vi.stubEnv("N8N_CONNECT_ENABLED", "false");
    expect(isHelpPageShown(listed)).toBe(false);
    expect(nextHelpPage("grow-your-lovable-app")?.slug).toBe("invite-your-waitlist");
  });

  it("quotes the steps', the panel's and Home's words, in the order they show", () => {
    const text = page();
    const C = N8N_WORDS.connect;
    const P = N8N_WORDS.panel;
    for (const label of [
      N8N_WORDS.beta,
      BUILT_WORDS.label,
      BUILT_WORDS.setting.label,
      N8N.label,
      N8N_WORDS.stepsTitle,
      N8N_WORDS.copyButton,
      C.secret.copyName,
      C.secret.copySecret,
      `**${C.secret.name}**`,
      `**${C.secret.value}**`,
      C.secret.show,
      C.publish.connectedTitle,
      C.publish.wrongTitle,
      C.done,
      P.secret.title,
      P.secret.body,
      P.secret.makeNew,
      P.secret.oldWorks,
      P.openGuide,
      N8N_WORDS.more.everyone.title,
      N8N_WORDS.more.changes.title,
      N8N_WORDS.more.remove.title,
      N8N_WORDS.noPrompt,
      N8N_WORDS.card.title,
      N8N_WORDS.card.signups.title,
      N8N_WORDS.card.welcome.title,
    ]) {
      expect(text, label).toContain(label);
    }
    expect(text).toContain(`## ${P.title}`);
    const at = [C.prompt.title, C.secret.title, C.publish.title].map((t) => text.indexOf(`**${t}**`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("names the nodes and lines the Copy buttons give, and points to them in place of a copy of its own", () => {
    const text = page();
    const own = (p: N8nPaste) => p.nodes.map((n) => n.name);
    // What a person opens by name. The rest they paste and leave alone.
    for (const name of [...own(n8nSignUpNodes("")), ...own(n8nChangeNodes("")), N8N_NAMES.everyone, N8N_NAMES.sendEveryone]) expect(text, name).toContain(`**${name}**`);
    expect(own(n8nEveryoneNodes(""))).toEqual(expect.arrayContaining([N8N_NAMES.everyone, N8N_NAMES.sendEveryone]));
    // Each line of both, where it says what goes on them.
    const between = (from: string, to: string) => text.slice(text.indexOf(`## ${from}`), text.indexOf(`## ${to}`));
    for (const [paste, words] of [[n8nSignUpNodes(""), between("What to drag where", N8N_WORDS.panel.title)], [n8nChangeNodes(""), between("What someone does later", "When someone deletes their account")]] as const) {
      const lines = (paste.nodes[0]!.parameters.assignments as { assignments: Array<{ name: string }> }).assignments;
      for (const { name } of lines) expect(words, name).toContain(`\`${name}\``);
    }
    expect([own(n8nSignUpNodes("")).length, own(n8nEveryoneNodes("")).length, own(n8nChangeNodes("")).length, own(n8nRemoveNodes("")).length]).toEqual([2, 3, 2, 2]);
    expect(text).toContain("Paste two nodes");
    for (const [extra, count] of [["everyone", "three"], ["changes", "two"], ["remove", "two"]] as const) expect(text).toContain(`**${N8N_WORDS.more[extra].title}** has ${count} nodes to copy`);
    expect(text).not.toContain("n8n-nodes-base");
  });

  it("says to make a new credential, and how a date sent again is read", () => {
    const text = page();
    expect(text).toContain("Make a new credential, even if n8n has already picked one you have.");
    expect(text).toContain("Otherwise people who joined long ago get a late welcome.");
  });

  it("says what turns a yes into a no, or a no back into a yes, before a person runs into it", () => {
    const text = page();
    expect(text).toContain("If the workflow runs later too, every run has to bring their answer.");
    expect(text).toContain("your table has to hold each person's latest answer about marketing email. If it might not, leave `marketing` empty that time.");
    for (const line of [N8N_LINES.emailAsId, N8N_LINES.formAnswer]) expect(text, line).toContain(`\`${line}\``);
  });

  it("says to add the product's steps before a journey, then to send them, before anyone is told to do what they've done", () => {
    const text = page();
    const later = text.slice(text.indexOf("## What someone does later"), text.indexOf("## When someone deletes their account"));
    const at = ["**Catalog** tab before you build a journey: without them, the 7-day journey can't be published", "Until it does, YouGrow takes every step as not done", "Paste them where your workflow learns that someone finished"].map((w) => later.indexOf(w));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("says where to look for anyone who didn't arrive with the rest, by the names YouGrow answers with", () => {
    // n8n shows that run as done, whoever failed.
    expect(page()).toContain("anyone counted under `failed` didn't arrive, and `results` says why.");
    expect(Object.keys(BatchResponseSchema.shape)).toEqual(expect.arrayContaining(["failed", "results"]));
  });

  it("says where the nodes go when the app waits for the workflow, as the steps do", () => {
    expect(page()).toContain("With **When Last Node Finishes**, keep our nodes above your own steps on the canvas");
    expect(N8N_WORDS.connect.prompt.note).toContain("respond When Last Node Finishes? Then keep both nodes above your own steps");
  });

  it("keeps to the house style", () => {
    for (const line of page().split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("Connect your product", () => {
  it("points to it, and to Built with in Settings, only while n8n is on", () => {
    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "false");
    const on = md(() => ConnectYourProductHelp());
    expect(on).toContain("/help/connect-your-n8n-product.md");
    expect(on).toContain(BUILT_WORDS.setting.label);
    vi.stubEnv("N8N_CONNECT_ENABLED", "false");
    const off = md(() => ConnectYourProductHelp());
    expect(off).not.toMatch(/n8n/);
    expect(off).not.toContain(BUILT_WORDS.setting.label);
  });
});
