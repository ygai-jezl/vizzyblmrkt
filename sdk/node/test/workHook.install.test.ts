import { describe, it, expect, afterEach } from "vitest";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32 as zlibCrc32 } from "node:zlib";
import { newWorkKey } from "../../../src/lib/work/keys/token";
import { hookEntries, install, launcherText, mergeSettings, uninstall, userSettingsFile, type InstallDeps } from "../src/workHook/install.js";
import { crc32, isWorkKey, readKey, saveKey } from "../src/workHook/keychain.js";
import { pathsFor, readConfig, writeConfig } from "../src/workHook/state.js";
import { answer, COPY, fakeRunner, fakeWork, madeUpWorkKey, tempHome, type RunCall, type TempHome } from "./workHook.helpers";

/**
 * `work-hook install` (decisions S6 and S7): it adds its nine hooks beside the person's own, keeps a
 * dated backup, never writes a project's settings, and keeps the key in the keychain or a private
 * file, never in settings.
 */

let home: TempHome | null = null;
afterEach(() => {
  home?.done();
  home = null;
});

const ME = answer(200, { key: { name: "Laptop", app: "Claude Code", access: "Read and write back" }, sessions: { records: "This key records each Claude Code chat its hook sees as a coding session." }, transcripts: "This key keeps each session's full transcript." });

/** A hook source folder with made up module files, as the package's dist/workHook holds. */
function hookSource(h: TempHome, mark = "1"): string {
  const dir = join(h.home, `pkg-${mark}`);
  mkdirSync(dir, { recursive: true });
  for (const f of ["cli", "run", "events", "transcript", "title", "scan", "keychain", "git", "state", "install"]) writeFileSync(join(dir, `${f}.js`), `export const name = "${f}${mark}";\n`);
  writeFileSync(join(dir, "cli.d.ts"), "export {};\n");
  return dir;
}

function setup(o: { me?: ReturnType<typeof answer>; say?: boolean | null; env?: Record<string, string | undefined>; platform?: NodeJS.Platform; runner?: ReturnType<typeof fakeRunner> } = {}) {
  const h = tempHome();
  home = h;
  const key = madeUpWorkKey();
  const out: string[] = [];
  const asked: string[] = [];
  const work = fakeWork(() => o.me ?? ME);
  const runner = o.runner ?? fakeRunner(() => ({ code: 1, stdout: "" }));
  const d: InstallDeps = {
    paths: h.paths,
    env: { YOUGROW_WORK_KEY: key, ...o.env },
    platform: o.platform ?? "linux",
    now: () => new Date("2026-11-28T16:05:09.000Z"),
    hookSource: hookSource(h),
    request: work.request,
    run: runner.run,
    out: (t) => out.push(t),
    ask: async (q) => {
      asked.push(q);
      return o.say === undefined ? true : o.say;
    },
  };
  const settings = join(h.home, ".claude", "settings.json");
  return { h, d, key, out, asked, sent: work.sent, calls: runner.calls, settings };
}

/** An earlier install's config, as if it saved its key elsewhere. */
function writeConfigFor(h: TempHome, o: { store: "keychain" | "file"; account: string }) {
  writeConfig(h.paths, { v: 1, url: COPY, store: o.store, account: o.account, installedAt: "2026-11-28T09:00:00.000Z", version: "0.6.2" });
}

const mine = { model: "opus", env: { EDITOR: "vim" }, hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }], PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "./check.sh" }] }] } };

describe("merging the hooks", () => {
  it("adds the nine entries beside the person's own, and replaces only its own on a second install", () => {
    const once = mergeSettings(mine, hookEntries());
    expect(once.ok).toBe(true);
    if (!once.ok) return;
    const hooks = once.settings.hooks as Record<string, unknown[]>;
    expect(Object.keys(hooks).sort()).toEqual(["Notification", "PostCompact", "PreCompact", "PreToolUse", "SessionEnd", "SessionStart", "Stop", "StopFailure", "UserPromptSubmit"]);
    expect(hooks.Stop).toEqual([mine.hooks.Stop[0], hookEntries().Stop]);
    expect(hooks.PreToolUse).toEqual([mine.hooks.PreToolUse[0], hookEntries().PreToolUse]);
    expect(once.settings.env).toEqual({ EDITOR: "vim" });
    expect(once.replaced).toBe(0);
    const twice = mergeSettings(once.settings, hookEntries());
    expect(twice.ok && twice.replaced).toBe(9);
    expect(twice.ok && twice.settings).toEqual(once.settings);
    const out = mergeSettings(once.settings, null);
    expect(out.ok && out.settings).toEqual(mine);
  });

  it("matches section 6b: start waits 10 seconds, PreCompact and SessionEnd 5, Stop and PostCompact in the background", () => {
    const e = hookEntries();
    expect(e.SessionStart).toEqual({ matcher: "startup|resume|clear|compact|fork", hooks: [{ type: "command", command: 'node "$HOME/.yougrow/work-hook.mjs" start', timeout: 10 }] });
    expect(e.Stop.hooks[0]).toEqual({ type: "command", command: 'node "$HOME/.yougrow/work-hook.mjs" stop', async: true });
    expect(e.PreCompact.hooks[0]).toMatchObject({ command: 'node "$HOME/.yougrow/work-hook.mjs" precompact', timeout: 5 });
    expect(e.PostCompact.hooks[0]).toMatchObject({ command: 'node "$HOME/.yougrow/work-hook.mjs" compact', async: true });
    expect(e.SessionEnd.hooks[0]).toMatchObject({ command: 'node "$HOME/.yougrow/work-hook.mjs" end', timeout: 5 });
    expect(hookEntries({ cloud: true }).SessionStart.hooks[0]!.command).toBe("npx -y @yougrowai/node@0.8.0 work-hook run start");
  });

  it("adds, from 0.6.1, UserPromptSubmit, Notification for three types and StopFailure, all in the background, locally and for the cloud", () => {
    const e = hookEntries();
    expect(e.UserPromptSubmit).toEqual({ hooks: [{ type: "command", command: 'node "$HOME/.yougrow/work-hook.mjs" prompt', async: true }] });
    expect(e.Notification).toEqual({ matcher: "permission_prompt|idle_prompt|elicitation_dialog", hooks: [{ type: "command", command: 'node "$HOME/.yougrow/work-hook.mjs" notify', async: true }] });
    expect(e.StopFailure).toEqual({ hooks: [{ type: "command", command: 'node "$HOME/.yougrow/work-hook.mjs" failure', async: true }] });
    const cloud = hookEntries({ cloud: true });
    expect([cloud.UserPromptSubmit, cloud.Notification, cloud.StopFailure].map((x) => x.hooks[0]!.command)).toEqual([
      "npx -y @yougrowai/node@0.8.0 work-hook run prompt",
      "npx -y @yougrowai/node@0.8.0 work-hook run notify",
      "npx -y @yougrowai/node@0.8.0 work-hook run failure",
    ]);
  });

  it("adds, from 0.8.0, PreToolUse for Work's own tools alone, which Claude Code waits for", () => {
    expect(hookEntries().PreToolUse).toEqual({ matcher: "mcp__yougrow-work__.*", hooks: [{ type: "command", command: 'node "$HOME/.yougrow/work-hook.mjs" tool', timeout: 5 }] });
    expect(hookEntries({ cloud: true }).PreToolUse.hooks[0]).toEqual({ type: "command", command: "npx -y @yougrowai/node@0.8.0 work-hook run tool", timeout: 30 });
  });

  it("refuses settings it can't read safely, and changes nothing", () => {
    expect(mergeSettings([], hookEntries())).toMatchObject({ ok: false });
    expect(mergeSettings({ hooks: [] }, hookEntries())).toMatchObject({ ok: false });
    expect(mergeSettings({ hooks: { Stop: {} } }, hookEntries())).toMatchObject({ ok: false });
  });
});

describe("work-hook install", () => {
  it("checks the key with Work, asks, then adds the hooks with a dated backup and never a project's settings", async () => {
    const s = setup();
    mkdirSync(join(s.h.home, ".claude"), { recursive: true });
    writeFileSync(s.settings, JSON.stringify(mine), { mode: 0o644 });
    const project = join(s.h.home, "orders-site", ".claude");
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, "settings.json"), "{}\n");
    expect(await install({ url: `${COPY}/admin/work/keys`, yes: false, keyStore: null }, s.d)).toBe(0);

    expect(s.sent.map((r) => [r.method, r.url, r.headers.authorization])).toEqual([["GET", `${COPY}/api/v2/work/me`, `Bearer ${s.key}`]]);
    expect(s.asked).toEqual(["Add them? (y/N) "]);
    expect(s.out).toContain("Work knows this key: Laptop, Claude Code, Read and write back.");
    const written = JSON.parse(readFileSync(s.settings, "utf8")) as Record<string, unknown>;
    expect(mergeSettings(mine, hookEntries())).toEqual({ ok: true, settings: written, replaced: 0 });
    expect(statSync(s.settings).mode & 0o777).toBe(0o644);
    const backups = readdirSync(join(s.h.home, ".claude")).filter((f) => f.endsWith(".bak"));
    expect(backups).toEqual(["settings.json.yougrow-20261128T160509.bak"]);
    expect(JSON.parse(readFileSync(join(s.h.home, ".claude", backups[0]!), "utf8"))).toEqual(mine);
    expect(readFileSync(join(project, "settings.json"), "utf8")).toBe("{}\n");

    // The key: in the private file on a computer with no keychain, never in any settings.
    expect(readFileSync(s.h.paths.keyFile, "utf8").trim()).toBe(s.key);
    expect(statSync(s.h.paths.keyFile).mode & 0o777).toBe(0o600);
    expect(readFileSync(s.settings, "utf8")).not.toContain(s.key);
    expect(written.env).toEqual({ EDITOR: "vim" });
    expect(readConfig(s.h.paths)).toMatchObject({ url: COPY, store: "file", account: "app.hearth.example", version: "0.8.0" });
    expect(readFileSync(s.h.paths.config, "utf8")).not.toContain(s.key);
    expect(s.out.join("\n")).not.toContain(s.key);
  });

  it("copies the hook into its own folder, with a launcher Claude Code runs", async () => {
    const s = setup();
    expect(await install({ url: COPY, yes: true, keyStore: null }, s.d)).toBe(0);
    const folders = readdirSync(s.h.paths.hookRoot);
    expect(folders).toHaveLength(1);
    expect(folders[0]).toMatch(/^0\.8\.0-[0-9a-f]{8}$/);
    const dir = join(s.h.paths.hookRoot, folders[0]!);
    expect(readdirSync(dir).sort()).toEqual(["cli.js", "events.js", "git.js", "install.js", "keychain.js", "package.json", "run.js", "scan.js", "state.js", "title.js", "transcript.js"]);
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))).toEqual({ type: "module" });
    expect(readFileSync(s.h.paths.hookFile, "utf8")).toBe(launcherText(folders[0]!));
    expect(launcherText(folders[0]!)).toContain(`await import("./hook/${folders[0]}/cli.js")`);
    // A new version replaces the old folder.
    s.d.hookSource = hookSource(s.h, "2");
    expect(await install({ url: COPY, yes: true, keyStore: null }, s.d)).toBe(0);
    const after = readdirSync(s.h.paths.hookRoot);
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(folders[0]);
    expect(readdirSync(join(s.h.home, ".claude")).filter((f) => f.endsWith(".bak"))).toHaveLength(1);
  });

  it("changes nothing when the person says no, or nobody can answer", async () => {
    for (const say of [false, null]) {
      const s = setup({ say });
      expect(await install({ url: COPY, yes: false, keyStore: null }, s.d)).toBe(1);
      expect(existsSync(s.settings)).toBe(false);
      expect(existsSync(s.h.paths.dir)).toBe(false);
    }
  });

  it("refuses an address it won't send to, a key that isn't whole, and a key Work doesn't take", async () => {
    const http = setup();
    expect(await install({ url: "http://app.hearth.example", yes: true, keyStore: null }, http.d)).toBe(2);
    const noKey = setup({ env: { YOUGROW_WORK_KEY: "" } });
    expect(await install({ url: COPY, yes: true, keyStore: null }, noKey.d)).toBe(2);
    // One block that asks for the key and installs with it, for this same copy.
    expect(noKey.out).toEqual([
      "Paste these into your own terminal as one block, and paste your Work key when it asks:",
      "  (",
      "  printf 'Paste your Work key, then press Enter: '",
      "  read -rs YOUGROW_WORK_KEY",
      "  echo",
      "  export YOUGROW_WORK_KEY",
      `  npx -y @yougrowai/node@0.8.0 work-hook install ${COPY}`,
      "  )",
    ]);
    const broken = setup();
    broken.d.env = { YOUGROW_WORK_KEY: `${broken.key.slice(0, -1)}${broken.key.endsWith("A") ? "B" : "A"}` };
    expect(await install({ url: COPY, yes: true, keyStore: null }, broken.d)).toBe(2);
    expect(broken.sent).toHaveLength(0);
    const revoked = setup({ me: answer(401, { error: "key_revoked", message: "This Work key was revoked." }) });
    expect(await install({ url: COPY, yes: true, keyStore: null }, revoked.d)).toBe(1);
    expect(revoked.out.join("\n")).toContain("This Work key was revoked.");
    expect(existsSync(revoked.h.paths.dir)).toBe(false);
  });

  it("updates with the key an earlier install saved for the same copy, as the line Review gives says", async () => {
    const s = setup();
    expect(await install({ url: COPY, yes: true, keyStore: null }, s.d)).toBe(0);
    // A later terminal, with no key in it: the hook's update line works as written.
    s.d.env = {};
    s.d.hookSource = hookSource(s.h, "2");
    s.out.length = 0;
    expect(await install({ url: COPY, yes: true, keyStore: null }, s.d)).toBe(0);
    expect(s.out).toContain("Using the key the earlier install saved on this computer.");
    expect(s.out.join("\n")).not.toContain("Chats already open move");
    expect(s.sent.map((r) => r.headers.authorization)).toEqual([`Bearer ${s.key}`, `Bearer ${s.key}`]);
    expect(readFileSync(s.h.paths.keyFile, "utf8").trim()).toBe(s.key);
    expect(s.out.join("\n")).not.toContain(s.key);
    // A key given in the terminal: chats already open move to it.
    s.d.env = { YOUGROW_WORK_KEY: s.key };
    s.out.length = 0;
    expect(await install({ url: COPY, yes: true, keyStore: null }, s.d)).toBe(0);
    expect(s.out).toContain(`Chats already open move to ${COPY} at their next turn, each as a new coding session.`);
    s.d.env = {};
    s.sent.length = 0;
    // Another copy's saved key is never sent here: it asks for one.
    s.out.length = 0;
    expect(await install({ url: "https://app.lumen.example", yes: true, keyStore: null }, s.d)).toBe(2);
    expect(s.out[0]).toBe("Paste these into your own terminal as one block, and paste your Work key when it asks:");
    expect(s.out).toContain("  npx -y @yougrowai/node@0.8.0 work-hook install https://app.lumen.example");
    expect(s.sent).toHaveLength(0);
  });

  it("says to make a new key when the saved one no longer works", async () => {
    const s = setup();
    expect(await install({ url: COPY, yes: true, keyStore: null }, s.d)).toBe(0);
    s.d.env = {};
    s.d.request = fakeWork(() => answer(401, { error: "key_revoked", message: "This Work key was revoked." })).request;
    s.out.length = 0;
    expect(await install({ url: COPY, yes: true, keyStore: null }, s.d)).toBe(1);
    expect(s.out).toContain("Make a new key on Work keys, then paste these as one block and paste the new key when it asks:");
    expect(s.out).toContain("  printf 'Paste your Work key, then press Enter: '");
    expect(s.out).toContain(`  npx -y @yougrowai/node@0.8.0 work-hook install ${COPY}`);
  });

  it("leaves settings it can't read as they are, and says what to add", async () => {
    const s = setup();
    mkdirSync(join(s.h.home, ".claude"), { recursive: true });
    writeFileSync(s.settings, "{ // a comment\n}");
    expect(await install({ url: COPY, yes: true, keyStore: null }, s.d)).toBe(1);
    expect(readFileSync(s.settings, "utf8")).toBe("{ // a comment\n}");
    expect(s.out.join("\n")).toContain('"SessionStart": [');
  });

  it("writes through a settings file that is a link, and uses CLAUDE_CONFIG_DIR when it is set", async () => {
    const s = setup();
    const dotfiles = join(s.h.home, "dotfiles");
    mkdirSync(dotfiles);
    writeFileSync(join(dotfiles, "claude-settings.json"), JSON.stringify(mine));
    mkdirSync(join(s.h.home, ".claude"));
    symlinkSync(join(dotfiles, "claude-settings.json"), s.settings);
    expect(await install({ url: COPY, yes: true, keyStore: null }, s.d)).toBe(0);
    expect(JSON.parse(readFileSync(join(dotfiles, "claude-settings.json"), "utf8")).hooks.SessionStart).toHaveLength(1);
    expect(userSettingsFile("/home/tom", { CLAUDE_CONFIG_DIR: "/home/tom/.config/claude" })).toBe("/home/tom/.config/claude/settings.json");
    expect(userSettingsFile("/home/tom", {})).toBe("/home/tom/.claude/settings.json");
  });

  it("uninstall takes out its own hooks only, forgets the key and removes its files", async () => {
    const s = setup();
    mkdirSync(join(s.h.home, ".claude"), { recursive: true });
    writeFileSync(s.settings, JSON.stringify(mine));
    expect(await install({ url: COPY, yes: true, keyStore: null }, s.d)).toBe(0);
    expect(Object.keys(JSON.parse(readFileSync(s.settings, "utf8")).hooks)).toEqual(expect.arrayContaining(["UserPromptSubmit", "Notification", "StopFailure"]));
    expect(await uninstall({ yes: true }, s.d)).toBe(0);
    expect(JSON.parse(readFileSync(s.settings, "utf8"))).toEqual(mine);
    for (const p of [s.h.paths.hookFile, s.h.paths.keyFile, s.h.paths.config, s.h.paths.hookRoot]) expect(existsSync(p)).toBe(false);
  });
});

describe("work-hook install --for antigravity (website builder slice 4)", () => {
  const AG_ME = answer(200, { key: { name: "Studio Mac", app: "Antigravity", access: "Read and write back" }, sessions: { records: "This key records each Antigravity conversation as a coding session." } });
  const forAntigravity = (o: Parameters<typeof setup>[0] = {}) => {
    const s = setup({ me: AG_ME, ...o });
    const agPaths = pathsFor(s.h.home, "antigravity");
    s.d.app = "antigravity";
    s.d.paths = agPaths;
    return { ...s, agPaths };
  };

  it("checks the key is an Antigravity key, asks, then saves it apart and touches no settings file", async () => {
    const s = forAntigravity({ say: true });
    mkdirSync(join(s.h.home, ".claude"), { recursive: true });
    writeFileSync(s.settings, JSON.stringify(mine));
    expect(await install({ url: COPY, yes: false, keyStore: null }, s.d)).toBe(0);
    expect(s.asked).toEqual(["Go ahead? (y/N) "]);
    expect(JSON.parse(readFileSync(s.settings, "utf8"))).toEqual(mine);
    expect(readdirSync(join(s.h.home, ".claude")).filter((f) => f.endsWith(".bak"))).toEqual([]);
    // Its own key file, config and account, never Claude Code's.
    expect(readFileSync(s.agPaths.keyFile, "utf8").trim()).toBe(s.key);
    expect(s.agPaths.keyFile).toBe(join(s.h.home, ".yougrow", "work-key.antigravity"));
    expect(existsSync(s.h.paths.keyFile)).toBe(false);
    expect(existsSync(s.h.paths.config)).toBe(false);
    expect(readConfig(s.agPaths)).toMatchObject({ url: COPY, store: "file", account: "app.hearth.example", version: "0.8.0" });
    expect(existsSync(s.agPaths.hookFile)).toBe(true);
    expect(s.out).toContain("From the next Antigravity conversation on, each one is a coding session in Work, with no transcript. The YouGrow plugin's hooks run it, so keep the plugin installed.");
    expect(s.out.join("\n")).not.toContain(s.key);
  });

  it("refuses a key made for another app, and a Claude Code install refuses an Antigravity key", async () => {
    const claudeKey = forAntigravity({ me: ME });
    expect(await install({ url: COPY, yes: true, keyStore: null }, claudeKey.d)).toBe(1);
    expect(claudeKey.out.at(-1)).toContain("This key wasn't made for Antigravity, so nothing was installed.");
    expect(existsSync(claudeKey.agPaths.dir)).toBe(false);

    const agKey = setup({ me: AG_ME });
    expect(await install({ url: COPY, yes: true, keyStore: null }, agKey.d)).toBe(1);
    expect(agKey.out.at(-1)).toContain("This key was made for Antigravity, so nothing was installed.");
    expect(existsSync(agKey.settings)).toBe(false);
    expect(existsSync(agKey.h.paths.dir)).toBe(false);
  });

  it("asks for the key with a line that installs for Antigravity again", async () => {
    const s = forAntigravity({ env: { YOUGROW_WORK_KEY: "" } });
    expect(await install({ url: COPY, yes: true, keyStore: null }, s.d)).toBe(2);
    expect(s.out).toContain(`  npx -y @yougrowai/node@0.8.0 work-hook install ${COPY} --for antigravity`);
  });

  it("keeps an Antigravity key under its own keychain service, so the Claude Code key for the same copy stays", async () => {
    const stored = new Map<string, string>();
    const runner = fakeRunner((c: RunCall) => {
      if (c.file === "/usr/bin/security" && c.args[0] === "-i") {
        const m = /-s (\S+) -a (\S+) -w (\S+)/.exec(c.input ?? "");
        if (m) stored.set(`${m[1]} ${m[2]}`, m[3]!);
        return { code: 0, stdout: "" };
      }
      if (c.file === "/usr/bin/security" && c.args[0] === "find-generic-password") {
        const k = `${c.args[2]} ${c.args[4]}`;
        return { code: stored.has(k) ? 0 : 44, stdout: `${stored.get(k) ?? ""}\n` };
      }
      if (c.file === "/usr/bin/security" && c.args[0] === "delete-generic-password") {
        stored.delete(`${c.args[2]} ${c.args[4]}`);
        return { code: 0, stdout: "" };
      }
      return { code: 1, stdout: "" };
    });
    const claude = setup({ platform: "darwin", runner });
    expect(await install({ url: COPY, yes: true, keyStore: null }, claude.d)).toBe(0);
    const agKey = madeUpWorkKey();
    const ag = { ...claude.d, app: "antigravity" as const, paths: pathsFor(claude.h.home, "antigravity"), env: { YOUGROW_WORK_KEY: agKey }, request: fakeWork(() => AG_ME).request };
    expect(await install({ url: COPY, yes: true, keyStore: null }, ag)).toBe(0);
    expect(stored.get("yougrow-work app.hearth.example")).toBe(claude.key);
    expect(stored.get("yougrow-work-antigravity app.hearth.example")).toBe(agKey);
    expect(claude.out.some((l) => l.startsWith("Done. The key is in ") && l.endsWith(", under yougrow-work-antigravity."))).toBe(true);
    expect(claude.out.some((l) => l.startsWith("Done. The key is in ") && l.endsWith(", under yougrow-work."))).toBe(true);
    expect(await uninstall({ yes: true }, ag)).toBe(0);
    expect(stored.get("yougrow-work app.hearth.example")).toBe(claude.key);
    expect(stored.has("yougrow-work-antigravity app.hearth.example")).toBe(false);
  });

  it("each uninstall keeps the launcher while the other app's hook still uses it", async () => {
    const claude = setup();
    expect(await install({ url: COPY, yes: true, keyStore: null }, claude.d)).toBe(0);
    const ag = { ...claude.d, app: "antigravity" as const, paths: pathsFor(claude.h.home, "antigravity"), request: fakeWork(() => AG_ME).request };
    expect(await install({ url: COPY, yes: true, keyStore: null }, ag)).toBe(0);
    expect(readConfig(claude.h.paths)).toMatchObject({ account: "app.hearth.example" });

    expect(await uninstall({ yes: true }, ag)).toBe(0);
    for (const p of [ag.paths.keyFile, ag.paths.config]) expect(existsSync(p)).toBe(false);
    for (const p of [claude.h.paths.hookFile, claude.h.paths.hookRoot, claude.h.paths.keyFile, claude.h.paths.config]) expect(existsSync(p)).toBe(true);
    expect(JSON.parse(readFileSync(claude.settings, "utf8")).hooks).toBeTruthy();

    expect(await install({ url: COPY, yes: true, keyStore: null }, ag)).toBe(0);
    expect(await uninstall({ yes: true }, claude.d)).toBe(0);
    expect(claude.out.at(-1)).toBe("The Work hook no longer records Claude Code on this computer; it still records Antigravity. Sessions already in Work stay there.");
    for (const p of [ag.paths.hookFile, ag.paths.hookRoot, ag.paths.keyFile, ag.paths.config]) expect(existsSync(p)).toBe(true);

    expect(await uninstall({ yes: true }, ag)).toBe(0);
    for (const p of [ag.paths.hookFile, ag.paths.hookRoot, ag.paths.keyFile, ag.paths.config]) expect(existsSync(p)).toBe(false);
    // The servers and their key are Antigravity's, added by agy mcp add: the last lines say how to take them off.
    expect(claude.out.at(-2)).toBe("The Work hook no longer records Antigravity on this computer. Sessions already in Work stay there.");
    expect(claude.out.at(-1)).toBe("Antigravity still has YouGrow's tools and their key. To take those off too: agy mcp remove yougrow-sites, agy mcp remove yougrow-work, then agy plugin uninstall yougrow.");
  });
});

describe("the key on this computer", () => {
  it("knows a whole Work key by its checksum, as the app makes one", () => {
    const made = newWorkKey();
    expect(isWorkKey(made.token)).toBe(true);
    expect(isWorkKey(made.token.slice(0, -1) + (made.token.endsWith("A") ? "B" : "A"))).toBe(false);
    expect(isWorkKey(madeUpWorkKey())).toBe(true);
    expect(isWorkKey("ygw_short")).toBe(false);
    expect(crc32("Hearth Bakery")).toBe(zlibCrc32("Hearth Bakery"));
  });

  it("saves the key on the keychain's own input, never on a command line, and reads it back", async () => {
    const s = setup();
    const stored = new Map<string, string>();
    const runner = fakeRunner((c: RunCall) => {
      if (c.file === "/usr/bin/security" && c.args[0] === "-i") {
        const m = /-a (\S+) -w (\S+)/.exec(c.input ?? "");
        if (m) stored.set(m[1]!, m[2]!);
        return { code: 0, stdout: "" };
      }
      if (c.file === "/usr/bin/security" && c.args[0] === "find-generic-password") return { code: stored.has(c.args[4]!) ? 0 : 44, stdout: `${stored.get(c.args[4]!) ?? ""}\n` };
      return { code: 1, stdout: "" };
    });
    const deps = { paths: s.h.paths, run: runner.run };
    expect(await saveKey({ account: "app.hearth.example", key: s.key, platform: "darwin" }, deps)).toBe("keychain");
    for (const c of runner.calls) expect(c.args.join(" ")).not.toContain(s.key);
    expect(runner.calls[0]!.input).toContain(s.key);
    expect(existsSync(s.h.paths.keyFile)).toBe(false);
    expect(await readKey({ store: "keychain", account: "app.hearth.example", env: {} }, deps)).toBe(s.key);
  });

  it("keeps the new key when a reinstall moves to another copy, or from the keychain to the private file", async () => {
    // File to file, for another copy: the one private file now holds the new key.
    const s = setup();
    expect(await install({ url: COPY, yes: true, keyStore: "file" }, s.d)).toBe(0);
    const next = madeUpWorkKey();
    s.d.env = { YOUGROW_WORK_KEY: next };
    expect(await install({ url: "https://app.lumen.example", yes: true, keyStore: "file" }, s.d)).toBe(0);
    expect(readConfig(s.h.paths)).toMatchObject({ store: "file", account: "app.lumen.example" });
    expect(readFileSync(s.h.paths.keyFile, "utf8").trim()).toBe(next);

    // Keychain to file: the keychain's entry goes, the file stays.
    const k = setup({ platform: "darwin" });
    writeConfigFor(k.h, { store: "keychain", account: "app.hearth.example" });
    expect(await install({ url: COPY, yes: true, keyStore: "file" }, k.d)).toBe(0);
    expect(k.calls.some((c) => c.args[0] === "delete-generic-password")).toBe(true);
    expect(readFileSync(k.h.paths.keyFile, "utf8").trim()).toBe(k.key);
  });

  it("falls back to the private file when the keyring doesn't keep the key, and uses Secret Service on its standard input", async () => {
    const s = setup();
    const broken = fakeRunner(() => ({ code: 1, stdout: "" }));
    expect(await saveKey({ account: "app.hearth.example", key: s.key, platform: "linux" }, { paths: s.h.paths, run: broken.run })).toBe("file");
    expect(broken.calls[0]).toMatchObject({ file: "secret-tool", input: s.key });
    expect(broken.calls[0]!.args.join(" ")).not.toContain(s.key);
    expect(readFileSync(s.h.paths.keyFile, "utf8").trim()).toBe(s.key);
    expect(await saveKey({ account: "app.hearth.example", key: "not a key", platform: "linux", only: "file" }, { paths: s.h.paths, run: broken.run })).toBeNull();
  });
});
