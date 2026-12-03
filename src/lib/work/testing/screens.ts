import { buildGate, nextWords, planLinkStates } from "../buildGate";
import type { WorkRow } from "../list";
import type { FormOptions, TaskScreen } from "../screens";
import type { OutsidePlanState } from "../service";
import { sessionRow } from "../sessions/view";
import { NO_AGENTS } from "../taskAgents";
import type { TypedLink, WorkLogRowOf, WorkTask } from "../types";
import { aNote, aSession, agentId } from "./sessions";

/**
 * Made-up task screens for Work's markup tests, written out as plain data so they draw the same
 * every run: no clock, no random ids. Three tasks:
 *
 * - PLAIN: Hearth Bakery on its own, one brand, Hal an admin. "Register for VAT", To do, nothing else.
 * - DUE: Lumen, owned by Nina, two brands. "Templates for team notes", Done, with its measure's check
 *   due and counted, three blockers (one open, one deleted, one Nina can't see), every kind of link,
 *   a decision and a plan approval, Vizzy's suggestion with a field changed, and Europe not answering.
 * - MEMBER: Sam, a member of Lumen Notes, in the brand view. "Interview 5 team admins", In progress,
 *   imported from a sheet, waiting on an open task, with a check for when that task is done.
 * - BUILD (K's Work slice, Work keys on): Nina on Lumen, which builds software. #76 "Export notes as
 *   Markdown", with plan v2 kept in Work and waiting for her after she chose Change it on v1, an
 *   outside page for reference, Agent can build not ticked yet, a decision Claude Code drafted, and
 *   Claude Code's session on its branch with pull request 251.
 *
 * No real people or brands.
 */

const T = "2026-11-24T16:25:00.000Z";
const id = (c: string) => `wt_${c.repeat(20)}`;

function task(over: Partial<WorkTask>): WorkTask {
  return {
    id: id("a"),
    organisationId: "org_ten_lumen",
    brandId: "ten_lumen",
    addedFrom: "ten_lumen",
    region: "us",
    ref: 1,
    title: "A task",
    description: "",
    notes: "",
    status: "todo",
    open: true,
    stage: null,
    mustHave: false,
    links: [],
    blockedBy: [],
    waitingOn: null,
    ideaId: null,
    ideaBrandId: null,
    clipping: null,
    typedLinks: [],
    measure: null,
    origin: { kind: "person", by: "uid_nina" },
    check: null,
    hasCheck: false,
    recent: [],
    createdAt: "2026-11-02T10:04:00.000Z",
    updatedAt: T,
    closedAt: null,
    ...over,
  };
}

const options = (over: Partial<FormOptions> = {}): FormOptions => ({
  brands: [],
  wholeBusiness: false,
  ideas: [],
  openTasks: [],
  meanings: ["conversions", "openRate"],
  operator: false,
  loopsRepo: null,
  counting: null,
  ...over,
});

const chrome = {
  owner: false,
  oneBrand: false,
  multiBrand: false,
  member: false,
  canImport: true,
  canDelete: true,
  workVizzy: false,
  ideaWords: true,
  workDelivery: false,
};

export const PLAIN: TaskScreen = {
  ...chrome,
  name: "Hearth Bakery",
  view: "organisation",
  oneBrand: true,
  sessionBrand: { id: "ten_hearth", name: "Hearth Bakery" },
  me: "uid_hal",
  page: {
    task: task({
      id: id("b"),
      organisationId: "org_ten_hearth",
      brandId: "ten_hearth",
      addedFrom: "ten_hearth",
      region: "asia",
      ref: 3,
      title: "Register for VAT",
      stage: "billing_tax",
      origin: { kind: "person", by: "uid_hal" },
      recent: [{ at: "2026-11-02T10:04:00.000Z", field: "added", who: { kind: "person", id: "uid_hal" }, after: null }],
    }),
    brandName: "Hearth Bakery",
    due: false,
    blockers: [],
    waiting: false,
    checkTask: null,
    fromVizzy: false,
    delivery: null,
    decisions: [],
    plans: [],
    planLinks: [],
    gate: null,
    next: null,
    checkLine: null,
    timeZone: "Asia/Singapore",
    names: {},
    can: { delete: true, prAndSwitch: false, loopLine: false, agentCanBuild: false },
    regionsDown: [],
  },
  today: "2026-11-25",
  ideaNames: {},
  options: options({
    brands: [{ id: "ten_hearth", name: "Hearth Bakery", region: "asia", timeZone: "Asia/Singapore", today: "2026-11-25", repos: [], products: [], word: null }],
    wholeBusiness: true,
    openTasks: [{ ref: 4, title: "Buy the domain", status: "todo" }],
  }),
  brandChoices: [{ id: "ten_hearth", name: "Hearth Bakery" }],
  measureBrand: { id: "ten_hearth", name: "Hearth Bakery", products: [] },
  makeIdeaHref: "/admin/launches/new?name=Register%20for%20VAT&task=3",
  checkPartLine: null,
  afterRef: null,
  suggested: null,
  draftedDecision: null,
  agents: NO_AGENTS,
  delivery: null,
  deliveryCopy: null,
};

const decision = (over: Partial<WorkLogRowOf<"decision">["decision"]>, at: string, n: string): WorkLogRowOf<"decision"> => ({
  id: `wl_${n.repeat(24)}`,
  organisationId: "org_ten_lumen",
  brandId: "ten_lumen",
  region: "us",
  day: at.slice(0, 10),
  at,
  source: { who: { kind: "person", id: "uid_nina" }, tool: "work_page", session: null },
  kind: "decision",
  taskId: id("c"),
  decision: {
    question: "Which templates first?",
    options: [
      { id: "a", label: "Meeting notes" },
      { id: "b", label: "Weekly plan" },
    ],
    recommended: { option: "a", by: { kind: "vizzy" }, reason: "Most notes made last month were meetings." },
    chosen: { option: "a", by: "uid_sam" },
    agreed: true,
    why: "Teams asked for it first.",
    replaces: null,
    plan: null,
    ...over,
  },
});

const PLAN_URL = "https://docs.example.com/templates";

/**
 * DUE's plan link as taskPage() reads it: an outside page a person linked (no step, so no asker),
 * approved by Nina's decision "b". With Work keys off, the gate and Next for the agent are null.
 */
const DUE_PLAN: OutsidePlanState = {
  title: "Templates plan",
  url: PLAN_URL,
  planId: null,
  version: "2",
  step: null,
  by: null,
  at: null,
  asked: null,
  state: "approved",
  decisionId: `wl_${"b".repeat(24)}`,
  decided: { option: "a", by: "uid_nina", at: "2026-11-13T09:30:00.000Z", why: null },
};

export const DUE: TaskScreen = {
  ...chrome,
  name: "Lumen",
  view: "organisation",
  owner: true,
  multiBrand: true,
  workVizzy: true,
  sessionBrand: { id: "ten_lumen", name: "Lumen Notes" },
  me: "uid_nina",
  page: {
    task: task({
      id: id("c"),
      ref: 21,
      title: "Templates for team notes",
      description: "Six templates in the gallery. Run `npm run check:templates` after each build.",
      notes: "Sam writes the meeting one.",
      status: "done",
      open: true,
      stage: "build",
      mustHave: true,
      blockedBy: [id("d"), id("e"), id("f")],
      ideaId: "cmp_templates",
      ideaBrandId: "ten_lumen",
      links: [{ url: "https://chat.example.com/share/templates", label: "Ideas from the chat" }],
      typedLinks: [
        { kind: "plan", url: PLAN_URL, title: "Templates plan", version: "2" },
        { kind: "pull_request", provider: "github", repo: "Lumen-Example/notes-app", number: 84 },
        { kind: "idea", brandId: "ten_lumen", ideaId: "cmp_spaces" },
        { kind: "switch", name: "NOTE_TEMPLATES_ENABLED" },
      ],
      measure: {
        kind: "used",
        counts: { productEvent: { connectionId: "pc_lumen", event: "note_from_template" } },
        look: { days: 7 },
        then: { kind: "moves", meaning: "conversions", direction: "up", word: "Sign ups", look: { days: 30 } },
        setBy: "uid_nina",
        setAt: "2026-11-10T09:00:00.000Z",
        proposed: { kind: "used", reason: "It names a switch, so the win is people using what the switch turns on.", by: "rule" },
      },
      origin: { kind: "suggestion", agent: "vizzy", agentActionId: `aa_${"1".repeat(40)}`, evidence: [], by: "uid_nina" },
      check: {
        kind: "date",
        at: "2026-11-24T13:00:00.000Z",
        taskId: null,
        note: "",
        setBy: "measure",
        setAt: "2026-11-17T15:00:00.000Z",
        which: "first",
        counted: { n: 212, from: "2026-11-17T15:00:00.000Z", to: "2026-11-24T13:00:00.000Z", at: "2026-11-25T09:00:00.000Z" },
      },
      hasCheck: true,
      closedAt: "2026-11-17T15:00:00.000Z",
      createdAt: "2026-11-09T11:00:00.000Z",
      recent: [
        { at: "2026-11-25T09:00:00.000Z", field: "check", who: { kind: "system", id: null } },
        { at: "2026-11-17T15:00:00.000Z", field: "status", who: { kind: "person", id: "uid_sam" }, before: "in_progress", after: "done" },
        { at: "2026-11-12T10:00:00.000Z", field: "typedLinks", who: { kind: "person", id: "uid_nina" } },
        { at: "2026-11-11T10:00:00.000Z", field: "ideaBrandId", who: { kind: "person", id: "uid_nina" }, before: null, after: "ten_lumen" },
        { at: "2026-11-11T10:00:00.000Z", field: "ideaId", who: { kind: "person", id: "uid_nina" }, before: null, after: "cmp_templates" },
        { at: "2026-11-10T09:00:00.000Z", field: "measure", who: { kind: "person", id: "uid_nina" }, before: null },
        { at: "2026-11-09T11:00:00.000Z", field: "added", who: { kind: "person", id: "uid_nina" }, after: null },
      ],
    }),
    brandName: "Lumen Notes",
    due: true,
    blockers: [{ id: id("d"), ref: 18, title: "Template gallery page", status: "in_progress" }, { id: id("e"), gone: true }, { id: id("f"), hidden: true }],
    waiting: true,
    checkTask: null,
    fromVizzy: true,
    delivery: null,
    decisions: [
      decision({}, "2026-11-12T16:00:00.000Z", "a"),
      decision(
        {
          question: "Approve the plan",
          options: [
            { id: "a", label: "Approve" },
            { id: "b", label: "Change it" },
            { id: "c", label: "Not now" },
          ],
          recommended: null,
          chosen: { option: "a", by: "uid_nina" },
          agreed: null,
          why: null,
          plan: { url: PLAN_URL, version: "2" },
        },
        "2026-11-13T09:30:00.000Z",
        "b",
      ),
    ],
    plans: [DUE_PLAN],
    planLinks: [DUE_PLAN],
    gate: null,
    next: null,
    checkLine: "Work counted 212 notes made from a template from Lumen Notes' product since 17 Nov.",
    timeZone: "America/New_York",
    names: { uid_sam: "Sam" },
    can: { delete: true, prAndSwitch: true, loopLine: false, agentCanBuild: false },
    regionsDown: [{ region: "eu", name: "Europe" }],
  },
  today: "2026-11-25",
  ideaNames: { "ten_lumen:cmp_templates": "Templates", "ten_lumen:cmp_spaces": "Team spaces" },
  options: options({
    brands: [
      {
        id: "ten_lumen",
        name: "Lumen Notes",
        region: "us",
        timeZone: "America/New_York",
        today: "2026-11-25",
        repos: [{ provider: "github", fullPath: "Lumen-Example/notes-app" }],
        products: [{ id: "pc_lumen", name: "Lumen app", events: [{ name: "note_from_template", label: "Notes made from a template" }] }],
        word: "Sign ups",
      },
      { id: "ten_lumen-eu", name: "Lumen Europe", region: "eu", timeZone: "Europe/Berlin", today: "2026-11-25", repos: [], products: [], word: null },
    ],
    wholeBusiness: true,
    ideas: [
      { value: "ten_lumen:cmp_templates", label: "Templates (Lumen Notes)" },
      { value: "ten_lumen:cmp_spaces", label: "Team spaces (Lumen Notes)" },
    ],
    openTasks: [{ ref: 18, title: "Template gallery page", status: "in_progress" }],
  }),
  brandChoices: [{ id: "ten_lumen", name: "Lumen Notes" }],
  measureBrand: { id: "ten_lumen", name: "Lumen Notes", products: [{ id: "pc_lumen", name: "Lumen app", events: [{ name: "note_from_template", label: "Notes made from a template" }] }] },
  makeIdeaHref: null,
  checkPartLine: "Used: notes made from a template from Lumen app, 7 days after it's done.",
  afterRef: null,
  suggested: { from: "from your numbers", edited: [{ label: "Title", was: "Templates for notes" }], log: null },
  draftedDecision: null,
  agents: NO_AGENTS,
  delivery: null,
  deliveryCopy: null,
};

export const MEMBER: TaskScreen = {
  ...chrome,
  name: "Lumen Notes",
  view: "brand",
  member: true,
  canImport: false,
  canDelete: false,
  ideaWords: false,
  sessionBrand: { id: "ten_lumen", name: "Lumen Notes" },
  me: "uid_sam",
  page: {
    task: task({
      id: id("g"),
      ref: 30,
      title: "Interview 5 team admins",
      notes: "Two booked for Thursday.",
      status: "in_progress",
      stage: "customers",
      mustHave: true,
      blockedBy: [id("d")],
      origin: { kind: "import", by: "uid_nina", importId: "wi_0123456789abcdef", row: 4, file: "Backlog.csv" },
      check: { kind: "after_task", at: null, taskId: id("d"), note: "Ask about the gallery", setBy: "uid_sam", setAt: "2026-11-20T09:00:00.000Z", which: null },
      hasCheck: true,
      createdAt: "2026-11-02T17:31:00.000Z",
      recent: [
        { at: "2026-11-25T09:50:00.000Z", field: "status", who: { kind: "person", id: "uid_sam" }, before: "todo", after: "in_progress" },
        { at: "2026-11-20T09:00:00.000Z", field: "check", who: { kind: "person", id: "uid_sam" }, before: null },
        { at: "2026-11-02T17:31:00.000Z", field: "added", who: { kind: "person", id: "uid_nina" }, after: null },
      ],
    }),
    brandName: "Lumen Notes",
    due: false,
    blockers: [{ id: id("d"), ref: 18, title: "Template gallery page", status: "in_progress" }],
    waiting: true,
    checkTask: { id: id("d"), ref: 18, title: "Template gallery page", status: "in_progress" },
    fromVizzy: false,
    delivery: null,
    decisions: [],
    plans: [],
    planLinks: [],
    gate: null,
    next: null,
    checkLine: null,
    timeZone: "America/New_York",
    names: { uid_nina: "Nina" },
    can: { delete: false, prAndSwitch: true, loopLine: false, agentCanBuild: false },
    regionsDown: [],
  },
  today: "2026-11-25",
  ideaNames: {},
  options: options({
    brands: [
      {
        id: "ten_lumen",
        name: "Lumen Notes",
        region: "us",
        timeZone: "America/New_York",
        today: "2026-11-25",
        repos: [{ provider: "github", fullPath: "Lumen-Example/notes-app" }],
        products: [],
        word: null,
      },
    ],
    openTasks: [
      { ref: 18, title: "Template gallery page", status: "in_progress" },
      { ref: 31, title: "Write the interview questions", status: "todo" },
    ],
  }),
  brandChoices: [{ id: "ten_lumen", name: "Lumen Notes" }],
  measureBrand: { id: "ten_lumen", name: "Lumen Notes", products: [] },
  makeIdeaHref: "/admin/launches/new?name=Interview%205%20team%20admins&task=30",
  checkPartLine: null,
  afterRef: 18,
  suggested: null,
  draftedDecision: null,
  agents: NO_AGENTS,
  delivery: null,
  deliveryCopy: null,
};

/** The three tasks as list rows, in the list's order: the due check first, then Must have. */
export const ROWS: WorkRow[] = [
  {
    id: id("c"),
    ref: 21,
    href: "/admin/work/21",
    title: "Templates for team notes",
    status: "done",
    statusLabel: "Done",
    tone: "green",
    closed: false,
    mustHave: true,
    fromVizzy: true,
    prs: ["#84"],
    stage: { n: 4, label: "Build" },
    brand: "Lumen Notes",
    madeIdea: true,
    ideas: ["Team spaces"],
    waitingOn: { ref: 18, title: "Template gallery page" },
    check: { label: "Due since 24 Nov", due: true, measure: true, forecast: false },
    win: "Used, then Moves a number",
  },
  {
    id: id("g"),
    ref: 30,
    href: "/admin/work/30",
    title: "Interview 5 team admins",
    status: "in_progress",
    statusLabel: "In progress",
    tone: "blue",
    closed: false,
    mustHave: true,
    fromVizzy: false,
    prs: [],
    stage: { n: 6, label: "Customers" },
    brand: "Lumen Notes",
    madeIdea: false,
    ideas: [],
    waitingOn: { ref: 18, title: "Template gallery page" },
    check: { label: "When #18 is done", due: false, measure: false, forecast: false },
    win: null,
  },
  {
    id: id("b"),
    ref: 3,
    href: "/admin/work/3",
    title: "Register for VAT",
    status: "todo",
    statusLabel: "To do",
    tone: "neutral",
    closed: false,
    mustHave: false,
    fromVizzy: false,
    prs: [],
    stage: { n: 7, label: "Billing and tax" },
    brand: null,
    madeIdea: false,
    ideas: [],
    waitingOn: null,
    check: { label: "14 days after it's done", due: false, measure: true, forecast: true },
    win: "Moves a number",
  },
];

// --- BUILD: a task coding agents work on (K's Work slice) ------------------------------------------

const KEY = "wk_ninalaptopaaaaaaaaaa";
const AGENT = { kind: "coding_agent" as const, id: KEY };
const BUILD_ID = id("h");
const PLAN_V1 = `wp_${"c".repeat(20)}`;
const PLAN_V2 = `wp_${"d".repeat(20)}`;
const SAVED = "2026-11-26T09:58:00.000Z";

const BUILD_LINKS: TypedLink[] = [
  { kind: "plan", planId: PLAN_V2, title: "Export notes plan", version: "2", step: "plan", by: AGENT, at: SAVED, asked: { at: "2026-11-26T10:00:00.000Z", by: AGENT } },
  { kind: "plan", url: "https://docs.example.com/export-spec", title: "Export spec", version: "3" },
];

/** Nina chose Change it on v1 of the plan, with why. */
const CHANGE_IT: WorkLogRowOf<"decision"> = {
  ...decision(
    {
      question: "Approve the plan",
      options: [
        { id: "a", label: "Approve" },
        { id: "b", label: "Change it" },
        { id: "c", label: "Not now" },
      ],
      recommended: null,
      chosen: { option: "b", by: "uid_nina" },
      agreed: null,
      why: "Keep each export under 5 MB, and leave out images for now.",
      plan: { planId: PLAN_V1, version: "1" },
    },
    "2026-11-26T09:40:00.000Z",
    "e",
  ),
  taskId: BUILD_ID,
};

const BUILD_TASK = task({
  id: BUILD_ID,
  ref: 76,
  title: "Export notes as Markdown",
  description: "People want their notes out, one file a note.",
  status: "in_progress",
  stage: "build",
  typedLinks: BUILD_LINKS,
  agentCanBuild: null,
  recent: [
    { at: "2026-11-26T10:00:00.000Z", field: "typedLinks", who: AGENT },
    { at: SAVED, field: "typedLinks", who: AGENT },
    { at: "2026-11-25T08:30:00.000Z", field: "status", who: { kind: "person", id: "uid_nina" }, before: "todo", after: "in_progress" },
    { at: "2026-11-24T16:00:00.000Z", field: "added", who: { kind: "person", id: "uid_nina" }, after: null },
  ],
});
const BUILD_GATE = buildGate({ status: BUILD_TASK.status, agentCanBuild: false, repo: true, links: BUILD_LINKS, decisions: [CHANGE_IT] });

const SESSION = aSession({
  keyId: KEY,
  agentSessionId: agentId(76),
  branch: "feat/work-76-export-notes",
  prs: [{ provider: "github", repo: "Lumen-Example/notes-app", number: 251 }],
  taskIds: [BUILD_ID],
  lastAt: "2026-11-26T10:30:00.000Z",
  notes: { n: 1, lastAt: "2026-11-26T10:20:00.000Z", closingId: null, summaryId: null },
});
const SUMMARY = aNote({ ...SESSION, keyId: KEY }, { n: 1, kind: "compaction", trigger: "auto", text: "Read the notes store and the export route. Tables come out as text for now.", at: "2026-11-26T10:20:00.000Z" });

export const BUILD: TaskScreen = {
  ...DUE,
  me: "uid_nina",
  page: {
    task: BUILD_TASK,
    brandName: "Lumen Notes",
    due: false,
    blockers: [],
    waiting: false,
    checkTask: null,
    fromVizzy: false,
    delivery: null,
    decisions: [CHANGE_IT],
    plans: planLinkStates(BUILD_LINKS, [CHANGE_IT]).filter((p): p is OutsidePlanState => p.url !== null),
    planLinks: planLinkStates(BUILD_LINKS, [CHANGE_IT]),
    gate: BUILD_GATE,
    next: nextWords(BUILD_GATE, { name: () => "Nina", timeZone: "America/New_York" }),
    checkLine: null,
    timeZone: "America/New_York",
    names: { uid_sam: "Sam" },
    can: { delete: true, prAndSwitch: true, loopLine: false, agentCanBuild: true },
    regionsDown: [],
  },
  today: "2026-11-26",
  ideaNames: {},
  makeIdeaHref: "/admin/launches/new?name=Export%20notes%20as%20Markdown&task=76",
  checkPartLine: null,
  afterRef: null,
  suggested: null,
  draftedDecision: null,
  agents: {
    buildsSoftware: true,
    keys: { [KEY]: { app: "claude_code", userId: "uid_nina" } },
    plans: {
      [PLAN_V2]: { lines: 38, prior: "On v1 you chose Change it: “Keep each export under 5 MB, and leave out images for now.”", title: "Export notes plan, version 2", href: "/admin/work/76/plans/plan?v=2" },
      [PLAN_V1]: { lines: 31, prior: null, title: "Export notes plan, version 1", href: "/admin/work/76/plans/plan?v=1" },
    },
    drafts: [
      {
        id: `aa_${"3".repeat(40)}`,
        rev: 1,
        question: "Which format do tables use?",
        options: [
          { id: "a", label: "GitHub tables" },
          { id: "b", label: "HTML tables" },
          { id: "c", label: "Plain text" },
        ],
        recommended: { option: "a", reason: "They open in most editors and match how notes show tables today." },
        by: "Claude Code",
      },
    ],
    sessions: {
      rows: [
        sessionRow(
          {
            session: { ...SESSION, notes: { ...SESSION.notes, summaryId: SUMMARY.id } },
            keyName: "Laptop",
            notes: [SUMMARY],
            tasks: [{ id: BUILD_ID, ref: 76 }],
            can: { remove: true, close: true, link: true, unlink: true, openTranscript: true, removeNoteText: true },
            transcriptLine: "Only you, Lumen Notes' admins and Lumen's owners can open this transcript.",
          },
          { me: "uid_nina", names: { uid_sam: "Sam" }, now: new Date("2026-11-26T10:42:00.000Z"), timeZone: "America/New_York", titles: true, status: true },
        ),
      ],
      more: 0,
    },
  },
  delivery: null,
  deliveryCopy: null,
};

/** BUILD as a list row: its plan waits for Nina. */
export const BUILD_ROW: WorkRow = {
  id: BUILD_ID,
  ref: 76,
  href: "/admin/work/76",
  title: "Export notes as Markdown",
  status: "in_progress",
  statusLabel: "In progress",
  tone: "blue",
  closed: false,
  mustHave: false,
  fromVizzy: false,
  prs: [],
  stage: { n: 4, label: "Build" },
  brand: "Lumen Notes",
  madeIdea: false,
  ideas: [],
  waitingOn: null,
  check: null,
  win: null,
  agent: "plan_waiting",
};
