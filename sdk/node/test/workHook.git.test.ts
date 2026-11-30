import { describe, it, expect } from "vitest";
import { commitsBetween, folderOf, gitFacts, repoOf, subjectOf } from "../src/workHook/git.js";
import { parseHookInput, startEvent } from "../src/workHook/events.js";
import { SESSION_ID } from "./scan-vectors";
import { fakeRunner } from "./workHook.helpers";

/** What the hook reads with git and from Claude Code's input: the repo as owner and name, never an address, a user or a path. */

describe("the repo and the folder", () => {
  it.each([
    ["https://tom:hunter22@github.com/hearth-example/orders-site.git", { provider: "github", name: "hearth-example/orders-site" }],
    ["git@github.com:hearth-example/orders-site.git", { provider: "github", name: "hearth-example/orders-site" }],
    ["ssh://git@gitlab.com/hearth/shop/site.git", { provider: "gitlab", name: "hearth/shop/site" }],
    ["https://git.hearth.example/team/orders", { provider: "other", name: "team/orders" }],
    ["/home/tom/repos/orders-site", null],
    ["file:///home/tom/repos/orders-site", null],
    ["C:/repos/orders-site", null],
    ["", null],
  ] as const)("%s", (remote, repo) => {
    expect(repoOf(remote)).toEqual(repo);
  });

  it("keeps the folder's own name only", () => {
    expect(folderOf("/home/tom/repos/orders-site")).toBe("orders-site");
    expect(folderOf("/")).toBeUndefined();
  });

  it("scans the folder's name and the branch, so neither sends an email address", async () => {
    // A synced drive's folder holds its account's address; example addresses stay.
    expect(folderOf("/Users/tom/Library/CloudStorage/GoogleDrive-tom@hearth.local")).toBe("[removed: email address]");
    expect(folderOf("/Users/tom/repos/priya@example.com")).toBe("priya@example.com");
    const branch = (name: string) =>
      fakeRunner((c) => {
        const a = c.args.slice(2).join(" ");
        if (a === "rev-parse --abbrev-ref HEAD") return { code: 0, stdout: `${name}\n` };
        return { code: 2, stdout: "" };
      }).run;
    // A branch the scan changed no longer fits a branch's shape, so the hook sends none.
    expect(await gitFacts("/home/tom/repos/orders-site", branch("tom@hearth.local/work-42-cutoff"))).toEqual({});
    expect(await gitFacts("/home/tom/repos/orders-site", branch("feat/work-42-order-cutoff"))).toEqual({ branch: "feat/work-42-order-cutoff" });
  });

  it("reads git with no prompt, and leaves out a detached head's name", async () => {
    const r = fakeRunner((c) => {
      const a = c.args.slice(2).join(" ");
      if (a === "rev-parse --abbrev-ref HEAD") return { code: 0, stdout: "HEAD\n" };
      if (a === "rev-parse HEAD") return { code: 0, stdout: "0123456789abcdef0123456789abcdef01234567\n" };
      return { code: 2, stdout: "" };
    });
    expect(await gitFacts("/home/tom/repos/orders-site", r.run)).toEqual({ head: "0123456789abcdef0123456789abcdef01234567" });
    for (const c of r.calls) {
      expect(c.file).toBe("git");
      expect(c.args.slice(0, 2)).toEqual(["-c", "core.fsmonitor=false"]);
      expect(c.env).toMatchObject({ GIT_TERMINAL_PROMPT: "0" });
    }
  });

  it("gives the commits since the start, each its id and a scanned first line of at most 120 characters", async () => {
    const sha = (n: number) => n.toString(16).padStart(40, "0");
    const r = fakeRunner(() => ({ code: 0, stdout: `${sha(3)}\x1fFix checkout for jo@hearth.local\n${sha(2)}\x1f${"Long ".repeat(40)}\nnot a commit\n` }));
    const commits = await commitsBetween("/x", sha(1), sha(3), r.run);
    // git prints newest first; the hook sends them oldest first, so Work's newest is the last.
    expect(commits).toEqual([
      { sha: sha(2), subject: `${"Long ".repeat(24).trim().slice(0, 119)}…` },
      { sha: sha(3), subject: "Fix checkout for [removed: email address]" },
    ]);
    expect(r.calls[0]!.args).toContain(`${sha(1)}..${sha(3)}`);
    expect(await commitsBetween("/x", sha(3), sha(3), r.run)).toEqual([]);
    expect(await commitsBetween("/x", "HEAD~3", sha(3), r.run)).toBeNull();
    expect(subjectOf("a\nb")).toBe("a b");
  });
});

describe("Claude Code's input", () => {
  it("takes only what the hook uses, and leaves out a path it won't read", () => {
    const input = parseHookInput(
      JSON.stringify({ session_id: SESSION_ID, transcript_path: "/home/tom/.claude/projects/x/s.jsonl", cwd: "/home/tom/orders-site", source: "resume", model: { id: "claude-opus-5-5" }, session_title: "Order\ncut-off", permission_mode: "default", reason: "something new" }),
    )!;
    expect(input).toMatchObject({ sessionId: SESSION_ID, transcriptPath: "/home/tom/.claude/projects/x/s.jsonl", source: "resume", model: "claude-opus-5-5", reason: "other" });
    expect(parseHookInput(JSON.stringify({ session_id: SESSION_ID, transcript_path: "relative/s.jsonl" }))!.transcriptPath).toBeNull();
    expect(parseHookInput(JSON.stringify({ session_id: SESSION_ID, transcript_path: "/etc/passwd" }))!.transcriptPath).toBeNull();
    const start = startEvent(input, {}, {});
    expect(start).toEqual({ v: 1, event: "start", agentSessionId: SESSION_ID, source: "resume", model: "claude-opus-5-5", title: "Order cut-off", where: "local", folder: "orders-site" });
    expect(JSON.stringify(start)).not.toContain("/home/tom");
  });
});
