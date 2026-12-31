import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { appendRetroRow, RETRO_LOG_TOOL, retroRowId } from "@/lib/tenant";
import { clearRetroHome, setRetroHome, updateRetroLane } from "@/lib/tenant/loopLane";
import { setStopped } from "@/lib/tenant/testing/brand";
import { LUMEN_US, NINA, ORG, SAM } from "@/lib/work/testing/fixtures";
import { makeWorld, PEOPLE, T0, type World } from "@/lib/work/testing/world";
import { mayPickRetroHome } from "./home";
import { retroPanel, type RetroPanelView } from "./panel";
import { retroEntry } from "./testing/entry";

/**
 * Settings › Loops' Weekly retro panel (learning loops step 6), as worked out on the server: hidden
 * with the switch off, one line with Work off, the pick while no home is set (and why one was
 * lost), and once set where it writes, when it runs, what it read, its repo and why one isn't read,
 * Run it now's wait and a run that didn't finish. Made up: Lumen, which Nina owns and whose copy she
 * runs; Sam is a member.
 */

let w: World;
const SET_AT = "2027-03-01T10:00:00.000Z";
// Tuesday 11 May 2027, 10:00 in New York: the week of 3 May is ready.
const NOW = new Date("2027-05-11T14:00:00.000Z");
const deps = () => ({ controlDb: w.control, regionDb: w.dbOf, lookup: w.deps.lookup });
const panel = (ctx = PEOPLE.nina, now = NOW) => retroPanel(ctx, now, deps());
const home = (over: Partial<{ organisationId: string; brandId: string; setBy: string; setAt: string }> = {}) => setRetroHome({ organisationId: ORG, brandId: LUMEN_US, setBy: NINA, setAt: SET_AT, ...over }, w.control);

beforeEach(() => {
  w = makeWorld(T0);
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("LOOPS_RETRO_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
  vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
  vi.stubEnv("PLANS_ENABLED", "true");
  vi.stubEnv("LOOPS_OPERATOR_EMAILS", "nina@lumen.example");
  vi.stubEnv("LOOPS_SOURCE_REPO", "Lumen-Example/notes-app");
});
afterEach(() => vi.unstubAllEnvs());

/** Lumen Notes' App connection lists the source repo. */
function listRepo(accepted?: boolean) {
  const t = w.control.raw("tenants", LUMEN_US) as Record<string, unknown>;
  w.control.seed("tenants", LUMEN_US, {
    ...t,
    gitConnections: {
      github: { provider: "github", kind: "app", installationId: 7, connectedAt: T0, seenRepos: { repos: [{ id: 101, fullPath: "Lumen-Example/notes-app" }], takenAt: T0 }, ...(accepted === undefined ? {} : { delivery: { accepted, at: T0 } }) },
    },
  });
}

/** Every string the panel holds. */
function wordsIn(v: RetroPanelView): string[] {
  const out: string[] = [];
  const walk = (x: unknown) => {
    if (typeof x === "string") out.push(x);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(v);
  return out;
}

describe("the weekly retro's panel", () => {
  it("is not there with the switch off, and says only to turn on Work with Work off", async () => {
    vi.stubEnv("LOOPS_RETRO_ENABLED", "false");
    expect(await panel()).toBeNull();
    vi.stubEnv("LOOPS_RETRO_ENABLED", "true");
    vi.stubEnv("WORK_ENABLED", "false");
    const v = (await panel())!;
    expect(v.workOff).toBe("Turn on Work to use the weekly retro.");
    expect([v.pick, v.home, v.fleetOff]).toEqual([null, null, null]);
  });

  it("not set: says what it does and offers this brand's organisation, which only its owner may pick", async () => {
    const v = (await panel())!;
    expect(v.pick).toEqual({
      intro: "Every Tuesday the weekly retro reads this copy's counts, your Work and your repo's pull requests, writes what it found in Work's Log, and suggests up to 3 tasks in Review.",
      label: "Write it into Lumen's Work",
      hint: "Only an owner of Lumen who runs this copy can pick it. Everyone who sees Lumen's whole Work will see the tasks you add from it.",
      can: true,
    });
    expect(v.helpHref).toBe("/help/weekly-retro");
    expect(v.home).toBeNull();
    // Sam doesn't own Lumen: the same words, and the button can't be pressed.
    expect((await panel(PEOPLE.sam))!.pick?.can).toBe(false);
  });

  it("a stopped brand can't be picked, whoever asks from it", async () => {
    const pick = () => mayPickRetroHome({ userId: NINA, tenantId: LUMEN_US, role: "admin" }, w.control);
    await expect(pick()).resolves.toMatchObject({ ok: true, organisationId: ORG });
    setStopped(w.control, LUMEN_US, true);
    await expect(pick()).resolves.toEqual({ ok: false, why: "no_brand" });
    expect((await panel())!.pick?.can).toBe(false);
  });

  it("with only the retro on, says counts across brands are off", async () => {
    vi.stubEnv("LOOPS_ENABLED", "false");
    expect((await panel())!.fleetOff).toBe("Counts across brands are off on this copy.");
    await home();
    expect((await panel())!.home!.reads.map((r) => r.label)).not.toContain("Counts across brands");
  });

  it("home lost: asks to pick again and says whose home it was", async () => {
    await home({ setBy: SAM });
    await clearRetroHome("not_owner", NOW.toISOString(), w.control);
    expect((await panel())!.lost).toBe("Pick where the retro writes again: sam is no longer an owner of Lumen.");
    await home();
    await clearRetroHome("not_owner", NOW.toISOString(), w.control);
    expect((await panel())!.lost).toBe("Pick where the retro writes again: you are no longer an owner of Lumen.");
    await home();
    await clearRetroHome("not_operator", NOW.toISOString(), w.control);
    expect((await panel())!.lost).toBe("Pick where the retro writes again: the person who picked it no longer runs this copy.");
    await home();
    await clearRetroHome("brand_moved", NOW.toISOString(), w.control);
    expect((await panel())!.lost).toBe("Pick where the retro writes again: the brand moved to another organisation.");
  });

  it("set: where it writes, when next, the last week with a link to the Log, the repo it reads and what it reads", async () => {
    listRepo(true);
    await home();
    const entry = retroEntry({ week: "2027-W18", weekEnds: "2027-05-09" });
    const at = "2027-05-11T12:04:00.000Z";
    await appendRetroRow(
      { id: retroRowId(ORG, "2027-W18"), organisationId: ORG, brandId: null, region: "us", day: "2027-05-11", at, source: { who: { kind: "system", id: null }, tool: RETRO_LOG_TOOL, session: null }, kind: "retro", retro: entry },
      { controlDb: w.control, regionDb: w.dbOf },
    );
    await updateRetroLane((d) => ({ ...d, lastWeek: "2027-W18", lastRunAt: at }), w.control);
    const v = (await panel())!;
    expect(v.home).toMatchObject({
      writes: "Writes into Lumen's Work, picked by you on 1 Mar.",
      next: "Tuesday 18 May at 08:00 (America/New_York).",
      last: { words: "Week of 3 May, written Tuesday 11 May at 08:04, with 1 line and 1 suggestion.", href: "/admin/work/log?day=2027-05-11" },
      repo: { words: "lumen-example/notes-app, pull requests into main, read through Lumen Notes' GitHub connection.", branch: null },
      notes: [],
      pending: null,
      failing: null,
      moveHere: null,
    });
    expect(v.home!.reads).toEqual([
      { label: "Counts across brands", later: false },
      { label: "Lumen's Work", later: false },
      { label: "Work's delivery line", later: false },
      { label: "The learning registry", later: false },
      { label: "lumen-example/notes-app's pull requests", later: false },
      { label: "Vizzy across brands: not read yet", later: true },
    ]);
    // Someone else reading it names who picked it, by their name now.
    expect((await panel(PEOPLE.sam))!.home?.writes).toBe("Writes into Lumen's Work, picked by nina on 1 Mar.");
  });

  it("says why the repo isn't read: the delivery line off, no source repo, not on a connection, or an owner yet to accept", async () => {
    await home();
    expect((await panel())!.home!.notes).toEqual(["This copy's source repo, lumen-example/notes-app, isn't on any of Lumen's GitHub connections. Add it in Settings › Connections to read its pull requests."]);
    listRepo(false);
    expect((await panel())!.home!.notes).toEqual(["Waiting for a GitHub owner of lumen-example to accept read access to pull requests, checks and commit statuses. Knowledge keeps working."]);
    vi.stubEnv("LOOPS_SOURCE_REPO", "");
    expect((await panel())!.home!.notes).toEqual(["No source repo is set for this copy, and its build names none, so the retro reads no repo. The self host guide says how to set one."]);
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    const off = (await panel())!.home!;
    expect(off.notes).toEqual(["Pull requests aren't read: Work's delivery line is off on this copy."]);
    expect(off.repo).toBeNull();
  });

  it("before the week is ready: Next is Tuesday at 08:00 its time, and Run it now waits for it", async () => {
    await home();
    // Monday 10 May: the week of 3 May isn't ready until Tuesday 08:00 in New York.
    const monday = new Date("2027-05-10T15:00:00.000Z");
    expect((await panel(PEOPLE.nina, monday))!.home!.next).toBe("Tuesday 11 May at 08:00 (America/New_York).");
    await updateRetroLane((d) => ({ ...d, due: { at: monday.toISOString() } }), w.control);
    expect((await panel(PEOPLE.nina, monday))!.home!.pending).toBe("Ready from Tuesday 11 May at 08:00. It runs then.");
    // Once ready, the next lane run writes it.
    const v = (await panel())!.home!;
    expect(v.pending).toBe("Runs within 10 minutes.");
    expect(v.next).toBe("The week of 3 May, within about 10 minutes.");
  });

  it("failing: says the last run didn't finish and when it tries again, and after 3 days in a row says so", async () => {
    await home();
    await updateRetroLane((d) => ({ ...d, tries: { day: "2027-05-11", count: 2, nextAt: "2027-05-11T18:10:00.000Z" }, failedDays: 1, lastFailure: { reason: "error", at: NOW.toISOString() } }), w.control);
    expect((await panel())!.home!.failing).toBe("The last run didn't finish: a database read or write failed. It tries again at 14:10, at most 6 times a day.");
    await updateRetroLane((d) => ({ ...d, tries: { day: "2027-05-11", count: 6, nextAt: "2027-05-12T00:00:00.000Z" }, failedDays: 3, lastFailure: { reason: "deadline_sources", at: NOW.toISOString() } }), w.control);
    expect((await panel())!.home!.failing).toBe("The last run didn't finish: it ran out of time. It tries again at 20:00, at most 6 times a day. No run has finished for 3 days in a row.");
  });

  it("offers an owner in another organisation to move it there", async () => {
    await home({ organisationId: "org_ten_fernhill", brandId: "ten_fernhill", setBy: "uid_priya" });
    expect((await panel())!.home!.moveHere).toBe("Write it into Lumen's Work instead");
    expect((await panel(PEOPLE.sam))!.home!.moveHere).toBeNull();
  });

  it("writes every word in the house style", async () => {
    listRepo(false);
    await home();
    await updateRetroLane((d) => ({ ...d, due: { at: NOW.toISOString() }, failedDays: 4, lastFailure: { reason: "entry_invalid", at: NOW.toISOString() } }), w.control);
    for (const words of wordsIn((await panel())!)) expect([...dashesIn(words), ...aiTellsIn(words)], words).toEqual([]);
    await clearRetroHome("brand_missing", NOW.toISOString(), w.control);
    for (const words of wordsIn((await panel())!)) expect([...dashesIn(words), ...aiTellsIn(words)], words).toEqual([]);
  });
});
