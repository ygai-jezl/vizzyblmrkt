import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { RETRO_SOURCES, type RetroRead } from "./types";
import {
  addWeeks,
  cardNotice,
  checkLineWords,
  checkWords,
  dayWords,
  declineShareWords,
  editedTitleWords,
  entryTitle,
  fitLine,
  FOLLOW_WORDS,
  followHead,
  isPlainCheckName,
  LINK_A_PULL_REQUEST,
  listWords,
  orgsCount,
  orgsWords,
  percentWords,
  readCaseWords,
  readLineWords,
  refsWords,
  regionMissingWords,
  regionWords,
  restWords,
  RETRO_COPY,
  RETRO_DESCRIPTIONS,
  RETRO_SECTIONS,
  RETRO_TITLES,
  retroFromWords,
  stillOpenWords,
  timesWords,
  tookWords,
  weekMonday,
  weekOf,
  weekOfWords,
  weeksBetween,
  failedDaysWords,
  failingWords,
  fromRetroWords,
  homeLostWords,
  lastRunWords,
  nextRunSoonWords,
  nextRunWords,
  pickHomeHint,
  pickHomeLabel,
  readyFromWords,
  writtenAlreadyWords,
  repoNotListedWords,
  repoReadWords,
  retroAddedLine,
  RETRO_CARD_COPY,
  RETRO_INTENT_LABEL,
  RETRO_PANEL_COPY,
  retroWroteLine,
  wholeWorkSeesLine,
  writesIntoWords,
} from "./words";

/** The weekly retro's word pieces (learning loops step 6): the floor of 10, lists, days and the line cap. */

describe("the retro's word pieces", () => {
  it("floors every count of organisations across brands under 10", () => {
    expect([orgsWords(0), orgsWords(1), orgsWords(9), orgsWords(10), orgsWords(14)]).toEqual([
      "fewer than 10 organisations",
      "fewer than 10 organisations",
      "fewer than 10 organisations",
      "10 organisations",
      "14 organisations",
    ]);
    expect([orgsCount(9), orgsCount(10)]).toEqual(["fewer than 10", "10"]);
  });

  it("lists, refs, days, regions and shares as people read them", () => {
    expect([listWords([]), listWords(["a"]), listWords(["a", "b"]), listWords(["a", "b", "c"])]).toEqual(["", "a", "a and b", "a, b and c"]);
    expect(refsWords([512, 517, 520])).toBe("#512, #517 and #520");
    expect([dayWords("2027-05-06"), dayWords("2027-05-06T23:00:00.000Z"), dayWords("not a day")]).toEqual(["6 May", "6 May", ""]);
    expect(regionWords("eu")).toBe("Europe");
    expect([percentWords(0.949), percentWords(0.97), percentWords(1)]).toEqual(["94%", "97%", "100%"]);
  });

  it("keeps a line to one line within its cap, never splitting a character", () => {
    expect(fitLine("two\nlines")).toBe("two lines");
    const long = `${"word ".repeat(80)}end`;
    const fit = fitLine(long);
    expect(fit.length).toBeLessThanOrEqual(280);
    expect(fit.endsWith("…")).toBe(true);
    const emoji = fitLine("😀".repeat(200), 11);
    expect(emoji).toBe(`${"😀".repeat(5)}…`);
  });
});

describe("weeks", () => {
  it("knows an ISO week's Monday, the week of a day, and weeks apart", () => {
    expect(weekMonday("2027-W18")).toBe("2027-05-03");
    expect(weekMonday("2026-W53")).toBe("2026-12-28");
    expect(weekMonday("not a week")).toBe("");
    expect([weekOf("2027-05-03"), weekOf("2027-05-09T23:59:59.000Z"), weekOf("2027-05-10"), weekOf("2027-01-01"), weekOf("2026-12-31")]).toEqual(["2027-W18", "2027-W18", "2027-W19", "2026-W53", "2026-W53"]);
    expect([addWeeks("2027-W18", 4), addWeeks("2027-W01", -1), addWeeks("2026-W53", 1)]).toEqual(["2027-W22", "2026-W53", "2027-W01"]);
    expect([weeksBetween("2027-W14", "2027-W18"), weeksBetween("2026-W52", "2027-W02")]).toEqual([4, 3]);
    expect([weekOfWords("2027-W18"), retroFromWords("2027-W18"), entryTitle("2027-W18")]).toEqual(["week of 3 May", "from the weekly retro of 3 May", "Weekly retro, week of 3 May"]);
  });
});

describe("check names in titles", () => {
  it("lets a plain name into a title and quotes any other", () => {
    for (const plain of ["unit tests", "typecheck", "build (node 24)", "lint/eslint", "e2e:smoke", "test-unit"]) expect(isPlainCheckName(plain), plain).toBe(true);
    for (const odd of ["build \u2014 x", "a - b", " leading", "two  spaces", "x".repeat(61), "emoji 😀", "line\nbreak", "-flag", "end-"]) expect(isPlainCheckName(odd), odd).toBe(false);
    expect(RETRO_TITLES.checks("unit tests", "main")).toBe("The unit tests check keeps failing after merges to main");
    expect(RETRO_TITLES.checks("build \u2014 x", "main")).toBe("A check keeps failing after merges to main");
    expect(checkWords("build \u2014 x")).toBe('the check "build \u2014 x"');
  });
});

/** Every template filled with made up words, so each fixed part is checked against the house style. */
function everyTemplate(): string[] {
  const read = (state: "read" | "partial" | "off" | "not_set_up" | "failed" | "not_yet", why?: string) => ({ state, ...(why ? { why } : {}) });
  const o = { repo: "acme/app", account: "acme", orgName: "Acme", counted: { merges: 18, of: 31 } };
  const fu = { taskId: "wt_aaaaaaaaaaaaaaaaaaab", ref: 97, key: "plan_stall:image_style:free:stamped", from: "2027-04-21" };
  return [
    ...Object.values(RETRO_COPY),
    ...Object.values(RETRO_SECTIONS),
    stillOpenWords(3, true),
    stillOpenWords(1, false),
    cardNotice("Acme"),
    ...(["delivery_off", "no_own_repo", "app_missing", "permission", "no_app", "slow_down", "deadline", "error"] as const).map((why) => readCaseWords("repo", read(why === "slow_down" || why === "deadline" ? "partial" : "off", why), o) ?? ""),
    readCaseWords("fleet", read("off"), o) ?? "",
    readCaseWords("work", { state: "partial", why: "tasks_cut" }, o) ?? "",
    readCaseWords("suggestions", { state: "partial", why: "suggestions_cut" }, o) ?? "",
    readCaseWords("vizzy_fleet", read("not_yet"), o) ?? "",
    regionMissingWords("asia"),
    readLineWords(
      {
        sources: { fleet: read("read"), work: read("read"), delivery: read("read"), suggestions: read("read"), registry: read("read"), repo: read("read"), vizzy_home: read("read"), vizzy_fleet: read("not_yet") },
        regionsMissing: [],
        repo: { path: "acme/app", branch: "main" },
        counted: null,
        coverage: { all: true, reported: 52, listed: 52 },
      },
      { orgName: "Acme", regions: 2, merged: 31 },
    ),
    RETRO_TITLES.readWorse(104, "Shorter first questions in onboarding", "2027-05-06"),
    RETRO_TITLES.heldOffSwitch(118, "Export orders as CSV"),
    RETRO_TITLES.heldOffNotHere(118, "Export orders as CSV"),
    RETRO_TITLES.stall("Edit mode", "Pro"),
    RETRO_TITLES.stallFew,
    RETRO_TITLES.failing("Image style"),
    RETRO_TITLES.failingFew,
    RETRO_TITLES.stamps("Post images"),
    RETRO_TITLES.lane,
    RETRO_DESCRIPTIONS.readWorse(104, "2027-05-06", "uses of Getting to know you"),
    RETRO_DESCRIPTIONS.readWorse(104, "2027-05-06", null),
    RETRO_DESCRIPTIONS.heldOffSwitch(118, "2027-04-19", ["EXPORT_CSV_ENABLED"]),
    RETRO_DESCRIPTIONS.heldOffSwitch(118, "2027-04-19", ["A_ENABLED", "B_ENABLED"]),
    RETRO_DESCRIPTIONS.heldOffNotHere(118, "2027-04-19"),
    RETRO_DESCRIPTIONS.stall("Edit mode", "Pro", "Signalled"),
    RETRO_DESCRIPTIONS.stallFew,
    RETRO_DESCRIPTIONS.failing("Image style"),
    RETRO_DESCRIPTIONS.failingFew,
    RETRO_DESCRIPTIONS.stamps("Post images"),
    RETRO_DESCRIPTIONS.lane,
    ...([1, 2, 3] as const).map((rung) => RETRO_DESCRIPTIONS.checks(rung, rung, "unit tests", [512, 517, 520], false, "main", "2027-05-09")),
    LINK_A_PULL_REQUEST,
    restWords("stamps_lost", "2027-W22", { decided: 3, dismissed: { not_for_us: 1 }, expired: 1 }),
    restWords("plan_stall", "2027-W22", null),
    tookWords([{ outcome: "added" }, { outcome: "edited" }, { outcome: "dismissed", why: "not_for_us" }, { outcome: "expired" }, { outcome: "open" }]) ?? "",
    declineShareWords({ declined: 3, of: 14 }),
    editedTitleWords("Learning runs are behind", "Spread Monday's runs"),
    checkLineWords({ ...fu, was: { n: 21 }, now: { n: 14 }, call: "better", words: "x" }, "organisations stuck at Stamped"),
    checkLineWords({ ...fu, was: "fewer_than_10", now: "fewer_than_10", call: "better", words: "x" }, "organisations stuck at Stamped"),
    checkLineWords({ ...fu, was: null, now: null, call: "not_on_yet", words: "x" }, "organisations stuck at Stamped"),
    checkLineWords({ ...fu, was: null, now: null, call: "too_few", words: "x", repo: { name: "typecheck", pr: 460, before: { hits: 4, n: 22 }, after: { hits: 0, n: 9 } } }, ""),
    followHead({ ref: 97, title: "Image style learning is stuck on Free", suggestedWeek: "2027-W14", done: "2027-04-19", onForUsers: "2027-04-21", merged: null }),
    FOLLOW_WORDS.notOnYet,
    FOLLOW_WORDS.doneWin,
    FOLLOW_WORDS.noWeekYet,
    FOLLOW_WORDS.counted("organisations stuck at Stamped", "21", "14"),
    FOLLOW_WORDS.floored("organisations stuck at Stamped", "same", true),
    FOLLOW_WORDS.process("typecheck", { hits: 4, n: 22 }, { hits: 0, n: 9 }, "too_few"),
    FOLLOW_WORDS.heldOff(118, "on"),
    FOLLOW_WORDS.workReads(null, "2027-06-02"),
    FOLLOW_WORDS.workReads("better", "2027-06-02"),
    // The screens' words (group 5): Review's cards, Edit then add, the task page and Settings › Loops.
    ...Object.values(RETRO_INTENT_LABEL),
    ...Object.values(RETRO_CARD_COPY),
    ...Object.values(RETRO_PANEL_COPY),
    fromRetroWords("2027-W18"),
    retroWroteLine("Check a learning stall in the Loops section"),
    wholeWorkSeesLine("Acme"),
    retroAddedLine(131),
    pickHomeLabel("Acme"),
    pickHomeHint("Acme"),
    writesIntoWords("Acme", "Nina", "1 Mar"),
    nextRunWords("Tuesday 18 May at 08:00", "Europe/London"),
    nextRunSoonWords("2027-W18"),
    lastRunWords("2027-W18", "Tuesday 11 May at 08:04", 16, 3),
    repoReadWords("acme/app", "main", "Acme"),
    repoReadWords("acme/app", null, "Acme"),
    repoNotListedWords("acme/app", "Acme"),
    readyFromWords("Tuesday 11 May at 08:00"),
    writtenAlreadyWords("2027-W18"),
    ...["error", "deadline_sources", "brands", "entry_invalid"].map((r) => failingWords(r, "at 14:10")),
    failedDaysWords(3),
    ...(["not_owner", "brand_moved", "not_operator", "brand_missing"] as const).flatMap((r) => [homeLostWords(r, { who: "Nina", orgName: "Acme" }), homeLostWords(r, { who: null, orgName: null })]),
  ];
}

describe("the retro's templates", () => {
  it("are in house style: no dashes as punctuation and none of the AI tells", () => {
    for (const words of everyTemplate()) {
      expect(words.length, words).toBeGreaterThan(0);
      expect([...dashesIn(words), ...aiTellsIn(words)], words).toEqual([]);
    }
  });

  it("say the mockup's words", () => {
    expect(RETRO_DESCRIPTIONS.checks(2, 2, "unit tests", [512, 517, 520], false, "main", "2027-05-09")).toBe(
      "Add a line to AGENTS.md or a step to a skill. The unit tests check failed on the merge commits of #512, #517 and #520, merged into main in the 2 weeks to 9 May. The second time in 8 weeks. To read the check: merges whose unit tests check failed, which the weekly retro counts.",
    );
    expect(restWords("stamps_lost", "2027-W22", { decided: 3, dismissed: { not_for_us: 1 }, expired: 1 })).toBe(
      "Suggestions about lost stamps rest until 1 Jun, or sooner if lost stamps double: of the last 3, 1 was dismissed (Not for us) and 1 expired.",
    );
    expect(tookWords([...Array(4).fill({ outcome: "added" }), ...Array(2).fill({ outcome: "edited" }), { outcome: "dismissed", why: "not_for_us" }, { outcome: "dismissed", why: "already_on_it" }, { outcome: "expired" }])).toBe(
      "Last 4 weeks: 9 suggested, 4 added as written, 2 edited then added, 2 dismissed (Not for us 1, Already on it 1), 1 expired.",
    );
    expect(stillOpenWords(3, true)).toBe("3 suggestions from last week still wait in Review, so the retro suggests nothing new this week.");
    expect(timesWords(1)).toBe("The first time in 8 weeks.");
    expect(timesWords(12)).toBe("The eighth time in 8 weeks.");
  });

  it("drop the brand count from the Read line on a copy under 10 organisations", () => {
    const sources = Object.fromEntries(RETRO_SOURCES.map((s) => [s, s === "vizzy_fleet" ? { state: "not_yet" } : { state: "read" }])) as RetroRead["sources"];
    const line = (coverage: RetroRead["coverage"]) => readLineWords({ sources, regionsMissing: [], repo: null, counted: null, coverage }, { orgName: "Hearth Bakery", regions: 1, merged: null });
    // As the mockup's Read line: a comma before the last of three or more.
    expect(line({ all: true })).toBe("Counts across brands (all brands reported), Hearth Bakery's Work, Work's delivery line, and the learning registry. Not read yet: Vizzy across brands.");
    expect(line({ all: false })).toMatch(/^Counts across brands \(some brands haven't reported yet\)/);
    expect(line({ all: true, reported: 52, listed: 52 })).toMatch(/^Counts across brands \(52 of 52 brands reported\)/);
  });

  it("spell an organisation's possessive one way, as the panel and cards do", () => {
    const sources = Object.fromEntries(RETRO_SOURCES.map((s) => [s, s === "vizzy_fleet" ? { state: "not_yet" } : { state: "read" }])) as RetroRead["sources"];
    const line = readLineWords({ sources, regionsMissing: [], repo: null, counted: null, coverage: null }, { orgName: "Lumens", regions: 2, merged: null });
    expect(line).toContain("Lumens' Work (2 regions)");
    expect(readCaseWords("repo", { state: "off", why: "no_app" }, { repo: "acme/app", account: "acme", orgName: "Lumens", counted: null })).toBe("acme/app isn't read: no GitHub connection of Lumens' lists it.");
    expect(pickHomeLabel("Lumens")).toBe("Write it into Lumens' Work");
  });
});

describe("the screens' words", () => {
  it("say the mockup's copy for the cards, Edit then add and Settings › Loops", () => {
    expect(fromRetroWords("2027-W18")).toBe("From the weekly retro of 3 May");
    expect(cardNotice("Acme")).toBe("Once added, everyone who sees Acme's whole Work sees the title and description. The evidence from counts across brands stays with you.");
    expect(retroWroteLine("Check a learning stall in the Loops section")).toBe("The retro wrote “Check a learning stall in the Loops section”. Both versions are kept.");
    expect(wholeWorkSeesLine("Acme")).toBe("Everyone who sees Acme's whole Work sees this task.");
    expect(retroAddedLine(131)).toBe("Added as #131.");
    expect(pickHomeLabel("Acme")).toBe("Write it into Acme's Work");
    expect(writesIntoWords("Acme", "Nina", "1 Mar")).toBe("Writes into Acme's Work, picked by Nina on 1 Mar.");
    expect(lastRunWords("2027-W18", "Tuesday 11 May at 08:04", 16, 3)).toBe("Week of 3 May, written Tuesday 11 May at 08:04, with 16 lines and 3 suggestions.");
    expect(repoReadWords("acme/app", "main", "Acme")).toBe("acme/app, pull requests into main, read through Acme's GitHub connection.");
    expect(repoNotListedWords("acme/app", "Acme")).toBe("This copy's source repo, acme/app, isn't on any of Acme's GitHub connections. Add it in Settings › Connections to read its pull requests.");
    expect(readyFromWords("Tuesday 11 May at 08:00")).toBe("Ready from Tuesday 11 May at 08:00. It runs then.");
    expect(writtenAlreadyWords("2027-W18")).toBe("The week of 3 May is written already.");
    expect(homeLostWords("not_owner", { who: "Nina", orgName: "Acme" })).toBe("Pick where the retro writes again: Nina is no longer an owner of Acme.");
    // A name ending in s takes the apostrophe alone.
    expect(pickHomeLabel("Hearth Bakeries")).toBe("Write it into Hearth Bakeries' Work");
  });
});
