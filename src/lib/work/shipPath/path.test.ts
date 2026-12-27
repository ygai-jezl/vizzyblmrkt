import { describe, expect, it } from "vitest";
import { typedLinkKey, type DeliveryPr, type TypedLink, type WorkDelivery, type WorkLogRow, type WorkTask } from "../types";
import { at, here, id, logged, notesApp, on, pr, row, say, SHIP_REPO as REPO, task } from "../testing/shipPath";
import { deliveryFacts, foldTask, isDelivered, keepTasks, loggedOnly, nextShipStep, rowFact, shipPath } from "./path";
import { SHIP_LIMITS, ShipPathSchema, ShipTaskSchema, type ShipFact } from "./types";

// Made-up work: a notes app with a dev branch carried on to main, a shop with a preview and a
// production deploy, and a team whose copy doesn't follow pull requests.

describe("a repo whose dev branch is carried on to main, in this copy", () => {
  const { tasks } = notesApp();
  const path = shipPath(keepTasks(tasks))!;

  it("is every step in the order they came, who takes it, how many tasks took it and the wait before it", () => {
    expect(say(path)).toEqual([
      ["pull_request", "agent", "11/11", null],
      ["merged > dev", "person", "11/11", 0.7],
      ["promoted dev > main", "person", "10/10", 7],
      ["deployed*", null, "10/10", 0.3],
      ["deployed > vizzy", "agent", "3/8", 0.7],
      ["switched_on*", "person", "3/3", 23.7],
    ]);
    expect(path.tasks).toBe(11);
  });

  it("counts a task still on its way against no step it hasn't got to", () => {
    // Task 11 merged after the last promotion: 10 of the 10 that got that far were promoted, not 10 of 11.
    expect(path.steps.find((s) => s.kind === "promoted")).toMatchObject({ seen: 10, of: 10 });
    // Only tasks that name a switch wait for one, and task 7 merged after the last one that went on.
    expect(path.steps.find((s) => s.kind === "switched_on")).toMatchObject({ seen: 3, of: 3 });
  });

  it("times a merge to the people who use it: a switch on for a task that names one, its code here for the rest", () => {
    // Tasks 1, 3 and 5 at 36 hours; 2, 4, 6, 8 and 10 at 2.3; 9 at 12.3; 7 waits for its switch.
    expect(path.toEnd).toEqual({ hours: 2.3, tasks: 9, branch: null });
  });

  it("fits what is stored", () => {
    expect(ShipPathSchema.parse(path)).toEqual(path);
    for (const t of tasks) expect(ShipTaskSchema.parse(t)).toEqual(t);
  });

  it("shows a check seen on one branch's merges alone on the step into that branch", () => {
    const withChecks = shipPath(tasks, [
      { branch: "dev", names: [] },
      { branch: "main", names: ["Release build"] },
    ])!;
    expect(withChecks.steps.map((s) => s.checks)).toEqual([[], [], ["Release build"], [], [], []]);
  });

  it("ends at the last branch when that is all Work can see", () => {
    const seen = tasks.map((t) => ({ ...t, facts: t.facts.filter((f) => !f.here && f.from !== "log") }));
    const p = shipPath(seen)!;
    expect(p.steps.map((s) => s.kind)).toEqual(["pull_request", "merged", "promoted"]);
    expect(p.toEnd).toEqual({ hours: 7, tasks: 10, branch: "main" });
  });
});

describe("a team with a preview and a production deploy", () => {
  // Merges go straight into main; an agent deploys a preview first, a person deploys to production
  // and checks it. One task was merged with neither.
  const tasks = [1, 2, 3, 4].map((n) =>
    task(n, [
      ...pr(n, "main", at(n * 10), null),
      ...(n === 4
        ? []
        : [
            logged({ kind: "deployed", where: "preview", by: "agent", at: at(n * 10 - 1) }),
            logged({ kind: "deployed", where: n === 1 ? "prod" : "production", by: "person", at: at(n * 10 + 5) }),
            logged({ kind: "checked", where: "production", by: "person", at: at(n * 10 + 6) }),
          ]),
    ]),
  );
  const path = shipPath(tasks)!;

  it("reads each short name as the place it is short for", () => {
    for (const names of [["stg", "stage", "staging"], ["prd", "prod", "production"]]) {
      const one = shipPath(names.map((where, i) => task(i + 1, [...pr(i + 1, "main", at(i * 10)), logged({ kind: "deployed", where, at: at(i * 10 + 1) })])))!;
      expect(say(one).filter(([what]) => String(what).startsWith("deployed")).map(([what, , seen]) => [what, seen])).toEqual([[`deployed > ${names[0]}`, "3/3"]]);
    }
  });

  it("puts the preview before the merge, as most tasks took it, and reads prod and production as one place", () => {
    expect(say(path)).toEqual([
      ["pull_request", null, "4/4", null],
      ["deployed > preview", "agent", "3/3", null],
      ["merged > main", "person", "4/4", 1],
      ["deployed > production", "person", "3/3", 5],
      ["checked > production", "person", "3/3", 1],
    ]);
  });

  it("times a merge to production, never to the preview", () => {
    expect(path.toEnd).toEqual({ hours: 5, tasks: 3, branch: null });
    const previewOnly = shipPath(tasks.map((t) => ({ ...t, facts: t.facts.filter((f) => f.where !== "production" && f.where !== "prod") })))!;
    expect(previewOnly.toEnd).toBeNull();
  });
});

describe("a team with two ways into one branch", () => {
  const promo = (n: number, head: string, where: string, h: number): ShipFact => ({ kind: "promoted", where, head, at: at(h), by: null, from: "github", pr: 700 + n });
  /** Merged into dev: the first ones promoted straight to main, the rest through staging. */
  const team = (straight: number, through: number) =>
    Array.from({ length: straight + through }, (_, i) => {
      const [n, h] = [i + 1, (i + 1) * 10];
      return task(n, [...pr(n, "dev", at(h)), ...(i < straight ? [promo(n, "dev", "main", h + 2)] : [promo(n, "dev", "staging", h + 1), promo(40 + n, "staging", "main", h + 2)])]);
    });
  const into = (tasks: ReturnType<typeof team>, facts = pr(99, "dev", at(300))) => nextShipStep(shipPath(tasks)!, { switches: false, facts });

  it("names each branch at least 2 of its tasks came from, the most usual first", () => {
    expect(say(shipPath(team(3, 4))).map(([what, , seen]) => [what, seen])).toEqual([
      ["pull_request", "7/7"],
      ["merged > dev", "7/7"],
      ["promoted dev > staging", "4/7"],
      ["promoted staging/dev > main", "7/7"],
    ]);
    // One task's own way there, such as a fix merged into a release, isn't the team's, however often it took it.
    const [last, ...others] = team(3, 1).reverse();
    expect(shipPath([{ ...last!, facts: [...last!.facts, promo(90, "staging", "main", 45)] }, ...others])!.steps.at(-1)).toMatchObject({ where: "main", heads: ["dev"], seen: 4 });
    expect(shipPath(team(1, 1))!.steps.at(-1)).toMatchObject({ where: "main", heads: [], seen: 2 });
  });

  it("has the promotion from any of them next, for work that is on one", () => {
    expect(into(team(3, 4))).toMatchObject({ kind: "promoted", where: "staging" });
    // Staging is left out by most of them.
    expect(into(team(4, 3))).toMatchObject({ kind: "promoted", where: "main", heads: ["dev", "staging"] });
    expect(into(team(4, 3), [...pr(99, "dev", at(300)), promo(99, "dev", "staging", 301)])).toMatchObject({ where: "main" });
    // Dev goes into staging by hand here, so most of what gets to main comes from a branch no step names.
    const byHand = team(3, 4).map((t) => ({ ...t, facts: t.facts.filter((f) => f.where !== "staging") }));
    expect(shipPath(byHand)!.steps.at(-1)).toMatchObject({ where: "main", heads: ["staging", "dev"] });
    expect(into(byHand)).toMatchObject({ where: "main" });
    expect(into(team(1, 1))).toMatchObject({ where: "main", heads: [] });
    // Work merged into a branch none of them carries isn't on its way.
    const docs = [51, 52].map((n) => task(n, pr(n, "docs-site", at(n * 5))));
    expect(into([...team(3, 4), ...docs], pr(99, "docs-site", at(300)))).toBeNull();
  });
});

describe("who usually takes a step", () => {
  // Four merges into main, each deployed an hour later; `by` says who, for the tasks that say.
  const who = (kind: "merged" | "deployed" | "switched_on", by: Array<"agent" | "person" | undefined>) => {
    const tasks = by.map((b, i) => task(i + 1, [...pr(i + 1, "main", at((i + 1) * 10)), logged({ kind, where: kind === "merged" ? "main" : "production", by: b, at: at((i + 1) * 10 + 1) })], true));
    return shipPath(tasks)!.steps.find((s) => s.kind === kind)!.who;
  };

  it("is a person for a merge, a promotion or a switch, until most Log entries say an agent did", () => {
    expect(who("merged", [undefined, undefined, undefined, undefined])).toBe("person");
    expect(who("switched_on", [undefined, undefined, undefined, undefined])).toBe("person");
    // One entry that says an agent merged isn't how the team ships, and nor is a tie.
    expect(who("merged", [undefined, "agent", undefined, undefined])).toBe("person");
    expect(who("switched_on", ["agent", "agent", undefined, undefined])).toBe("person");
    expect(who("merged", ["agent", "agent", "agent", undefined])).toBe("agent");
  });

  it("is no one for the rest until half of the tasks that took it say who", () => {
    expect(who("deployed", ["agent", undefined, undefined, undefined])).toBeNull();
    expect(who("deployed", ["agent", "agent", undefined, undefined])).toBe("agent");
    expect(who("deployed", ["agent", "person", undefined, undefined])).toBe("person");
    expect(who("deployed", ["person", "person", "agent", undefined])).toBe("person");
  });
});

describe("a copy that doesn't follow pull requests", () => {
  it("learns from Log entries alone, and shows nothing it read before", () => {
    const facts = (n: number) => [
      logged({ kind: "merged", where: "main", by: "person", at: at(n * 10) }),
      logged({ kind: "published", where: "npm", by: n === 3 ? "person" : "agent", at: at(n * 10 + 3) }),
    ];
    const tasks = [1, 2, 3].map((n) => task(n, facts(n)));
    expect(say(shipPath(tasks))).toEqual([
      ["merged > main", "person", "3/3", null],
      ["published > npm", "agent", "3/3", 3],
    ]);
    const { tasks: read } = notesApp();
    expect(say(shipPath(read.map(loggedOnly)))).toEqual([["deployed > vizzy", "agent", "3/3", null]]);
  });
});

describe("the tasks a path is worked out from", () => {
  it("needs a step to be on 2 tasks, and 2 delivered tasks at all", () => {
    expect(shipPath([])).toBeNull();
    expect(shipPath([task(1, pr(1, "main", at(1)))])).toBeNull();
    const p = shipPath([task(1, [...pr(1, "main", at(1)), logged({ kind: "released", where: "app store", at: at(9) })]), task(2, pr(2, "main", at(2)))])!;
    expect(p.steps.map((s) => s.kind)).toEqual(["pull_request", "merged"]);
    expect(shipPath([task(1, pr(1, "main", at(1))), task(2, pr(2, "trunk", at(2)))])!.steps.map((s) => s.kind)).toEqual(["pull_request"]);
  });

  it("were promoted twice before a promotion is how the team ships: the first carries every task on the branch", () => {
    const promo = (n: number, by: number): ShipFact => ({ kind: "promoted", where: "demo", head: "main", at: at(60 + by), by: null, from: "github", pr: 200 + by });
    const carried = (by: (n: number) => number) => say(shipPath([1, 2, 3, 4, 5].map((n) => task(n, [...pr(n, "main", at(n * 10)), promo(n, by(n))])))).map(([what, , seen]) => `${what} ${seen}`);
    expect(carried(() => 1)).toEqual(["pull_request 5/5", "merged > main 5/5"]);
    expect(carried((n) => (n > 4 ? 2 : 1))).toEqual(["pull_request 5/5", "merged > main 5/5", "promoted main > demo 5/5"]);
    // Entries name no pull request: ones on two days are two, and each task's own on one day may be the same one.
    const said = (hours: (n: number) => number) => say(shipPath([1, 2].map((n) => task(n, [...pr(n, "main", at(n)), logged({ kind: "promoted", where: "production", by: "person", at: at(hours(n)) })])))).at(-1);
    expect(said((n) => n * 24 - 14)).toEqual(["promoted > production", "person", "2/2", 20.5]);
    expect(said((n) => 5 + n)).toEqual(["merged > main", "person", "2/2", null]);
  });

  it("are the 20 that moved last, so a step a team stops taking drops off", () => {
    const tasks = Array.from({ length: 25 }, (_, i) => i + 1).map((n) => task(n, [...pr(n, "main", at(n)), ...(n <= 6 ? [logged({ kind: "published", where: "npm", at: at(n + 0.5) })] : [])]));
    expect(shipPath(tasks.slice(0, 20))!.steps.at(-1)).toMatchObject({ kind: "published", seen: 6 });
    const kept = keepTasks(tasks);
    expect(kept).toHaveLength(SHIP_LIMITS.tasks);
    // Task 6 is the only one left that was published.
    expect(kept.at(-1)!.id).toBe(id(6));
    expect(shipPath(kept)!.steps.map((s) => s.kind)).toEqual(["pull_request", "merged"]);
  });

  it("hold no task still being built: a preview or a test deploy comes before the merge", () => {
    const open = (where: string) => task(9, [logged({ kind: "deployed", where, by: "agent", at: at(60) })]);
    for (const where of ["preview", "Staging", "eu staging", "dev", "env/dev", "dev.notes.example", "acme-dev.example.app", "staging.acme.dev", "stg", "stg-eu", "sit", "integration", "acceptance", "preprod", "pre-prod", "Pre production", "notes_pre_prod"]) expect(isDelivered(open(where)), where).toBe(false);
    // An address can end in .dev and be anyone's.
    for (const where of ["production", "prod-eu", "canary", "beta", "Vizzy", "pre-orders", "integrations page", "stagecoach.example", "notes.pages.dev", "acme.dev/app", "dev.to", "dev.to/acme"]) expect(isDelivered(open(where)), where).toBe(true);
    // A deploy that names no place may be the one that counts, on a team that never logs its merge.
    expect(isDelivered(task(9, [logged({ kind: "deployed", at: at(60) })]))).toBe(true);
    // Six open pull requests with a preview each would make production look rare, and Next would go quiet.
    const done = [1, 2, 3, 4, 5].map((n) => task(n, [logged({ kind: "deployed", where: "preview", by: "agent", at: at(n * 10 - 1) }), ...pr(n, "main", at(n * 10)), logged({ kind: "deployed", where: "production", by: "person", at: at(n * 10 + 5) })]));
    const building = [6, 7, 8, 9, 10, 11].map((n) => task(n, [logged({ kind: "deployed", where: "preview", by: "agent", at: at(40 + n) })]));
    expect(shipPath(keepTasks([...done, ...building]))).toEqual(shipPath(keepTasks(done)));
  });

  it("keep a few with no merge yet beside them, and count none of those", () => {
    const waiting = Array.from({ length: 15 }, (_, i) => task(40 + i, [logged({ kind: "pushed", by: "agent", at: at(100 + i) })]));
    const tasks = [...waiting, task(1, pr(1, "main", at(1))), task(2, pr(2, "main", at(2)))];
    const kept = keepTasks(tasks);
    expect(kept).toHaveLength(2 + SHIP_LIMITS.waiting);
    expect(kept.filter(isDelivered)).toHaveLength(2);
    expect(shipPath(kept)).toMatchObject({ tasks: 2, steps: [{ kind: "pull_request" }, { kind: "merged" }] });
  });
});

describe("what the path doesn't know", () => {
  it("isn't counted: a merge from before GitHub's listing starts may have been promoted by one it doesn't hold", () => {
    const promo = (n: number): ShipFact => ({ kind: "promoted", where: "main", head: "dev", at: at(n * 10 + 2), by: null, from: "github", pr: 200 + n });
    const tasks = [1, 2, 3, 4, 5, 6].map((n) => task(n, [...pr(n, "dev", at(n * 10)), ...(n > 4 ? [promo(n)] : [])]));
    const seen = (from: string | null) => shipPath(tasks, [], from)!.steps.map((s) => `${s.kind} ${s.seen}/${s.of}`);
    expect(seen(at(45))).toEqual(["pull_request 6/6", "merged 6/6", "promoted 2/2"]);
    // A whole listing holds every promotion there was: four tasks of six went without one.
    expect(seen(null)).toEqual(["pull_request 6/6", "merged 6/6", "promoted 2/6"]);
  });

  it("isn't said: a deploy or a switch that names no place may be anywhere, so it times nothing to the people who use it", () => {
    const end = (kind: "deployed" | "switched_on" | "released", where?: string) => shipPath([1, 2].map((n) => task(n, [...pr(n, "main", at(n * 10)), logged({ kind, where, at: at(n * 10 + 5) })])))!.toEnd;
    for (const kind of ["deployed", "switched_on"] as const) {
      expect(end(kind), kind).toBeNull();
      expect(end(kind, "staging"), kind).toBeNull();
      for (const where of ["production", "notes.pages.dev"]) expect(end(kind, where), `${kind} ${where}`).toEqual({ hours: 5, tasks: 2, branch: null });
    }
    // A release is for the people who use it wherever it goes.
    expect(end("released")).toEqual({ hours: 5, tasks: 2, branch: null });
  });
});

describe("a Log entry that says again what Work read", () => {
  it("only adds who took it: the same place, no place, or the closest within a day", () => {
    const promo = (n: number): ShipFact => ({ kind: "promoted", where: "main", head: "dev", at: at(n * 10 + 2), by: null, from: "github", pr: 200 + n });
    const tasks = [1, 2].map((n) =>
      task(
        n,
        [
          ...pr(n, "dev", at(n * 10)),
          promo(n),
          here(n, at(n * 10 + 3)),
          on(at(n * 10 + 5)),
          // The merge of the promotion, said as a merge into main.
          logged({ kind: "merged", where: "Main", by: "agent", at: at(n * 10 + 2.1) }),
          logged({ kind: "deployed", by: "agent", at: at(n * 10 + 3.1) }),
          // The dev switch went on the same morning: only the closer one is the switch here.
          logged({ kind: "switched_on", where: "dev", by: "agent", at: at(n * 10 + 1) }),
          logged({ kind: "switched_on", where: "production", by: "person", at: at(n * 10 + 5.2) }),
        ],
        true,
      ),
    );
    expect(say(shipPath(tasks)).map(([what, who]) => [what, who])).toEqual([
      ["pull_request", "agent"],
      ["merged > dev", "person"],
      ["switched_on > dev", "agent"],
      ["promoted dev > main", "agent"],
      ["deployed*", "agent"],
      ["switched_on*", "person"],
    ]);
  });

  it("is its own step when it names another place, and a deploy always is", () => {
    const tasks = [1, 2].map((n) => task(n, [...pr(n, "main", at(n * 10)), here(n, at(n * 10 + 1)), logged({ kind: "deployed", where: "production", by: "agent", at: at(n * 10 + 1.2) })]));
    expect(say(shipPath(tasks)).map(([what]) => what)).toEqual(["pull_request", "merged > main", "deployed*", "deployed > production"]);
  });

  it("with no place goes to the only place its kind goes to, and stays apart when there are two", () => {
    const one = [
      task(1, [...pr(1, "main", at(10)), logged({ kind: "deployed", where: "production", at: at(11) })]),
      task(2, [...pr(2, "main", at(20)), logged({ kind: "deployed", where: "production", at: at(21) })]),
      task(3, [...pr(3, "main", at(30)), logged({ kind: "deployed", at: at(31) })]),
    ];
    expect(say(shipPath(one)).at(-1)).toEqual(["deployed > production", null, "3/3", 1]);
    const two = [...one, ...[4, 5].map((n) => task(n, [...pr(n, "main", at(n * 10)), logged({ kind: "deployed", where: "staging", at: at(n * 10 + 1) }), logged({ kind: "deployed", at: at(n * 10 + 2) })]))];
    expect(say(shipPath(two)).map(([what, , seen]) => [what, seen])).toContainEqual(["deployed", "3/5"]);
  });
});

describe("what one run lays over a task", () => {
  const read = (over: Partial<Parameters<typeof foldTask>[1]>) => ({ id: id(1), switches: false, delivery: null, rows: [], at: at(1), ...over });

  it("is the same however often a day is read", () => {
    const day = read({ delivery: [...pr(7, "main", at(1)), here(7, null)], rows: [here(7, at(2)), { ...logged({ kind: "deployed", where: "vizzy", at: at(3) }), row: row(900) }], at: at(3) });
    const once = foldTask(undefined, day);
    expect(foldTask(once, day)).toEqual(once);
    expect(once.movedAt).toBe(at(3));
    expect(once.facts.map((f) => [f.kind, f.at])).toEqual([
      ["pull_request", null],
      ["merged", at(1)],
      ["deployed", at(2)],
      ["deployed", at(3)],
    ]);
  });

  it("keeps a time once known, and drops a pull request unlinked since", () => {
    const first = foldTask(undefined, read({ delivery: [...pr(7, "main", at(1)), here(7, null), ...pr(8, "main", at(1.5))], rows: [here(7, at(2))] }));
    const later = foldTask(first, read({ delivery: [...pr(7, "main", at(1)), here(7, null)], at: at(9) }));
    expect(later.facts.find((f) => f.here)).toMatchObject({ at: at(2) });
    expect(later.facts.some((f) => f.pr === 8)).toBe(false);
    expect(later.movedAt).toBe(at(9));
  });

  it("keeps what it read before while this copy doesn't follow pull requests", () => {
    const first = foldTask(undefined, read({ delivery: pr(7, "main", at(1)) }));
    const off = foldTask(first, read({ delivery: null, rows: [logged({ kind: "published", where: "npm", at: at(5) })], at: at(5) }));
    expect(off.facts.map((f) => f.kind)).toEqual(["pull_request", "merged", "published"]);
    expect(loggedOnly(off).facts.map((f) => f.kind)).toEqual(["published"]);
  });

  it("holds at most 60 steps, the newest", () => {
    const many = Array.from({ length: 70 }, (_, i) => logged({ kind: "deployed", where: "production", at: at(i) }));
    const t = foldTask(undefined, read({ rows: many, at: at(70) }));
    expect(t.facts).toHaveLength(SHIP_LIMITS.facts);
    expect(t.facts.some((f) => f.at === at(0))).toBe(false);
    expect(ShipTaskSchema.safeParse(t).success).toBe(true);
  });
});

describe("what a task's own line and Log rows say", () => {
  const SHA = "b".repeat(40);
  const link = (number: number, repo = REPO.repo): TypedLink & { kind: "pull_request" } => ({ kind: "pull_request", provider: "github", repo, number });
  const onLine = (l: TypedLink & { kind: "pull_request" }, over: Partial<DeliveryPr> = {}): DeliveryPr => ({
    key: typedLinkKey(l),
    read: { ok: true },
    title: "Shared notebooks",
    state: "merged",
    base: "dev",
    headSha: SHA,
    mergeCommit: SHA,
    mergedAt: at(1),
    checks: null,
    pushes: { checked: 0, failing: 0 },
    stamped: true,
    here: null,
    etag: {},
    readAt: at(2),
    ...over,
  });
  const lineOf = (prs: DeliveryPr[], over: Partial<WorkDelivery> = {}): WorkDelivery => ({ prs, switches: [], onForUsersAt: null, onForUsersObserved: false, offForUsersAt: null, forSomeBrands: false, step: "merged", ...over });
  const SWITCH: TypedLink = { kind: "switch", name: "SHARED_NOTEBOOKS_ENABLED" };
  const OK = { by: "uid_nina", at: at(0) };
  const facts = (typedLinks: TypedLink[], delivery: WorkDelivery | null, agentCanBuild: WorkTask["agentCanBuild"] = OK) => deliveryFacts({ typedLinks, delivery, agentCanBuild }, REPO).map((f) => [f.kind, f.pr ?? null, f.where, f.at, f.by, f.here ?? false]);
  const HERE = { state: "here" as const, since: at(3), comparedWith: SHA };

  it("reads merged pull requests of this repo alone, and never when their code first showed as here", () => {
    const [a, b, open, other] = [link(1), link(2), link(3), link(4, "lumen-example/site")];
    const d = lineOf([onLine(a, { here: HERE }), onLine(b, { stamped: false }), onLine(open, { state: "open", mergedAt: null, mergeCommit: null }), onLine(other, { base: "main" })]);
    expect(facts([a, b, open, other], d)).toEqual([
      ["pull_request", 1, null, null, "agent", false],
      ["merged", 1, "dev", at(1), null, false],
      ["deployed", 1, null, null, null, true],
      ["pull_request", 2, null, null, null, false],
      ["merged", 2, "dev", at(1), null, false],
    ]);
    expect(facts([a], null)).toEqual([]);
    // One taken off the task since the line was written.
    expect(facts([b], lineOf([onLine(a)]))).toEqual([]);
  });

  it("says an agent opened a pull request only where a person said one can build the task: people write its line too", () => {
    const a = link(1);
    const opened = (stamped: boolean, can: WorkTask["agentCanBuild"]) => facts([a], lineOf([onLine(a, { stamped })]), can)[0]![4];
    expect([opened(true, OK), opened(true, null), opened(false, OK)]).toEqual(["agent", null, null]);
  });

  it("reads a switch on for users only for a task that names one, with its time only when Work saw it go on", () => {
    const a = link(1);
    const d = (over: Partial<WorkDelivery>) => lineOf([onLine(a, { here: HERE })], { step: "on_for_users", onForUsersAt: at(5), ...over });
    expect(facts([a, SWITCH], d({ onForUsersObserved: true })).at(-1)).toEqual(["switched_on", null, null, at(5), null, true]);
    expect(facts([a, SWITCH], d({ onForUsersObserved: false })).at(-1)).toEqual(["switched_on", null, null, null, null, true]);
    expect(facts([a], d({ onForUsersObserved: true })).some(([kind]) => kind === "switched_on")).toBe(false);
    expect(facts([a, { kind: "switch", none: "a small fix" } as TypedLink], d({ onForUsersObserved: true })).some(([kind]) => kind === "switched_on")).toBe(false);
  });

  it("takes a step from an entry, and when code arrived from the delivery line's row", () => {
    const base = { id: row(1), organisationId: "org_ten_lumen", brandId: "ten_lumen", region: "us", day: "2026-11-02", at: at(4), taskId: id(1), source: { who: { kind: "system" }, tool: "delivery_lane", session: null } };
    const entry = { ...base, kind: "entry", workstream: "Notes", state: "done", note: "Out", links: [] };
    expect(rowFact({ ...entry, ship: { step: "deployed", where: "vizzy", by: "agent" } } as unknown as WorkLogRow)).toEqual({ kind: "deployed", where: "vizzy", head: null, at: at(4), by: "agent", from: "log", row: row(1) });
    expect(rowFact(entry as unknown as WorkLogRow)).toBeNull();
    const moved = (moment: string) => ({ ...base, kind: "delivery", moment, before: null, after: "abc1234", detail: { pr: link(7) } }) as unknown as WorkLogRow;
    expect(rowFact(moved("in_this_copy"))).toEqual({ kind: "deployed", where: null, head: null, at: at(4), by: null, from: "delivery", here: true, pr: 7 });
    expect(rowFact(moved("merged"))).toBeNull();
  });
});

describe("what comes next for one task", () => {
  const { tasks, pulls } = notesApp();
  const path = shipPath(keepTasks(tasks))!;
  const next = (facts: ShipFact[], switches = false) => {
    const s = nextShipStep(path, { facts, switches });
    return s && `${s.kind}${s.here ? "*" : ""}${s.where ? ` > ${s.where}` : ""}`;
  };
  const merged = pr(300, "dev", at(130));
  const promoted: ShipFact = { kind: "promoted", where: "main", head: "dev", at: at(131), by: null, from: "github", pr: 400 };

  it("is the promotion after a merge into dev, then its code here, then its switch when it names one", () => {
    expect(next(merged)).toBe("promoted > main");
    expect(next([...merged, promoted])).toBe("deployed*");
    expect(next([...merged, promoted, here(300, null)], true)).toBe("switched_on*");
    expect(next([...merged, promoted, here(300, null), on(null)], true)).toBeNull();
  });

  it("is nothing once a task with no switch is here: a step few tasks take isn't said", () => {
    expect(path.steps.some((s) => s.where === "vizzy")).toBe(true);
    expect(next([...merged, promoted, here(300, null)])).toBeNull();
  });

  it("is never a switch for a task that names none, however many others turned one on", () => {
    const flips = [1, 2, 3, 4].map((n) => task(n, [...pr(n, "main", at(n * 10)), logged({ kind: "switched_on", where: "production", by: "person", at: at(n * 10 + 5) })], n > 1));
    const p = shipPath(flips)!;
    // Task 1 names no switch and says it turned one on, so it counts with the three that name theirs.
    expect(p.steps.at(-1)).toMatchObject({ kind: "switched_on", where: "production", seen: 4, of: 4 });
    expect(nextShipStep(p, { switches: true, facts: pr(9, "main", at(90)) })).toMatchObject({ kind: "switched_on" });
    expect(nextShipStep(p, { switches: false, facts: pr(9, "main", at(90)) })).toBeNull();
  });

  it("starts again from the newest merge: an earlier pull request's steps were its own", () => {
    const earlier = [...pr(299, "dev", at(120)), { ...promoted, at: at(122), pr: 399 }, here(299, at(123))];
    expect(next(earlier)).toBeNull();
    expect(next([...earlier, ...merged])).toBe("promoted > main");
  });

  it("is never a promotion for work that is already on the branch, or isn't on the one it carries", () => {
    const direct = [1, 2].map((n) => task(30 + n, [...pr(500 + n, "main", at(60 + n)), here(500 + n, at(60.5 + n))]));
    const mixed = shipPath(keepTasks([...tasks, ...direct]))!;
    expect(mixed.steps.map((s) => `${s.kind}${s.where ? ` > ${s.where}` : ""}`)).toEqual(expect.arrayContaining(["merged > dev", "merged > main", "promoted > main"]));
    expect(nextShipStep(mixed, { switches: false, facts: pr(600, "main", at(130)) })).toMatchObject({ kind: "deployed", here: true });
    expect(nextShipStep(mixed, { switches: false, facts: pr(601, "dev", at(130)) })).toMatchObject({ kind: "promoted", where: "main" });
    // Merged into main twice, it is still only there.
    expect(nextShipStep(mixed, { switches: false, facts: [...pr(600, "main", at(120)), ...pr(602, "main", at(130))] })).toMatchObject({ kind: "deployed", here: true });
  });

  it("is nothing for a hotfix merged into main by itself and then into dev: it is on main already", () => {
    expect(next([...pr(299, "main", at(120)), ...merged])).toBeNull();
    // Into dev first, it still goes on with the rest: only its own merge into main ends that.
    expect(next([...pr(299, "dev", at(120)), ...merged])).toBe("promoted > main");
    // Once dev has gone on to main with it, what comes after main is next.
    expect(next([...pr(299, "main", at(120)), ...merged, promoted])).toBe("deployed*");
  });

  it("is nothing before a merge, or for one into a branch the path doesn't know", () => {
    expect(next([])).toBeNull();
    expect(next([logged({ kind: "pushed", at: at(130) })])).toBeNull();
    expect(next(pr(300, "experiment", at(130)))).toBeNull();
    expect(pulls.length).toBeGreaterThan(11);
  });
});
