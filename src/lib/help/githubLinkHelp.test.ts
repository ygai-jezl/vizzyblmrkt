import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { pageMarkdown } from "@/lib/developers/agentDocs";
import { connectErrorMessage } from "@/components/admin/connectErrors";
import { HELD_BACK_COPY } from "@/components/admin/connect/GitHubRepoChooser";
import { REFRESH_COPY } from "@/components/admin/connect/GitHubRefreshCard";
import { helpPageMarkdown } from "./agentFiles";

// Connecting GitHub with GITHUB_APP_LINK_ENABLED on authorises first and offers Which GitHub
// account?; with it off, the pages read as before. help.test.ts reads the help pages with the
// switch on, so the off state and /developers/connect-your-code are checked here. The banner
// for repositories changed on an install the brand doesn't hold shows whatever the switch says
// (decision 11), so its row is there in both states.
afterEach(() => vi.unstubAllEnvs());

const ORIGIN = "https://app.example.com";
const help = (linking: string) => {
  vi.stubEnv("GITHUB_APP_LINK_ENABLED", linking);
  return helpPageMarkdown("connected-accounts", ORIGIN)!;
};
const devDocs = (linking: string) => {
  vi.stubEnv("GITHUB_APP_LINK_ENABLED", linking);
  return pageMarkdown("connect-your-code", ORIGIN)!;
};

const AUTHORISE = "GitHub asks you to authorise YouGrow. This only checks who you are.";
const ALREADY = "Already installed on your account or organisation? Under **Which GitHub account?**, press **Use this** next to it.";
const PICK_ORG = "again and pick the organisation under **Which GitHub account?**";
const NEW_ROWS = [
  '"That choice expired."',
  '"That GitHub account wasn\'t one of the choices."',
  '"You can see only some of the repositories on that install"',
  '"Your GitHub repositories were updated. To let this brand read the ones you added, confirm below."',
  '"Other brands connected to this GitHub account keep their own list."',
  '"Your GitHub repositories were updated. Any you added are held back"',
  '"Repositories added after it was connected wait until an admin who can see all of its repositories connects again."',
  '"Connect GitHub again so YouGrow keeps a list of the repositories this brand may read."',
];
const NOT_CONNECTED = '"This brand isn\'t connected to that GitHub account."';

describe("Connected accounts: Connect GitHub", () => {
  it("switch on: the authorise step, Which GitHub account?, the finish after a request, and the new messages", () => {
    const md = help("true");
    expect(md).toContain(AUTHORISE);
    expect(md).toContain(ALREADY);
    expect(md).toContain("Installs where you can see only some of the repositories aren't listed, and the card says how many it left out.");
    expect(md).toContain(PICK_ORG);
    expect(md).toContain("which opens that install's own settings page");
    // The whole-install check is made when an install is linked, and repos added later are held back.
    expect(md).toContain("YouGrow reads only the repos an install had when you connected it. A repo added to it later is held back");
    // Adding on GitHub asks to confirm, on a card naming the brand.
    expect(md).toContain("If that admin adds the repo on GitHub themselves, YouGrow asks them when GitHub sends them back");
    expect(md).toContain("Check the brand, then press **Add to** it, or **Not now**.");
    expect(md).not.toContain("Every brand connected to that install can read the repos you add.");
    for (const row of [...NEW_ROWS, NOT_CONNECTED]) expect(md).toContain(row);
  });

  it("switch off: as before, with only the not connected row added", () => {
    const md = help("");
    expect(md).not.toContain(AUTHORISE);
    expect(md).not.toContain("Which GitHub account?");
    expect(md).toContain("Once an owner approves it, press **Install on GitHub (read-only)** again. To change which repos");
    expect(md).not.toContain("Every brand connected to that install");
    expect(md).not.toContain("held back");
    expect(md).not.toContain("Connect again");
    for (const row of NEW_ROWS) expect(md).not.toContain(row);
    expect(md).toContain(NOT_CONNECTED);
  });

  it.each(["", "true"])("keeps house style with the switch at %j", (linking) => {
    const md = help(linking);
    for (const line of md.split("\n")) expect(dashesIn(line), line).toEqual([]);
    expect(aiTellsIn(md)).toEqual([]);
  });

  it("quotes the banners word for word", () => {
    for (const [reason, quote] of [
      ["choice_expired", "That choice expired."],
      ["not_a_choice", "That GitHub account wasn't one of the choices."],
      ["installation_partial", "You can see only some of the repositories on that install"],
      ["not_connected", "This brand isn't connected to that GitHub account."],
    ] as const) {
      expect(connectErrorMessage(reason, "GitHub").startsWith(quote), reason).toBe(true);
    }
  });

  it("quotes the held back lines word for word", () => {
    expect(HELD_BACK_COPY.updatedHeld.startsWith("Your GitHub repositories were updated. Any you added are held back")).toBe(true);
    expect(HELD_BACK_COPY.why).toBe("Repositories added after it was connected wait until an admin who can see all of its repositories connects again.");
    expect(HELD_BACK_COPY.relink).toBe("Connect GitHub again so YouGrow keeps a list of the repositories this brand may read.");
    expect(HELD_BACK_COPY.again).toBe("Connect again");
    expect(HELD_BACK_COPY.updatedConfirm).toBe("Your GitHub repositories were updated. To let this brand read the ones you added, confirm below.");
    expect(REFRESH_COPY.note).toBe("Other brands connected to this GitHub account keep their own list.");
    expect([REFRESH_COPY.titleStart, REFRESH_COPY.add, REFRESH_COPY.notNow]).toEqual(["Add repositories to", "Add to", "Not now"]);
  });
});

describe("/developers/connect-your-code: Connect GitHub", () => {
  it("switch on: authorise, Already installed?, the finish after approval and the install's own page", () => {
    const md = devDocs("true");
    expect(md).toContain("GitHub asks you to **authorise** YouGrow. This only confirms who you are.");
    expect(md).toContain("### Already installed?");
    expect(md).toContain("Only installs where you can see every repository the app reads are listed");
    expect(md).toContain("and the card says how many it left out.");
    expect(md).toContain(
      "That check is made when you connect, and YouGrow keeps the list of repositories the install had then. Repositories added to the install later are held back until an admin who can see every repository on it connects again.",
    );
    expect(md).toContain("YouGrow shows a card that names the brand you have open and lists the new repositories");
    expect(md).toContain("One added later is held back, and the list says how many");
    expect(md).toContain("again in YouGrow and pick the organisation under **Which GitHub account?** to finish.");
    expect(md).toContain("That opens the install's own settings page on GitHub.");
    expect(md).not.toContain("Choose **Configure**");
  });

  it("switch off: as before", () => {
    const md = devDocs("");
    expect(md).not.toContain("authorise** YouGrow");
    expect(md).not.toContain("Already installed?");
    expect(md).toContain("press **Connect GitHub** again in YouGrow to finish.");
    expect(md).toContain("Choose **Configure**");
    expect(md).toContain("The list shows exactly the repositories the app was granted.");
    expect(md).not.toContain("held back");
  });

  it.each(["", "true"])("keeps house style with the switch at %j", (linking) => {
    const md = devDocs(linking);
    for (const line of md.split("\n")) expect(dashesIn(line), line).toEqual([]);
    expect(aiTellsIn(md)).toEqual([]);
    expect(md).not.toMatch(/ {2}|\[object Object\]|undefined/);
  });
});
