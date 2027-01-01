import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AppRow, KeyRow, KeysScreen } from "@/lib/work/keys/screen";
import { CONNECTED_APPS_COPY, disconnectWords, KEY_CAN_WORDS, KEYS_PAGE_COPY, keyTranscriptsWords, MAKE_KEY_AFTER_SIGN_IN, opensMakeDialog, workKeyUrls } from "@/lib/work/keys/screenWords";
import { transcriptKeyOffLine, transcriptNoOwnersLine } from "@/lib/work/sessions/transcriptWords";
import { newWorkKey } from "@/lib/work/keys/token";
import { WORK_KEY_LINES } from "@/lib/work/keys/words";

// The Work keys page as it draws (K's Work slice, plan section 9, screen 1). Made up Lumen and
// Fernhill Plants; every key is made by the code, so no whole key is written in this file.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work/keys" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
vi.mock("firebase/auth", () => ({ signOut: vi.fn() }));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: vi.fn() }));
const { KeysPage } = await import("./KeysPage");
const { ConnectSteps, KeyShownOnce, tabsFor } = await import("./KeyShownOnce");
const { KeyList } = await import("./KeyList");
const { MakeKeyFields, accessFor, appsFor, permissionsFor, recordsFor, transcriptsFor } = await import("./MakeKeyDialog");
const { TranscriptsSetting } = await import("./TranscriptsSetting");
const { RevokeWhy } = await import("./RevokeDialog");
const { ConnectedAppList } = await import("./ConnectedAppList");
const { loginPath } = await import("../../LogoutButton");
const { afterSignInPath } = await import("@/lib/auth/passwordClient");

const urls = workKeyUrls("https://app.lumen.example");
const row = (over: Partial<KeyRow> = {}): KeyRow => ({
  id: "wk_aaaaaaaaaaaaaaaaaaaa",
  name: "Laptop",
  title: "“Laptop”",
  app: "claude_code",
  meta: "Claude Code · Read and write back",
  used: "last used 2 minutes ago",
  tool: "save_plan",
  state: "expires 24 Feb 2027",
  tone: "neutral",
  kind: "live",
  hint: "3f9q",
  canRevoke: true,
  revokeTitle: "Revoke “Laptop”?",
  sessions: null,
  transcripts: null,
  ...over,
});
const facts = {
  sees: "This key sees every task in Lumen, across Lumen Notes and Lumen Docs, as you do.",
  waits: "Its suggestions and drafted decisions wait in Review when you're in Lumen Notes.",
  writeBack: true,
  readOnly: null,
  expiryDays: [30, 90, 365] as const,
  defaultExpiryDays: 90,
  learnsRules: false,
  sites: false,
  base44: false,
  lovable: false,
  moreEditors: false,
};
const screen = (over: Partial<KeysScreen> = {}): KeysScreen => ({
  page: { name: "Lumen", brand: { id: "ten_lumen", name: "Lumen Notes" }, intro: WORK_KEY_LINES.intro, everyone: { scope: "organisation", leavers: WORK_KEY_LINES.leavers, otherBrands: null }, ...facts },
  view: "organisation",
  yours: [row()],
  everyone: { title: "Everyone's keys in Lumen", rows: [row({ id: "wk_bbbbbbbbbbbbbbbbbbbb", name: "Desk", title: "Sam's “Desk”", meta: "Cursor · Read only · Lumen Notes", revokeTitle: "Revoke Sam's “Desk”?" })] },
  apps: null,
  everyoneApps: null,
  signInAt: [],
  freshUntil: null,
  urls,
  can: [KEY_CAN_WORDS.read, ...KEY_CAN_WORDS.write],
  never: [...KEY_CAN_WORDS.never],
  ...over,
});
const app = (over: Partial<AppRow> = {}): AppRow => ({
  id: "wk_dddddddddddddddddddd",
  title: "“Claude Code”",
  address: "claude.example.test/oauth/client.json",
  local: false,
  meta: "Sites and Work · Read and make changes",
  used: "Connected 22 Dec · last used 2 minutes ago",
  stopped: null,
  canDisconnect: true,
  disconnect: disconnectWords({ title: "“Claude Code”", name: "“Claude Code”", brandName: "Lumen Notes" }),
  ...over,
});
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);

describe("the keys page", () => {
  it("shows what a key can and never does, your keys, and everyone's for an owner with the leavers line", () => {
    const out = html(createElement(KeysPage, { screen: screen() }));
    expect(out).toContain("Work keys");
    expect(out).toContain(WORK_KEY_LINES.intro);
    expect(out).toContain(WORK_KEY_LINES.seesWhatYouSee);
    expect(out).toContain("Make a key");
    expect(out).toContain("What a key can do");
    expect(out).toContain("Approve a plan, choose a decision or mark a check.");
    expect(out).toContain("Your keys");
    expect(out).toContain("Everyone&#x27;s keys in Lumen");
    expect(out).toContain("When someone leaves, revoke their keys here.");
    expect(out).toContain("Sam&#x27;s “Desk”");
    // Nothing that could be a key is on the page.
    expect(out).not.toMatch(/ygw_[a-z2-7]{20}_/);
  });

  it("on Free says reads only above the page, and a member's page has no one else's keys", () => {
    const out = html(
      createElement(KeysPage, {
        screen: screen({
          page: { ...screen().page, writeBack: false, readOnly: { page: WORK_KEY_LINES.readOnlyPage, dialog: WORK_KEY_LINES.readOnlyPlan }, intro: WORK_KEY_LINES.introReadOnly, everyone: null },
          view: "brand",
          everyone: null,
          yours: [],
          can: [KEY_CAN_WORDS.read],
        }),
      }),
    );
    expect(out).toContain("Reads only on Free. Writing back to Work comes with Pro.");
    expect(out).toContain(WORK_KEY_LINES.introReadOnly);
    expect(out).toContain("You have no keys here yet.");
    expect(out).not.toContain("Everyone&#x27;s keys");
    expect(out).not.toContain("Suggest a task");
  });
});

describe("a key's row", () => {
  it("shows its last tool, its state in its tone, and Revoke only for those who may", () => {
    const out = html(createElement(KeyList, { rows: [row(), row({ id: "wk_cccccccccccccccccccc", name: "Weekly report", title: "“Weekly report”", state: "expires in 6 days", tone: "amber", canRevoke: false })], empty: "", onRevoke: () => {} }));
    expect(out).toContain("Last used 2 minutes ago");
    expect(out).toContain("<code");
    expect(out).toContain("save_plan");
    expect(out).toContain("…3f9q");
    expect(out).toContain("text-amber-700");
    expect(out.match(/>Revoke</g)).toHaveLength(1);
  });

  it("says how many coding sessions a Claude Code key recorded", () => {
    const out = html(createElement(KeyList, { rows: [row({ sessions: "12 coding sessions" })], empty: "", onRevoke: () => {} }));
    expect(out).toContain("Claude Code · Read and write back · 12 coding sessions");
  });

  it("shows a revoked key by when, who and why, with no use line", () => {
    const out = html(createElement(KeyList, { rows: [row({ kind: "revoked", state: "revoked 12 Nov by you, Lost or leaked", canRevoke: false })], empty: "", onRevoke: () => {} }));
    expect(out).toContain("Revoked 12 Nov by you, Lost or leaked");
    expect(out).not.toContain("Last used");
  });
});

describe("making a key", () => {
  it("offers the four apps, both kinds of access, and 30, 90 or 365 days, with where its asks wait", () => {
    const out = html(createElement(MakeKeyFields, { facts, form: { name: "", app: "claude_code", access: "read_write", expiresInDays: 90 }, onChange: () => {} }));
    for (const w of ["Claude Code", "Cursor", "Another MCP app", "A script (reads only)", "Read and write back", "Read only", "30 days", "90 days", "365 days", 'placeholder="Laptop"']) expect(out, w).toContain(w);
    expect(out).toContain(facts.sees);
    expect(out).toContain("Its suggestions and drafted decisions wait in Review when you&#x27;re in Lumen Notes.");
  });

  it("says which tasks it sees and where its asks wait only for a key that opens Work", () => {
    const draw = (app: "claude_code" | "antigravity" | "base44" | "lovable", permissions?: Array<"work" | "sites" | "products">, sites = true) =>
      html(createElement(MakeKeyFields, { facts: { ...facts, sites, base44: true, lovable: true }, form: { name: "", app, access: "read_write", expiresInDays: 90, ...(permissions ? { permissions } : {}) }, onChange: () => {} }));
    const said = (out: string) => [facts.sees, facts.waits.replace(/'/g, "&#x27;")].map((line) => out.includes(line));
    for (const out of [draw("claude_code"), draw("claude_code", undefined, false), draw("antigravity", ["work", "sites"])]) expect(said(out)).toEqual([true, true]);
    for (const out of [draw("lovable"), draw("base44"), draw("antigravity"), draw("claude_code", ["sites"])]) expect(said(out)).toEqual([false, false]);
  });

  it("says beside Record coding sessions that summaries are read for rules, only while they are", () => {
    const draw = (learnsRules: boolean, app: "claude_code" | "antigravity" = "claude_code") =>
      html(createElement(MakeKeyFields, { facts: { ...facts, sites: true, learnsRules }, form: { name: "", app, access: "read_write", expiresInDays: 90, permissions: ["work"] }, onChange: () => {} }));
    const LINE = "Work also reads these chats&#x27; summaries to suggest rules for your team&#x27;s agents.";
    expect(draw(true)).toContain(`closing note. ${LINE}`);
    expect(draw(true).replace(` ${LINE}`, "")).toBe(draw(false));
    // Antigravity sends no summary, so nothing of its chats is read.
    expect(draw(true, "antigravity")).toContain("Record coding sessions");
    expect(draw(true, "antigravity")).not.toContain(LINE);
  });

  it("offers Record coding sessions, ticked, only for Claude Code that writes back", () => {
    const tick = html(createElement(MakeKeyFields, { facts, form: { name: "", app: "claude_code", access: "read_write", expiresInDays: 90 }, onChange: () => {} }));
    expect(tick).toContain("Record coding sessions");
    expect(tick).toMatch(/type="checkbox"[^>]*checked/);
    expect(recordsFor({ app: "claude_code", access: "read_write", sessions: false }, true)).toBe(false);
    expect(recordsFor({ app: "claude_code", access: "read" }, true)).toBeNull();
    expect(recordsFor({ app: "cursor", access: "read_write" }, true)).toBeNull();
    expect(recordsFor({ app: "claude_code", access: "read_write" }, false)).toBeNull();
    const cursor = html(createElement(MakeKeyFields, { facts, form: { name: "", app: "cursor", access: "read_write", expiresInDays: 90 }, onChange: () => {} }));
    expect(cursor).not.toContain("Record coding sessions");
  });

  it("offers Antigravity and what the key opens only while the Sites tools are on", () => {
    const form = { name: "", app: "claude_code" as const, access: "read_write" as const, expiresInDays: 90 };
    const off = html(createElement(MakeKeyFields, { facts, form, onChange: () => {} }));
    expect(off).not.toContain("Antigravity");
    expect(off).not.toContain(KEYS_PAGE_COPY.opens);
    const on = html(createElement(MakeKeyFields, { facts: { ...facts, sites: true }, form, onChange: () => {} }));
    expect(on).toContain("Antigravity");
    expect(on).toContain(KEYS_PAGE_COPY.opens);
    expect(on).toContain(KEYS_PAGE_COPY.opensWork);
    expect(on).toContain(KEYS_PAGE_COPY.opensSites.replace(/'/g, "&#x27;"));
    expect(appsFor(false)).not.toContain("antigravity");
    expect(appsFor(true)).toContain("antigravity");
    expect(permissionsFor(form, false)).toBeNull();
    expect(permissionsFor(form, true)).toEqual(["work"]);
    expect(permissionsFor({ app: "antigravity" }, true)).toEqual(["sites"]);
    expect(permissionsFor({ app: "antigravity", permissions: ["sites", "work"] }, true)).toEqual(["work", "sites"]);
    // Base44 (Work task 34): only while its tools are on; Sites and Products, never Work.
    expect(appsFor(true)).not.toContain("base44");
    expect(appsFor(true, false)).not.toContain("base44");
    expect(appsFor(false, true)).not.toContain("base44");
    expect(appsFor(true, true)).toContain("base44");
    // VS Code (website builder 8): only while SITES_MORE_EDITORS_ENABLED is on, and its tab too.
    expect(appsFor(true, true)).not.toContain("vscode");
    expect(appsFor(false, false, true)).not.toContain("vscode");
    expect(appsFor(true, false, true)).toContain("vscode");
    const sitesUrls = { ...urls, plugin: "https://github.com/acme/yougrow/tree/main/plugins/yougrow" };
    expect(tabsFor("claude_code", sitesUrls)).not.toContain("vscode");
    expect(tabsFor("claude_code", { ...sitesUrls, pluginRepo: { slug: "acme/yougrow", url: "https://github.com/acme/yougrow", folder: "plugins/yougrow" } })).toContain("vscode");
    // Base44 is in beta, open to every brand: its app is tagged Beta, and no other is.
    const fields = (app: "base44" | "claude_code") => html(createElement(MakeKeyFields, { facts: { ...facts, sites: true, base44: true }, form: { name: "", app, access: "read_write", expiresInDays: 90 }, onChange: () => {} }));
    expect(fields("base44")).toMatch(/Base44\s*(<!-- -->)?\s*<span[^>]*>Beta<\/span>/);
    expect(html(createElement(MakeKeyFields, { facts: { ...facts, sites: true }, form: { name: "", app: "claude_code", access: "read_write", expiresInDays: 90 }, onChange: () => {} }))).not.toContain(">Beta<");
    // Lovable (Work task 85): the same, by its own switch, with a Products tick that names it.
    for (const off of [appsFor(true, true, true), appsFor(true, true, true, false), appsFor(false, true, true, true)]) expect(off).not.toContain("lovable");
    expect(appsFor(true, false, false, true)).toContain("lovable");
    expect(appsFor(true, false, false, true)).not.toContain("base44");
    expect(permissionsFor({ app: "lovable", permissions: ["work", "products"] }, true)).toEqual(["products"]);
    const lovable = html(createElement(MakeKeyFields, { facts: { ...facts, sites: true, lovable: true }, form: { name: "", app: "lovable", access: "read_write", expiresInDays: 90 }, onChange: () => {} }));
    expect(lovable).toMatch(/Lovable\s*(<!-- -->)?\s*<span[^>]*>Beta<\/span>/);
    expect(lovable).toContain(KEYS_PAGE_COPY.opensProductsLovable.replace(/'/g, "&#x27;"));
    expect(lovable).not.toContain("Base44");
    expect(lovable).not.toContain(KEYS_PAGE_COPY.opensWork);
    expect(tabsFor("lovable", sitesUrls)).toEqual(["lovable"]);
    expect(tabsFor("base44", sitesUrls)).toEqual(["base44"]);
    for (const app of ["claude_code", "antigravity", "mcp_other"] as const) expect(tabsFor(app, sitesUrls)).not.toContain("lovable");
    const steps = html(createElement(ConnectSteps, { app: "lovable", urls: sitesUrls }));
    for (const line of ["Server name", "Server URL", "/api/mcp/sites", "Bearer token or API key", "Only me", "Copy Server URL"]) expect(steps).toContain(line);
    expect(permissionsFor({ app: "base44" }, true)).toEqual(["sites", "products"]);
    expect(permissionsFor({ app: "base44", permissions: ["work", "sites"] }, true)).toEqual(["sites"]);
    expect(permissionsFor({ app: "cursor", permissions: ["products", "sites"] }, true)).toEqual(["sites"]);
    expect(recordsFor({ app: "base44", access: "read_write", permissions: ["sites", "products"] }, true)).toBeNull();
    const none = html(createElement(MakeKeyFields, { facts: { ...facts, sites: true }, form: { ...form, permissions: [] }, onChange: () => {} }));
    expect(none).toContain(KEYS_PAGE_COPY.opensNone);
    // A key that doesn't open Work records no coding sessions.
    expect(recordsFor({ ...form, permissions: ["sites"] }, true)).toBeNull();
    // An Antigravity key opens Sites alone until Work is ticked; then it may record, never keep transcripts.
    expect(recordsFor({ ...form, app: "antigravity" }, true)).toBeNull();
    expect(recordsFor({ ...form, app: "antigravity", permissions: ["work", "sites"] }, true)).toBe(true);
    expect(transcriptsFor({ ...form, app: "antigravity", permissions: ["work", "sites"] }, { writeBack: true, transcripts: { keysMayKeep: true, keyHint: "" } })).toBeNull();
    expect(html(createElement(MakeKeyFields, { facts: { ...facts, sites: true }, form: { ...form, permissions: ["sites"] }, onChange: () => {} }))).not.toContain("Record coding sessions");
  });

  it("offers Keep full transcripts, ticked, only where the organisation keeps them and the key records sessions", () => {
    const keeps = { keysMayKeep: true, keyHint: "The whole conversation, with secrets and contact details removed on this computer and again on the server. Kept 180 days, in Europe." };
    const form = { name: "", app: "claude_code" as const, access: "read_write" as const, expiresInDays: 90 };
    const on = html(createElement(MakeKeyFields, { facts: { ...facts, transcripts: keeps }, form, onChange: () => {} }));
    expect(on).toContain("Keep full transcripts");
    expect(on).toContain(keeps.keyHint);
    expect(transcriptsFor(form, { writeBack: true, transcripts: keeps })).toBe(true);
    expect(transcriptsFor({ ...form, transcripts: false }, { writeBack: true, transcripts: keeps })).toBe(false);
    expect(transcriptsFor({ ...form, sessions: false }, { writeBack: true, transcripts: keeps })).toBeNull();
    expect(transcriptsFor(form, { writeBack: true, transcripts: { ...keeps, keysMayKeep: false } })).toBeNull();
    expect(transcriptsFor(form, { writeBack: true, transcripts: null })).toBeNull();
    expect(html(createElement(MakeKeyFields, { facts, form, onChange: () => {} }))).not.toContain("Keep full transcripts");
  });

  it("shows the organisation's transcripts row: a button for an owner, where it stands for everyone else", () => {
    const row = { title: "Keep full transcripts of coding sessions", line: "For all of Hearth Bakery. Owners only. Turned on by you on 26 Nov.", on: true, canChange: true, keysMayKeep: true, keyHint: "", name: "Hearth Bakery", noOwners: false, keyOff: null, turnOnHere: false };
    const owner = html(createElement(TranscriptsSetting, { row }));
    expect(owner).toContain("Keep full transcripts of coding sessions");
    expect(owner).toContain("Turned on by you on 26 Nov.");
    expect(owner).toContain("Turn off");
    const member = html(createElement(TranscriptsSetting, { row: { ...row, canChange: false } }));
    expect(member).not.toContain("Turn off");
    expect(member).toContain(">On<");
    expect(html(createElement(KeysPage, { screen: screen({ transcripts: row }) }))).toContain("Keep full transcripts of coding sessions");
    expect(html(createElement(KeysPage, { screen: screen() }))).not.toContain("Keep full transcripts of coding sessions");
    // Above the key lists, where it is seen before a key is made.
    const page = html(createElement(KeysPage, { screen: screen({ transcripts: row }) }));
    expect(page.indexOf("Keep full transcripts of coding sessions")).toBeLessThan(page.indexOf("Your keys"));
  });

  it("says why a key made now won't keep transcripts, with Turn on for an owner", () => {
    const form = { name: "", app: "claude_code" as const, access: "read_write" as const, expiresInDays: 90 };
    const off = { keysMayKeep: false, keyHint: "", name: "Hearth Bakery", keyOff: transcriptKeyOffLine("Hearth Bakery", true), turnOnHere: true };
    const owner = html(createElement(MakeKeyFields, { facts: { ...facts, transcripts: off }, form, onChange: () => {}, onTurnOn: () => {} }));
    expect(owner).toContain("Full transcripts are off for Hearth Bakery, so this key won&#x27;t keep them.");
    expect(owner).toContain(">Turn on for Hearth Bakery</button>");
    expect(owner).not.toContain("Keep full transcripts<");
    const member = html(createElement(MakeKeyFields, { facts: { ...facts, transcripts: { ...off, keyOff: transcriptKeyOffLine("Hearth Bakery", false), turnOnHere: false } }, form, onChange: () => {}, onTurnOn: () => {} }));
    expect(member).toContain("Its owners can turn them on, on Work keys.");
    expect(member).not.toContain("Turn on for");
    const nobody = html(createElement(MakeKeyFields, { facts: { ...facts, transcripts: { ...off, keyOff: transcriptNoOwnersLine("Hearth Bakery"), turnOnHere: false } }, form, onChange: () => {} }));
    expect(nobody).toContain("Hearth Bakery has no owners yet, so nobody can turn this on.");
    // A key that doesn't record sessions says nothing about transcripts.
    expect(html(createElement(MakeKeyFields, { facts: { ...facts, transcripts: off }, form: { ...form, sessions: false }, onChange: () => {}, onTurnOn: () => {} }))).not.toContain("Full transcripts are off");
  });

  it("says on each key that records sessions whether it keeps transcripts", () => {
    const out = html(createElement(KeyList, { rows: [row({ sessions: "Records coding sessions", transcripts: keyTranscriptsWords(false, true) }), row({ id: "wk_cccccccccccccccccccc", transcripts: keyTranscriptsWords(true, true) })], empty: "", onRevoke: () => {} }));
    expect(out).toContain("Records coding sessions · No transcripts: make a new key to keep them");
    expect(out).toContain("Keeps transcripts");
    expect(keyTranscriptsWords(false, false)).toBe("No transcripts");
  });

  it("fixes a script, and every key on Free, to Read only, and says why", () => {
    expect(accessFor({ app: "script", access: "read_write" }, true)).toEqual({ access: "read", fixed: true });
    expect(accessFor({ app: "cursor", access: "read_write" }, false)).toEqual({ access: "read", fixed: true });
    expect(accessFor({ app: "cursor", access: "read_write" }, true)).toEqual({ access: "read_write", fixed: false });
    const script = html(createElement(MakeKeyFields, { facts, form: { name: "Weekly report", app: "script", access: "read_write", expiresInDays: 30 }, onChange: () => {} }));
    expect(script).toContain("A script reads only: Work&#x27;s API for scripts takes reads.");
    expect(script).not.toContain("drafted decisions wait");
    const free = html(createElement(MakeKeyFields, { facts: { ...facts, writeBack: false, readOnly: { page: WORK_KEY_LINES.readOnlyPage, dialog: WORK_KEY_LINES.readOnlyPlan } }, form: { name: "", app: "claude_code", access: "read_write", expiresInDays: 90 }, onChange: () => {} }));
    expect(free).toContain("Free plans connect read only. Writing back to Work comes with Pro.");
    expect(free).toContain("disabled");
  });
});

describe("signing in again for a key", () => {
  it("comes back to Work keys with the make dialog open, and never to another site", () => {
    expect(MAKE_KEY_AFTER_SIGN_IN).toBe("/admin/work/keys?make=1");
    expect(loginPath(MAKE_KEY_AFTER_SIGN_IN)).toBe("/login?next=%2Fadmin%2Fwork%2Fkeys%3Fmake%3D1");
    expect(afterSignInPath(`?next=${encodeURIComponent(MAKE_KEY_AFTER_SIGN_IN)}`)).toBe(MAKE_KEY_AFTER_SIGN_IN);
    expect(opensMakeDialog({ make: "1" })).toBe(true);
    expect(opensMakeDialog({ make: "yes" })).toBe(false);
    expect(opensMakeDialog(undefined)).toBe(false);
    expect(loginPath()).toBe("/login");
    for (const bad of ["//evil.test", "https://evil.test/admin", "/\\evil.test", "/login?next=/admin"]) expect(loginPath(bad), bad).toBe("/login");
    expect(KEYS_PAGE_COPY.signInThen).toBe("You'll come back here to make your key.");
  });
});

describe("a key shown once", () => {
  it("shows only its prefix and last 4 characters until asked, with Copy and the lines for its app", () => {
    const { token } = newWorkKey();
    const out = html(createElement(KeyShownOnce, { token, app: "claude_code", urls }));
    expect(out).not.toContain(token);
    expect(out).toContain(`ygw_…${token.slice(-4)}`);
    expect(out).toContain("Copy key");
    // One block: the prompt sign on its opening line only, and a visible ask for the key.
    expect(out).toContain(">$ (</div>");
    expect(out).toContain("  printf &#x27;Paste your Work key, then press Enter: &#x27;");
    expect(out).toContain("  read -rs YOUGROW_WORK_KEY");
    expect(out).not.toContain("$ read -rs");
    expect(out).toContain("--scope user yougrow-work https://app.lumen.example/api/mcp/work");
    expect(out).toContain(WORK_KEY_LINES.shownOnce);
    expect(out).toContain("Keep it out of your repo and out of chats: never in a project&#x27;s .mcp.json or .cursor/mcp.json.");
    for (const tab of ["Claude Code", "Cursor", "Another MCP app", "A script"]) expect(out).toContain(`>${tab}</button>`);
  });

  it("adds the hook's install line for a Claude Code key that records coding sessions, and only then", () => {
    const { token } = newWorkKey();
    const records = html(createElement(KeyShownOnce, { token, app: "claude_code", urls, records: true }));
    expect(records).toContain("  export YOUGROW_WORK_KEY");
    expect(records).toContain("  npx -y @yougrowai/node@0.8.0 work-hook install https://app.lumen.example");
    // The block ends the key's life in the terminal, so there is no unset line.
    expect(records).not.toContain("unset YOUGROW_WORK_KEY");
    expect(records).not.toContain(token);
    const none = html(createElement(KeyShownOnce, { token, app: "claude_code", urls }));
    expect(none).not.toContain("work-hook install");
    expect(none).not.toContain("export YOUGROW_WORK_KEY");
  });

  it("shows Antigravity's lines only for an Antigravity key: they replace both of its YouGrow servers", () => {
    const { token } = newWorkKey();
    const withPlugin = { ...urls, plugin: "https://github.com/acme/yougrow/tree/main/plugins/yougrow" };
    const claude = html(createElement(KeyShownOnce, { token, app: "claude_code", urls: withPlugin }));
    expect(claude).not.toContain(">Antigravity</button>");
    expect(claude).not.toContain("agy mcp add");
    const ag = html(createElement(KeyShownOnce, { token, app: "antigravity", urls: withPlugin }));
    expect(ag).toContain(">Antigravity</button>");
    expect(ag).toContain("agy mcp add --header &quot;Authorization: Bearer $YOUGROW_WORK_KEY&quot; yougrow-sites");
    expect(ag).not.toContain(token);
  });

  it("opens on the tab for the key's app", () => {
    const { token } = newWorkKey();
    const out = html(createElement(KeyShownOnce, { token, app: "cursor", urls }));
    expect(out).toContain("~/.cursor/mcp.json");
    expect(out).toContain("Bearer &lt;your key&gt;");
    // Never the shell profile: a variable there reaches every command an agent runs.
    expect(out).not.toContain("env:");
    expect(out).not.toContain("set it in your shell profile");
    expect(out).not.toContain(token);
  });
});

describe("the other editors on Work keys (website builder 8, SITES_MORE_EDITORS_ENABLED)", () => {
  const repo = { slug: "acme/yougrow", url: "https://github.com/acme/yougrow", folder: "plugins/yougrow" };
  const off = { ...urls, plugin: `${repo.url}/tree/main/plugins/yougrow` };
  const on = { ...off, pluginRepo: repo };
  const form = { name: "", app: "claude_code" as const, access: "read_write" as const, expiresInDays: 90 as const };

  it("offers VS Code and calls Cursor Grok Build (Cursor) only while the switch is on", () => {
    const before = html(createElement(MakeKeyFields, { facts: { ...facts, sites: true }, form, onChange: () => {} }));
    expect(before).not.toContain("VS Code");
    expect(before).not.toContain("Grok Build");
    expect(before).toContain(">Cursor<");
    const after = html(createElement(MakeKeyFields, { facts: { ...facts, sites: true, moreEditors: true }, form, onChange: () => {} }));
    expect(after).toContain("VS Code");
    expect(after).toContain("Grok Build (Cursor)");
  });

  it("shows each editor's plugin part first for a key that opens Sites, and the same tabs as before while off", () => {
    const { token } = newWorkKey();
    const was = html(createElement(KeyShownOnce, { token, app: "claude_code", urls: off, opens: ["work", "sites"] }));
    expect(was).toBe(html(createElement(KeyShownOnce, { token, app: "claude_code", urls: off })));
    const claude = html(createElement(KeyShownOnce, { token, app: "claude_code", urls: on, opens: ["work", "sites"] }));
    expect(claude).toContain(">$ claude plugin marketplace add acme/yougrow --sparse .claude-plugin plugins/yougrow</div>");
    expect(claude).toContain("--scope user yougrow-sites https://app.lumen.example/api/mcp/sites");
    for (const tab of ["Claude Code", "Grok Build (Cursor)", "VS Code", "Another MCP app", "A script"]) expect(claude).toContain(`>${tab}</button>`);
    const grok = html(createElement(KeyShownOnce, { token, app: "cursor", urls: on, opens: ["work", "sites"] }));
    expect(grok).toContain("Grok Build&#x27;s Marketplace");
    expect(grok).toContain("  cp -R &quot;$d/plugins/yougrow&quot; ~/.cursor/plugins/local/yougrow");
    expect(grok).toContain("&quot;yougrow-sites&quot;");
    expect(grok.indexOf("~/.cursor/plugins/local/yougrow")).toBeLessThan(grok.indexOf("&quot;mcpServers&quot;"));
    const vscode = html(createElement(KeyShownOnce, { token, app: "vscode", urls: on, opens: ["work", "sites"] }));
    expect(vscode).toContain('href="vscode://chat-plugin/install?source=acme%2Fyougrow&amp;plugin=yougrow"');
    expect(vscode).toContain("~/.copilot/mcp-config.json");
    expect(vscode).toContain("&quot;type&quot;: &quot;http&quot;");
    for (const out of [claude, grok, vscode]) expect(out).not.toContain(token.slice(4));
    // A Work only key: no plugin part, Work's server alone.
    const work = html(createElement(KeyShownOnce, { token, app: "vscode", urls: on, opens: ["work"] }));
    expect(work).not.toContain("chat-plugin/install");
    expect(work).not.toContain("yougrow-sites");
  });
});

describe("revoking a key", () => {
  it("asks why, with the four reasons", () => {
    const out = html(createElement(RevokeWhy, { why: null, onChange: () => {} }));
    for (const w of ["Lost or leaked", "Not needed", "Left the team", "Replaced"]) expect(out).toContain(w);
    expect(WORK_KEY_LINES.revokeSoon).toBe("It stops working within a minute.");
  });
});

describe("connected apps (website builder 9)", () => {
  it("shows no section while sign in is off, and none of a connection among keys", () => {
    const out = html(createElement(KeysPage, { screen: screen() }));
    expect(out).not.toContain(CONNECTED_APPS_COPY.title);
    expect(out).not.toContain("Disconnect");
  });

  it("lists your connected apps apart from your keys, and everyone's for those who see everyone's keys", () => {
    const out = html(
      createElement(KeysPage, {
        screen: screen({
          apps: [app()],
          everyoneApps: { title: "Everyone's connected apps in Lumen", rows: [app({ id: "wk_eeeeeeeeeeeeeeeeeeee", title: "Jo Park's Claude", meta: "Work · Read only · Lumen Notes" })] },
        }),
      }),
    );
    expect(out).toContain(CONNECTED_APPS_COPY.title);
    expect(out).toContain("Apps you connected by signing in, with no key. Each one acts as you in the brand you picked. Disconnect one and it stops within a minute.");
    expect(out).toContain("Everyone&#x27;s connected apps in Lumen");
    expect(out).toContain("Admins only, like everyone&#x27;s keys.");
    expect(out).toContain("Jo Park&#x27;s Claude");
    // Your keys come first, then your apps.
    expect(out.indexOf("Your keys")).toBeLessThan(out.indexOf(CONNECTED_APPS_COPY.title));
  });

  it("says so when none are connected", () => {
    const out = html(createElement(KeysPage, { screen: screen({ apps: [] }) }));
    expect(out).toContain(CONNECTED_APPS_COPY.none);
  });

  it("gives both server addresses when none are connected, and how to connect an AI app", () => {
    const signInAt = [
      { label: "Sites" as const, url: "https://app.lumen.example/api/mcp/sites" },
      { label: "Work" as const, url: "https://app.lumen.example/api/mcp/work" },
    ];
    const out = html(createElement(KeysPage, { screen: screen({ apps: [], everyoneApps: { title: "Everyone's connected apps in Lumen", rows: [] }, signInAt }) }));
    expect(out).toContain(CONNECTED_APPS_COPY.noneAdd);
    expect(out).toContain("<strong>Sites</strong>");
    expect(out).toContain("https://app.lumen.example/api/mcp/sites</code>");
    expect(out).toContain("https://app.lumen.example/api/mcp/work</code>");
    expect(out).toContain(`href="/help/connect-an-ai-app"`);
    expect(out).toContain(CONNECTED_APPS_COPY.howTo);
    // Everyone's empty list stays a line: the addresses are for the person's own apps.
    expect(out).toContain(CONNECTED_APPS_COPY.noOthers);
    expect(out.match(/api\/mcp\/sites<\/code>/g)).toHaveLength(1);
    // With an app connected, the list shows instead.
    const one = html(createElement(KeysPage, { screen: screen({ apps: [app()], signInAt }) }));
    expect(one).not.toContain(CONNECTED_APPS_COPY.noneAdd);
  });

  it("shows the address YouGrow read for an app plainly, or Unverified and Runs on your computer, with Disconnect only for those who may", () => {
    const out = html(
      createElement(ConnectedAppList, {
        rows: [app(), app({ id: "wk_ffffffffffffffffffff", title: "“Page helper”", address: null, local: true, meta: "Sites · Read only", used: "Connected today · not used yet", canDisconnect: false })],
        empty: "",
        onDisconnect: () => {},
      }),
    );
    expect(out).toContain("claude.example.test/oauth/client.json");
    expect(out).not.toMatch(/green|emerald/);
    expect(out).toContain("Unverified");
    expect(out).toContain("Runs on your computer · Sites · Read only");
    expect(out).toContain("Connected today · not used yet");
    expect(out.match(/>Disconnect</g)).toHaveLength(1);
    // A connected app has no key, so no key's last characters.
    expect(out).not.toContain("…");
  });

  it("words Disconnect for the app and the brand it acts in", () => {
    expect(disconnectWords({ title: "Jo Park's Claude", name: "Claude", brandName: "Fernhill Plants" })).toEqual({
      title: "Disconnect Jo Park's Claude?",
      about: "It stops working in Fernhill Plants within a minute. What it already wrote in Work stays, marked with its name.",
      again: "To use it again, sign in from Claude.",
    });
  });
});
