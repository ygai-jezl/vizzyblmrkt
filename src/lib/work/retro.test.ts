import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendRetroRow, RETRO_LOG_TOOL, retroRowId, WORK_LOG } from "@/lib/tenant";
import { setRetroHome } from "@/lib/tenant/loopLane";
import { setStopped } from "@/lib/tenant/testing/brand";
import type { TenantContext } from "@/lib/tenant/types";
import type { Region } from "@/lib/types/tenant";
import { retroActionId } from "@/lib/loops/retro/pick";
import { retroScope } from "@/lib/loops/retro/scope";
import { retroEntry } from "@/lib/loops/retro/testing/entry";
import { RetroProposalSchema, RETRO_SUGGEST_ACTION, type RetroEntry } from "@/lib/loops/retro/types";
import { RETRO_COPY } from "@/lib/loops/retro/words";
import type { AgentActionId, SignalRef } from "@/lib/types/agentAction";
import { checkedEvidence } from "./agentApi";
import { quotedTaskWords, wordsWriter, writerOf } from "./agentView";
import { logDay, mineOf } from "./log";
import type { WorkResult } from "./result";
import { retroCheckLine, seesRetroRow } from "./retro";
import { workReviewItems } from "./review";
import { taskScreen } from "./screens";
import { originParts } from "./screenWords";
import type { WorkScope } from "./scope";
import { RETRO_ORIGIN_KINDS, type SuggestedTask } from "./suggestion";
import { addSuggestion, dismissSuggestion, proposeRetroSuggestion, suggestionForForm } from "./suggestions";
import { LUMEN_EU, LUMEN_US, NINA, ORG, OTHER_ORG, SAM } from "./testing/fixtures";
import { makeWorld, PEOPLE, type World } from "./testing/world";
import type { WorkLogRow, WorkTask } from "./types";

/**
 * The weekly retro in Work (learning loops step 6, LOOPS_RETRO_ENABLED): its cards made, opened,
 * added and dismissed for the people who run the copy only; its entry in the Log and its reading
 * on a task, theirs alone; and its words, quoted as the retro's. Made up: Lumen, where Nina owns
 * the organisation and runs the copy, and Sam is a member who doesn't.
 */

let w: World;
beforeEach(() => {
  w = makeWorld("2026-11-20T15:00:00.000Z");
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("LOOPS_RETRO_ENABLED", "true");
  vi.stubEnv("LOOPS_OPERATOR_EMAILS", "nina@lumen.example");
});
afterEach(() => vi.unstubAllEnvs());

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}

const ORIGINAL = "wt_aaaaaaaaaaaaaaaaaaab";
const KEY = `read_worse:${ORIGINAL}`;
const CARD = retroActionId(LUMEN_US, KEY, 0);
/** Nina in a chat with Vizzy: an agent's context carries no address, so it is never an operator's. */
const vizzyNina: TenantContext = { tenantId: LUMEN_US, region: "us", source: "idtoken", userId: NINA, role: "admin" };

const cardTask = (): SuggestedTask => ({
  title: "Follow up #104 Shorter first questions in onboarding: read Worse on 12 Nov",
  description: "#104 read Worse on 12 Nov, so this follows it up. To read the check: whether #104 works better once this is done, which the weekly retro follows.",
  stage: null,
  brandId: null,
  typedLinks: [],
  measure: { kind: "done" },
  proposed: { kind: "done", reason: "The original's measure can't be counted for this task, so Done is the win." },
  from: "from the weekly retro of 9 Nov",
  why: "",
});
const SIGNALS: SignalRef[] = [
  { kind: "work_task", ref: ORIGINAL },
  { kind: "fleet_cell", ref: "fh:edit_mode:2026-W46|stuck.signalled.p.pro" },
  { kind: "loop_line", ref: "edit_mode" },
  { kind: "repo_pull", ref: "github:512" },
];

/** The scope the retro checks its cards with: the home brand, the organisation view, an operator. */
function homeScope(euRegion: Region = "eu"): WorkScope {
  return retroScope({ organisationId: ORG, brandId: LUMEN_US }, { name: "Lumen", brandIds: [LUMEN_US, LUMEN_EU] }, [
    { id: LUMEN_US, name: "Lumen Notes", region: "us", timeZone: "America/New_York", suspended: false },
    { id: LUMEN_EU, name: "Lumen Europe", region: euRegion, timeZone: "Europe/Berlin", suspended: false },
  ])!;
}

async function makeCard(task = cardTask(), scope = homeScope()) {
  const retro = RetroProposalSchema.parse({ signal: "read_worse", key: KEY, family: "work", intent: "enhance", week: "2026-W46", was: { n: 1 }, why: "Follow up #104 Shorter first questions in onboarding: read Worse on 12 Nov.", who: [{ kind: "person", id: SAM }] });
  return proposeRetroSuggestion(scope, { key: KEY, actionId: CARD, round: 0, task, retro, measureWords: "Done is the win. The original's measure can't be counted for this task, so Done is the win.", signals: SIGNALS }, w.deps);
}

/** A card of another kind, in the home brand: a plan stall the retro counts itself, or a task held off, which Work reads. */
async function makeCardOf(kind: "plan_stall" | "held_off") {
  const key = kind === "plan_stall" ? "plan_stall:edit_mode:pro:signalled" : `held_off:${ORIGINAL}`;
  const retro = RetroProposalSchema.parse({ signal: kind, key, family: kind === "plan_stall" ? "learning" : "work", intent: kind === "plan_stall" ? "fix" : "enhance", week: "2026-W46", was: null, why: "", who: [] });
  const id = retroActionId(LUMEN_US, key, 0);
  const signals = kind === "plan_stall" ? [SIGNALS[1]!, SIGNALS[2]!] : [SIGNALS[0]!];
  value(await proposeRetroSuggestion(homeScope(), { key, actionId: id, round: 0, task: { ...cardTask(), title: kind === "plan_stall" ? "Find why organisations stall at Signalled" : "Turn on #104 for users" }, retro, measureWords: "", signals }, w.deps));
  return value(await addSuggestion(await w.scope(PEOPLE.nina), { actionId: id, rev: 1 }, w.deps)).task.task;
}

describe("a card", () => {
  it("is made once in the home brand, waiting in From the weekly retro for 14 days", async () => {
    expect(value(await makeCard())).toMatchObject({ outcome: "created", action: { id: CARD } });
    expect(w.us.raw("agent_actions", CARD)).toMatchObject({
      agent: "retro",
      action: RETRO_SUGGEST_ACTION,
      review: { kind: "work_retro", href: `/admin/work/new?suggestion=${CARD}` },
      requestedBy: { type: "agent", id: "retro" },
      expiresAt: "2026-12-04T15:00:00.000Z",
      clearDetailsOnClose: false,
    });
    expect(value(await makeCard())).toMatchObject({ outcome: "open" });
    // An id the pick didn't keep is refused, so a card is only ever the pick's.
    const other = await proposeRetroSuggestion(homeScope(), { key: KEY, actionId: retroActionId(LUMEN_US, KEY, 1), round: 0, task: cardTask(), retro: RetroProposalSchema.parse({ signal: "read_worse", key: KEY, family: "work", intent: "enhance", week: "2026-W46", was: null, why: "", who: [] }), measureWords: "", signals: [] }, w.deps);
    expect(other).toMatchObject({ ok: false, error: "suggestion_missing" });
  });

  it("opens for an operator only, and not at all with the switch off, since an action's id can be guessed", async () => {
    await makeCard();
    expect(await suggestionForForm(await w.scope(PEOPLE.sam), CARD, w.deps)).toMatchObject({ ok: false, error: "suggestion_missing" });
    expect(await suggestionForForm(await w.scope(vizzyNina), CARD, w.deps)).toMatchObject({ ok: false, error: "suggestion_missing" });
    expect(value(await suggestionForForm(await w.scope(PEOPLE.nina), CARD, w.deps))).toMatchObject({ actionId: CARD, agent: null, retro: { week: "2026-W46", intent: "enhance" } });
    vi.stubEnv("LOOPS_RETRO_ENABLED", "");
    expect(await suggestionForForm(await w.scope(PEOPLE.nina), CARD, w.deps)).toMatchObject({ ok: false, error: "suggestion_missing" });
    expect(await addSuggestion(await w.scope(PEOPLE.nina), { actionId: CARD, rev: 1 }, w.deps)).toMatchObject({ ok: false, error: "suggestion_missing" });
  });

  it("added, is an ordinary task whose origin is the retro's, keeping only task, log and pull request refs", async () => {
    await makeCard();
    expect(await addSuggestion(await w.scope(PEOPLE.sam), { actionId: CARD, rev: 1 }, w.deps)).toMatchObject({ ok: false, error: "suggestion_missing" });
    const added = value(await addSuggestion(await w.scope(PEOPLE.nina), { actionId: CARD, rev: 1 }, w.deps));
    const task = added.task.task;
    expect(task.origin).toEqual({ kind: "suggestion", agent: "retro", agentActionId: CARD, evidence: [SIGNALS[0], SIGNALS[3]], by: NINA });
    expect(task.measure).toMatchObject({ kind: "done", proposed: { kind: "done", by: "retro" } });
    expect(JSON.stringify(task)).not.toMatch(/fleet_cell|fh:|loop_line/);
    expect([...RETRO_ORIGIN_KINDS].sort()).toEqual(["repo_pull", "work_log", "work_task"]);
    expect(w.us.raw("agent_actions", CARD)).toMatchObject({ state: "acted" });
  });

  it("stays with the organisation it was made for: once its brand moves to another, Review there shows no card and Add finds none", async () => {
    await makeCard();
    // Lumen Notes moves to Fernhill's organisation, which Nina owns too, so she sees its whole Work there.
    w.control.seed("tenants", LUMEN_US, { ...(w.control.raw("tenants", LUMEN_US) as object), organisationId: OTHER_ORG });
    w.control.seed("organisations", ORG, { ...(w.control.raw("organisations", ORG) as object), brandIds: [LUMEN_EU] });
    w.control.seed("organisations", OTHER_ORG, { ...(w.control.raw("organisations", OTHER_ORG) as object), brandIds: ["ten_fernhill", LUMEN_US], ownerIds: [NINA] });
    const moved = await w.scope(PEOPLE.nina);
    expect(moved).toMatchObject({ organisationId: OTHER_ORG, view: "organisation", operator: true });
    expect((await workReviewItems(PEOPLE.nina, w.deps)).filter((i) => i.kind === "work_retro")).toEqual([]);
    expect(await suggestionForForm(moved, CARD, w.deps)).toMatchObject({ ok: false, error: "suggestion_missing" });
    expect(await addSuggestion(moved, { actionId: CARD, rev: 1 }, w.deps)).toMatchObject({ ok: false, error: "suggestion_missing" });
    expect(w.us.raw("agent_actions", CARD)).toMatchObject({ state: "proposed" });
  });

  it("for a brand somebody stopped since, leaves Review until the brand is started again", async () => {
    // A card's task is for its original's brand, kept in the home brand's region.
    w.control.seed("tenants", LUMEN_EU, { ...w.control.raw("tenants", LUMEN_EU)!, region: "us" });
    value(await makeCard({ ...cardTask(), brandId: LUMEN_EU }, homeScope("us")));
    const cards = async () => (await workReviewItems(PEOPLE.nina, w.deps)).filter((i) => i.kind === "work_retro").map((i) => i.work);
    expect(await cards()).toEqual([expect.objectContaining({ actionId: CARD, brand: "Lumen Europe" })]);
    setStopped(w.control, LUMEN_EU, true);
    expect(await cards()).toEqual([]);
    setStopped(w.control, LUMEN_EU, false);
    expect(await cards()).toHaveLength(1);
  });

  it("dismissed, says what the retro does next", async () => {
    await makeCard();
    expect(value(await dismissSuggestion(await w.scope(PEOPLE.nina), { actionId: CARD, rev: 1, why: "not_now" }, w.deps)).line).toBe(
      "Dismissed: Not now. The retro may suggest it again after 30 days if it still holds.",
    );
  });

  it("shows in Review to an operator only, with its evidence and the Loops section's link", async () => {
    await makeCard();
    const mine = (await workReviewItems(PEOPLE.nina, w.deps)).filter((i) => i.kind === "work_retro");
    expect(mine).toHaveLength(1);
    expect(mine[0]!.work).toMatchObject({
      kind: "retro",
      actionId: CARD,
      title: cardTask().title,
      intent: "enhance",
      brand: "Whole business",
      week: "2026-W46",
      evidence: { lines: ["Follow up #104 Shorter first questions in onboarding: read Worse on 12 Nov.", "sam read it Worse."], loopsHref: "/admin/account/loops" },
      // Who sees it once added names the organisation, whichever brand the operator is in.
      notice: "Once added, everyone who sees Lumen's whole Work sees the title and description. The evidence from counts across brands stays with you.",
    });
    expect((await workReviewItems(PEOPLE.sam, w.deps)).filter((i) => i.kind === "work_retro")).toEqual([]);
    expect((await workReviewItems(vizzyNina, w.deps)).filter((i) => i.kind === "work_retro")).toEqual([]);
    vi.stubEnv("LOOPS_RETRO_ENABLED", "");
    expect((await workReviewItems(PEOPLE.nina, w.deps)).filter((i) => i.kind === "work_retro")).toEqual([]);
  });
});

const TODAY_AT = "2026-11-20T14:00:00.000Z";
async function writeEntry(week: string, over: Partial<RetroEntry> = {}, at = TODAY_AT) {
  const row = {
    id: retroRowId(ORG, week),
    organisationId: ORG,
    brandId: null,
    region: "us" as const,
    day: at.slice(0, 10),
    at,
    source: { who: { kind: "system" as const, id: null }, tool: RETRO_LOG_TOOL, session: null },
    kind: "retro" as const,
    retro: retroEntry({ week, weekEnds: "2026-11-15", ...over }),
  };
  await appendRetroRow(row, w.deps);
  return row;
}

describe("the Log", () => {
  it("shows the day's entry, read by its id, to an operator only, with each card's state read live", async () => {
    await makeCard();
    await writeEntry("2026-W46", { suggested: [{ agentActionId: CARD, key: KEY, title: cardTask().title }] });
    const day = value(await logDay(await w.scope(PEOPLE.nina), null, w.deps));
    expect(day.retro?.entry.week).toBe("2026-W46");
    expect(day.retro?.cards).toEqual({ [CARD]: { outcome: "open" } });
    for (const who of [PEOPLE.sam, vizzyNina]) {
      const theirs = value(await logDay(await w.scope(who), null, w.deps));
      expect(theirs.retro ?? null).toBeNull();
    }
  });

  it("carries what the Log draws beside the entry: the organisation's regions, whether it is the first, and the task each card became", async () => {
    await makeCard();
    await writeEntry("2026-W46", { suggested: [{ agentActionId: CARD, key: KEY, title: cardTask().title }] });
    const first = value(await logDay(await w.scope(PEOPLE.nina), null, w.deps)).retro!;
    expect(first).toMatchObject({ regions: 2, first: true, edit: null });
    // A week before it was written: not the first. A card added: the task it became, by ref.
    await writeEntry("2026-W45", { weekEnds: "2026-11-08" }, "2026-11-10T14:00:00.000Z");
    const task = value(await addSuggestion(await w.scope(PEOPLE.nina), { actionId: CARD, rev: 1 }, w.deps)).task.task;
    const later = value(await logDay(await w.scope(PEOPLE.nina), null, w.deps)).retro!;
    expect(later.first).toBe(false);
    expect(later.cards).toEqual({ [CARD]: { outcome: "added", taskId: task.id, ref: task.ref } });
  });

  it("reads the newest title someone changed before adding a card, for How the team took them", async () => {
    await makeCard();
    const task = value(await addSuggestion(await w.scope(PEOPLE.nina), { actionId: CARD, rev: 1, task: { title: "Shorter first questions, take two" } as never }, w.deps)).task.task;
    await writeEntry("2026-W47", { weekEnds: "2026-11-22", outcomes: [{ agentActionId: CARD, week: "2026-W46", key: KEY, outcome: "edited", taskId: task.id, edited: ["title"] }] });
    const day = value(await logDay(await w.scope(PEOPLE.nina), null, w.deps)).retro!;
    expect(day.edit).toEqual({ before: cardTask().title, after: "Shorter first questions, take two" });
  });

  it("with the switch off, shows the entry to nobody, operators included, though it stays stored", async () => {
    await writeEntry("2026-W46");
    vi.stubEnv("LOOPS_RETRO_ENABLED", "");
    expect(value(await logDay(await w.scope(PEOPLE.nina), null, w.deps)).retro ?? null).toBeNull();
    expect(w.us.raw("work_log", retroRowId(ORG, "2026-W46"))).toBeDefined();
  });

  it("drops a retro row for anyone else, a coding agent's key included, in the Log's own filter", async () => {
    const row = { kind: "retro", brandId: null } as WorkLogRow;
    const nina = await w.scope(PEOPLE.nina);
    expect(mineOf(nina)(row)).toBe(true);
    expect(mineOf(await w.scope(PEOPLE.sam))(row)).toBe(false);
    expect(seesRetroRow({ operator: true, actor: { kind: "coding_agent", keyId: "wk_x", app: "claude_code", session: null } }, row)).toBe(false);
    vi.stubEnv("LOOPS_RETRO_ENABLED", "");
    expect(mineOf(nina)(row)).toBe(false);
    // Every other row is as it was.
    expect(seesRetroRow({ operator: false, actor: { kind: "person" } }, { kind: "entry" } as WorkLogRow)).toBe(true);
  });

  it("is no one's evidence but an operator's: Vizzy can't cite the entry, or learn it exists", async () => {
    const row = await writeEntry("2026-W46");
    const ref = [{ kind: "work_log", ref: row.id }];
    expect((await checkedEvidence(await w.scope(vizzyNina), ref, w.deps)).refs).toEqual([]);
    expect((await checkedEvidence(await w.scope(PEOPLE.sam), ref, w.deps)).refs).toEqual([]);
    expect((await checkedEvidence(await w.scope(PEOPLE.nina), ref, w.deps)).refs).toEqual(ref);
  });
});

describe("who wrote it", () => {
  const origin = { kind: "suggestion", agent: "retro", agentActionId: CARD as AgentActionId, evidence: [], by: NINA } as WorkTask["origin"];

  it("is the weekly retro, never Vizzy, and agents read its words quoted", () => {
    const t = { origin } as Pick<WorkTask, "origin">;
    expect(wordsWriter(t)).toEqual({ kind: "retro" });
    expect(writerOf({ kind: "retro" }, { names: {}, keys: {} })).toEqual({ kind: "retro", name: "The weekly retro" });
    const line = quotedTaskWords(t, { title: "The unit tests check keeps failing after merges to main", ref: 131 }, { names: {}, keys: {} }, { imports: false });
    expect(line).toEqual({ ref: 131, quoted: [{ quoted: { title: "The unit tests check keeps failing after merges to main" }, by: { kind: "retro", name: "The weekly retro" } }] });
  });

  it("says so on the task's origin line", () => {
    expect(originParts(origin, TODAY_AT, "America/New_York", SAM, { [NINA]: "Nina" }, { from: "from the weekly retro of 9 Nov", edited: true })).toEqual({
      from: "From the weekly retro of 9 Nov.",
      rest: "Added by Nina on 20 Nov, edited before adding.",
    });
    expect(originParts(origin, TODAY_AT, "America/New_York", SAM, { [NINA]: "Nina" }, null).from).toBe("From the weekly retro:");
  });
});

describe("a task added from a card, on its page", () => {
  it("says when the retro suggested it to everyone who sees it, and why only to an operator", async () => {
    await makeCard();
    const task = value(await addSuggestion(await w.scope(PEOPLE.nina), { actionId: CARD, rev: 1 }, w.deps)).task.task;
    const stall = await makeCardOf("plan_stall");
    const nina = await taskScreen(await w.scope(PEOPLE.nina), task.ref, w.deps);
    expect(nina?.suggested?.retro).toEqual({
      at: "2026-11-20T15:00:00.000Z",
      why: { words: "Follow up #104 Shorter first questions in onboarding: read Worse on 12 Nov.", logHref: "/admin/work/log?day=2026-11-20", loopsHref: "/admin/account/loops" },
    });
    // Only owners see a whole business task: Nina again, once the copy's operator setting no longer names her.
    vi.stubEnv("LOOPS_OPERATOR_EMAILS", "someone@example.com");
    const owner = await taskScreen(await w.scope(PEOPLE.nina), task.ref, w.deps);
    expect(owner?.suggested?.retro).toEqual({ at: "2026-11-20T15:00:00.000Z" });
    expect(JSON.stringify(owner)).not.toContain("read Worse on 12 Nov.");
    // A Worse read's follow up has Work's own check alone: there is no retro count to speak of.
    expect(owner?.retroCheck).toBeNull();
    // A card of a kind the retro counts itself says only who sees its count.
    expect((await taskScreen(await w.scope(PEOPLE.nina), stall.ref, w.deps))?.retroCheck).toBe(RETRO_COPY.checkLineOthers);
  });
});

describe("a task's check line", () => {
  async function added() {
    await makeCard();
    return value(await addSuggestion(await w.scope(PEOPLE.nina), { actionId: CARD, rev: 1 }, w.deps)).task.task;
  }

  it("for anyone else says only the people who run the copy see the count, reading no entry", async () => {
    const task = await makeCardOf("plan_stall");
    expect(await retroCheckLine(await w.scope(PEOPLE.sam), task, w.deps)).toBe(RETRO_COPY.checkLineOthers);
  });

  it("for anyone else says nothing of a count for a follow up Work reads itself: a Worse read's, and a task held off", async () => {
    const sam = await w.scope(PEOPLE.sam);
    const held = await makeCardOf("held_off");
    expect(await retroCheckLine(sam, await added(), w.deps)).toBeNull();
    expect(await retroCheckLine(sam, held, w.deps)).toBeNull();
    // Nor for an operator.
    expect(await retroCheckLine(await w.scope(PEOPLE.nina), held, w.deps)).toBeNull();
  });

  it("for an operator gives the retro's reading from its newest entries, floored", async () => {
    const task = await makeCardOf("plan_stall");
    await setRetroHome({ organisationId: ORG, brandId: LUMEN_US, setBy: NINA, setAt: "2026-11-01T09:00:00.000Z" }, w.control);
    const nina = await w.scope(PEOPLE.nina);
    expect(await retroCheckLine(nina, task, w.deps)).toBeNull();
    await writeEntry("2026-W46", {
      followUps: [{ taskId: task.id, ref: task.ref, key: "plan_stall:edit_mode:pro:signalled", from: "2026-11-10", was: "fewer_than_10", now: "fewer_than_10", call: "better", words: "#1 (from the retro of 2 Nov, done 10 Nov): fewer than 10 organisations stuck at Signalled then and now." }],
    });
    expect(await retroCheckLine(nina, task, w.deps)).toBe(
      "The weekly retro reads it Better: fewer organisations stuck at Signalled than when it suggested this. Both counts are under 10, so they show only in the Loops section.",
    );
    vi.stubEnv("LOOPS_RETRO_ENABLED", "");
    expect(await retroCheckLine(nina, task, w.deps)).toBeNull();
  });

  it("gives no reading of its own for a follow up Work counts: a Worse read's, before and after Work's read, and a task held off", async () => {
    const task = await added();
    await setRetroHome({ organisationId: ORG, brandId: LUMEN_US, setBy: NINA, setAt: "2026-11-01T09:00:00.000Z" }, w.control);
    const nina = await w.scope(PEOPLE.nina);
    const head = `#${task.ref} (from the retro of 2 Nov, done 10 Nov)`;
    // Before Work's own read: no call, no counts.
    await writeEntry("2026-W46", { followUps: [{ taskId: task.id, ref: task.ref, key: KEY, from: "2026-11-10", was: null, now: null, words: `${head}: Work's check is due 24 Nov.` }] });
    expect(await retroCheckLine(nina, task, w.deps)).toBeNull();
    // The same entry as a later week would hold it: the row written again in place.
    const rewrite = (followUps: RetroEntry["followUps"]) => {
      const id = retroRowId(ORG, "2026-W46");
      const row = w.us.raw(WORK_LOG, id) as { retro: RetroEntry };
      w.us.seed(WORK_LOG, id, { ...row, retro: { ...row.retro, followUps } });
    };
    // After a Worse read: the call is Work's own.
    rewrite([{ taskId: task.id, ref: task.ref, key: KEY, from: "2026-11-10", was: null, now: null, call: "worse", words: `${head}: Work's check read it Worse on 18 Nov.` }]);
    expect(await retroCheckLine(nina, task, w.deps)).toBeNull();
    const held = await makeCardOf("held_off");
    rewrite([{ taskId: held.id, ref: held.ref, key: `held_off:${ORIGINAL}`, from: "2026-11-10", was: null, now: null, words: `#${held.ref}: #40 is still held off.` }]);
    expect(await retroCheckLine(nina, held, w.deps)).toBeNull();
    // A follow up the retro counts itself still gets its line.
    const stall = await makeCardOf("plan_stall");
    rewrite([{ taskId: stall.id, ref: stall.ref, key: "plan_stall:edit_mode:pro:signalled", from: "2026-11-10", was: "fewer_than_10", now: "fewer_than_10", call: "better", words: `#${stall.ref}: fewer than 10.` }]);
    expect(await retroCheckLine(nina, stall, w.deps)).toMatch(/^The weekly retro reads it Better/);
  });
});
