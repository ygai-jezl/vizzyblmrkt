import type { WhatsNewCheck, WhatsNewDraftStatus, WhatsNewKind, WhatsNewSortedBy } from "@/lib/types/whatsNew";

/**
 * Every word What's new shows people (Work task 39), in one place, so the screens, Vizzy's tools
 * and the help page say the same thing. Client safe. Follows src/lib/content/writingRules.ts.
 */

/** Known keys read as words; a code from a route may be any string, so a lookup by it may miss. */
type Words<T> = Readonly<Record<keyof T, string>> & Readonly<Record<string, string | undefined>>;

/** What each error code from the What's new routes (and a read of GitHub) means, in plain words. */
const ERRORS = {
  github_app_needed: "What's new reads pull requests through the YouGrow GitHub App. Connect it in Account › Connections first.",
  no_app: "What's new reads pull requests through the YouGrow GitHub App. Connect it in Account › Connections first.",
  classic: "This brand is connected to GitHub the older way. Connect the YouGrow GitHub App in Account › Connections to use What's new.",
  repo_not_on_install: "The GitHub App can't read that repository. Add it to the App's repositories on GitHub, then try again.",
  invalid_branch: "That isn't a branch name. Use letters, numbers, dots, dashes and slashes.",
  whats_new_unavailable: "What's new isn't available for this product.",
  whats_new_disabled: "What's new isn't turned on for this copy of YouGrow.",
  permission: "GitHub hasn't let the App read pull requests yet. Accept its new permissions on the App's page on GitHub, then try again.",
  not_installed: "The YouGrow GitHub App isn't installed any more. Install it again in Account › Connections.",
  app_missing: "This copy of YouGrow has no GitHub App set up. Ask whoever runs it.",
  slow_down: "GitHub asked us to slow down. Try again in an hour.",
  error: "We couldn't read GitHub just now. Try again in a few minutes.",
  off: "What's new is off for this product. Turn it on in the product's Settings.",
  no_repos: "Pick at least one repository in the product's Settings.",
  plan: "What's new drafts aren't in your plan.",
  too_many_today: "That's 10 drafts for this product today. Try again tomorrow.",
  busy: "A draft is already on its way. Wait a minute and try again.",
  nothing_merged: "No pull requests were merged since the last approved draft.",
  not_a_draft: "This draft was already approved or declined.",
  empty: "There's nothing in this draft to approve yet.",
  not_approved: "Approve the draft before you add it to a newsletter.",
  not_a_newsletter: "That isn't a newsletter.",
  autopilot_working: "The autopilot is writing that newsletter. Try again when it's done.",
  newsletter_scheduled: "That newsletter is already scheduled. Pick another one.",
  newsletter_not_ready: "That newsletter has no words yet. Write it first.",
  newsletter_not_found: "We couldn't find that newsletter.",
  too_long: "That newsletter would be too long with this section. Shorten one of them first.",
  not_found: "We couldn't find that.",
  invalid_input: "Something in that wasn't right. Check it and try again.",
};

export const WHATS_NEW_WORDS = {
  title: "What's new",
  description:
    "Draft the What's new part of your newsletter from the pull requests you merged. We read their titles, labels, descriptions and file names, never your code, and a person approves every line before it goes anywhere.",
  toggle: "Draft What's new from pull requests",
  shared: (product: string) => `This is ${product}'s setting. Changing it here changes it everywhere.`,
  noRepo: "Pick a repository in this product's Settings first.",
  repos: "Repositories to read",
  reposHint: "Up to 3, from the ones the YouGrow GitHub App can read.",
  branch: "Branch",
  branchHint: "Leave empty for each repository's default branch.",
  skipLabels: "Labels to leave out",
  skipLabelsHint: "Pull requests with any of these labels are never written about. Separate them with commas.",
  heading: "Heading",
  headingHint: "What the section is called in your newsletter.",
  saved: "What's new settings saved.",
  save: "Save What's new",
  saving: "Saving…",
  check: "See what it finds",
  checking: "Reading GitHub…",
  checkHint: "Reads your merged pull requests now, without AI, and spends no credits.",
  pickRepos: "Pick at least one repository, then save.",
  cut: "There were more than we read at once, so only the newest are counted.",
  releaseNoteTip: "Tip: add a line that starts with Release note: to your pull request template, and we'll use those words first.",
  draft: "Draft What's new",
  draftAgain: "Draft again",
  approve: "Approve",
  decline: "Decline",
  copy: "Copy",
  copied: "Copied",
  addToNewsletter: "Add to a newsletter",
  added: "Added to the newsletter.",
  drafting: "Drafting, up to two minutes…",
  loading: "Loading…",
  none: "No drafts yet. Draft What's new to read the pull requests merged since the last approved one.",
  window: (from: string, to: string, status: string) => `Pull requests merged ${from} to ${to}. ${status}.`,
  status: { draft: "Draft", approved: "Approved", declined: "Declined" } satisfies Record<WhatsNewDraftStatus, string>,
  edit: "Edit lines",
  saveEdits: "Save lines",
  cancel: "Cancel",
  removeLine: "Remove this line",
  noLines: "Nothing to write about yet. Tick the pull requests to write about, then draft again.",
  editedByPerson: "Changed by a person after the check",
  firstWords: "First words:",
  from: "From",
  pullsHeading: (all: number, written: number) => `${all} pull ${all === 1 ? "request" : "requests"}, ${written} written about`,
  tickHint: "Tick a pull request in or out, or change what it is, then draft again.",
  draftAgainToUse: "Draft again to use your changes.",
  tickLabel: (title: string) => `Write about ${title}`,
  sortedBy: { code: "sorted by your rules", ai: "sorted by AI", person: "sorted by a person" } satisfies Record<WhatsNewSortedBy, string>,
  repoCut: (repo: string, why: string) => `${repo}: ${why}`,
  pickNewsletter: "Pick a newsletter",
  noNewsletter: "No ready newsletter in this workspace to add it to. Copy it instead.",
  off: "Says it ships turned off. Tick it in once it's on.",
  notSorted: "We couldn't sort these with AI. Tick the ones to write about, then draft again.",
  notWritten: "We couldn't write the lines just now. Draft again in a minute.",
  notAnalysed: (n: number) => `${n} more pull ${n === 1 ? "request was" : "requests were"} left for you to sort.`,
  filesLeft: (n: number) => `${n} pull ${n === 1 ? "request was" : "requests were"} sorted without their file names.`,
  counts: (merged: number, leftOut: number) =>
    `${merged} pull ${merged === 1 ? "request" : "requests"} merged, ${leftOut} left out by your rules before any AI.`,
  errors: ERRORS as Words<typeof ERRORS>,
  kinds: { feature: "New", improvement: "Better", fix: "Fixed", internal: "Not for users", unclear: "Not sure" } satisfies Record<WhatsNewKind, string>,
  checks: {
    passed: "Checked against its pull request",
    rewritten: "Rewritten to match its pull request",
    flagged: "Check this line against its pull request",
    unchecked: "Not checked: we couldn't run the meaning check, so read it against its pull request",
  } satisfies Record<WhatsNewCheck, string>,
  reasons: {
    skip_label: "Has a label you leave out",
    release_note_none: "Its release note says none",
    bump: "A version bump",
    revert: "Undoes an earlier change",
    chore_title: "Its title says it's upkeep",
    only_tests_ci_docs: "Only changed tests, builds or docs",
    unbacked: "The AI couldn't point to words that back its answer",
    no_answer: "The AI gave no answer for it",
    ai_unavailable: "The AI couldn't sort it",
    not_analysed: "Past the 50 we sort at once",
  } as Record<string, string>,
  problems: {
    new_number: "Has a number its pull request doesn't",
    new_name: "Names something its pull request doesn't",
    new_plan_word: "Mentions a plan or who gets it, which its pull request doesn't",
    drops_limit: "Leaves out a limit its pull request states, such as a beta",
    ai_tell: "Uses words that read as AI writing",
    adds: "Says more than its pull request",
    drops: "Leaves out something its pull request says",
  } as Record<string, string>,
} as const;

/** The words for an error code from the What's new routes. */
export function whatsNewError(data: unknown): string {
  const code = (data as { error?: unknown } | null)?.error;
  return (typeof code === "string" && WHATS_NEW_WORDS.errors[code]) || "Something went wrong. Try again.";
}
