import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { branchName, buildValues, formatBuildCommit, githubRepoOfRemote, isSelfhostBuildCommit, parseBuildCommit, SELFHOST_BUILD_COMMIT_MARK } from "./build-values.mjs";

const BASE = readFileSync(join(process.cwd(), "apphosting.yaml"), "utf8");
const A = "a".repeat(40);
const B = "b".repeat(40);

/** A folder with these files, and git answering from `answers` (null: git fails). */
function folder(files: Record<string, string>, answers: Record<string, string> | null = null, dotGit = false) {
  const gitCalls: string[][] = [];
  return {
    gitCalls,
    opts: {
      root: "/nowhere",
      readFile: (p: string) => {
        if (p in files) return files[p]!;
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      },
      exists: (p: string) => p === ".git" && dotGit,
      git: (args: string[]) => {
        gitCalls.push(args);
        if (!answers) return null;
        return answers[args.join(" ")] ?? null;
      },
    },
  };
}

const GIT = {
  "rev-parse HEAD": `${B}\n`,
  "rev-parse --abbrev-ref HEAD": "dev\n",
  "remote get-url origin": "https://github.com/Acme/YouGrow.git\n",
};

describe("this build's commit", () => {
  it("comes from .build-commit first, without asking git", () => {
    const f = folder({ "apphosting.yaml": BASE, ".build-commit": `repo acme/yougrow\ncommit ${A}\nbranch main\n` }, GIT, true);
    expect(buildValues(f.opts)).toMatchObject({ commit: A, repo: "acme/yougrow", branch: "main", from: "file", gitPresent: true });
    expect(f.gitCalls).toEqual([]);
  });

  it("never lets a file npm run selfhost left behind win over git, and reads it where there is no git", () => {
    const left = `${SELFHOST_BUILD_COMMIT_MARK}\nrepo acme/yougrow\ncommit ${A}\nbranch old\n`;
    expect(isSelfhostBuildCommit(left)).toBe(true);
    expect(isSelfhostBuildCommit(`repo acme/yougrow\ncommit ${A}\n# written by the deployment's sync\n`)).toBe(false);
    expect(parseBuildCommit(left)).toEqual({ commit: A, repo: "acme/yougrow", branch: "old" });
    // A local build or npm run local, with .git: git's commit.
    expect(buildValues(folder({ "apphosting.yaml": BASE, ".build-commit": left }, GIT, true).opts)).toMatchObject({ commit: B, branch: "dev", from: "git" });
    // The upload's own build, without .git: the file's.
    expect(buildValues(folder({ "apphosting.yaml": BASE, ".build-commit": left }, null, false).opts)).toMatchObject({ commit: A, from: "file", gitPresent: false });
  });

  it("then from git, with the repo from a GitHub origin", () => {
    const f = folder({ "apphosting.yaml": BASE }, GIT, true);
    expect(buildValues(f.opts)).toMatchObject({ commit: B, repo: "acme/yougrow", branch: "dev", from: "git", gitPresent: true });
  });

  it("then none, and never throws when git or the files are broken", () => {
    expect(buildValues(folder({}, null).opts)).toEqual({ commit: null, repo: null, branch: null, from: "none", switches: [], gitPresent: false });
    const broken = folder({ "apphosting.yaml": BASE }, GIT).opts;
    expect(
      buildValues({
        ...broken,
        git: () => {
          throw new Error("git exploded");
        },
        exists: () => {
          throw new Error("no fs");
        },
      }),
    ).toMatchObject({ commit: null, from: "none", gitPresent: false });
    expect(buildValues(folder({ "apphosting.yaml": BASE }, { "rev-parse HEAD": "not a commit" }).opts)).toMatchObject({ from: "none" });
  });

  it("drops a commit that isn't 40 hex characters, and then reads git", () => {
    expect(parseBuildCommit(`repo acme/yougrow\ncommit ${A.slice(0, 39)}\n`)).toBeNull();
    expect(parseBuildCommit(`repo acme/yougrow\ncommit ${"g".repeat(40)}\n`)).toBeNull();
    expect(parseBuildCommit("repo acme/yougrow\n")).toBeNull();
    const f = folder({ "apphosting.yaml": BASE, ".build-commit": "commit abc123\n" }, GIT);
    expect(buildValues(f.opts)).toMatchObject({ commit: B, from: "git" });
  });

  it("keeps the file's commit when its repo or branch can't be read, and leaves those out", () => {
    expect(parseBuildCommit(`repo https://github.com/acme/yougrow\ncommit ${A.toUpperCase()}\nbranch ../x\n`)).toEqual({ commit: A, repo: null, branch: null });
  });

  it("writes the file it reads", () => {
    const text = formatBuildCommit({ repo: "acme/yougrow", commit: A, branch: "feat/work-delivery" });
    expect(text).toBe(`repo acme/yougrow\ncommit ${A}\nbranch feat/work-delivery\n`);
    expect(parseBuildCommit(text)).toEqual({ commit: A, repo: "acme/yougrow", branch: "feat/work-delivery" });
    expect(formatBuildCommit({ repo: null, commit: A, branch: null })).toBe(`commit ${A}\n`);
  });
});

describe("a remote's GitHub repo", () => {
  it("gives owner/name only, with any user and token dropped", () => {
    expect(githubRepoOfRemote("https://user:token@github.com/o/r.git")).toBe("o/r");
    expect(githubRepoOfRemote("git@github.com:acme/yougrow.git")).toBe("acme/yougrow");
    expect(githubRepoOfRemote("ssh://git@github.com/acme/yougrow")).toBe("acme/yougrow");
    expect(githubRepoOfRemote("https://www.github.com/Acme/YouGrow/")).toBe("acme/yougrow");
  });

  it("gives no repo for GitLab, another host, a folder or a deeper path", () => {
    expect(githubRepoOfRemote("https://gitlab.com/acme/yougrow.git")).toBeNull();
    expect(githubRepoOfRemote("git@gitlab.com:acme/yougrow.git")).toBeNull();
    expect(githubRepoOfRemote("https://github.example.com/acme/yougrow.git")).toBeNull();
    expect(githubRepoOfRemote("/home/sam/yougrow")).toBeNull();
    expect(githubRepoOfRemote("file:///home/sam/yougrow")).toBeNull();
    expect(githubRepoOfRemote("https://github.com/acme/team/yougrow")).toBeNull();
    expect(githubRepoOfRemote("https://github.com/acme/yougrow\nhttps://evil.example")).toBeNull();
  });
});

describe("a branch name", () => {
  it("follows git's rules", () => {
    expect(branchName("feat/work-delivery")).toBe("feat/work-delivery");
    for (const bad of ["HEAD", "a..b", "a b", "-x", "/x", "x/", "x.lock", "a@{1}", "x~1", "x\u0000", "a//b", ".x", "a/.b", "x".repeat(201)]) {
      expect(branchName(bad), bad).toBeNull();
    }
  });
});

describe("the switches a build names", () => {
  it("are every non-secret \"false\" entry in apphosting.yaml, with and without _ENABLED, and never a secret", () => {
    const { switches } = buildValues(folder({ "apphosting.yaml": BASE }, null).opts);
    expect(switches).toContain("WORK_DELIVERY_ENABLED");
    expect(switches).toContain("LIFECYCLE_PERSON_BRIEF");
    expect(switches).not.toContain("GEMINI_API_KEY");
    expect(switches.some((n) => !n.endsWith("_ENABLED"))).toBe(true);
    expect(new Set(switches).size).toBe(switches.length);
  });
});
