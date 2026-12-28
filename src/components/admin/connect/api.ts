import { WEB_SEARCH_LIMIT_MESSAGE } from "@/lib/plans/resources";
import { tooManyText } from "@/lib/competitors/watchWords";
import type {
  BuiltWith,
  ConnectionCatalog,
  ConsentPolicy,
  SandboxUser,
  StageClocks,
} from "@/lib/types/productConnection";
import type { ProductUser } from "@/lib/types/productUser";
import type { ConnectionDiagnostics, ProductEvent } from "@/lib/types/productEvent";

/** A connection as the admin API returns it (never the sealed secrets). */
export interface PublicConnection {
  id: string;
  name: string;
  kind: "custom" | "sandbox";
  status: "active" | "paused" | "revoked";
  /** Staging or production copy (nav v2 phase 3); absent on older connections. */
  environment?: "staging" | "production" | null;
  keyId: string;
  secretPrefix: string;
  rotating: boolean;
  prevSecretExpiresAt?: string | null;
  contextEndpoint?: { url: string; enabled: boolean; timeoutMs: number } | null;
  webhookEndpoint?: { url: string; enabled: boolean } | null;
  linkDomains: string[];
  /** Where invited waitlist members sign up (nav v2 phase 4). */
  signupUrl?: string | null;
  catalog: ConnectionCatalog;
  /** The app builder it is built with (Work tasks 34 and 85); absent when not known. */
  builtWith?: BuiltWith | null;
  /** What's new from pull requests (NEWSLETTER_WHATS_NEW_ENABLED); read it with whatsNewOf. */
  whatsNew?: unknown;
  /** The catalog's version: a save names the one it was edited from. */
  catalogRev: number;
  consentPolicy: ConsentPolicy;
  /** The New, Stuck and Quiet clocks; absent = the defaults. */
  stageClocks?: StageClocks | null;
  defaults: { timezone: string; locale: string };
  health: {
    lastEventAt?: string | null;
    lastContextOkAt?: string | null;
    lastContextError?: string | null;
    consecutiveContextFailures?: number;
    /** A call used this key id with a different secret (only for a product built with an app builder). */
    lastWrongSecretAt?: string | null;
    /** The first right secret after a wrong one. */
    lastAuthOkAt?: string | null;
  };
  sandbox?: {
    users: SandboxUser[];
    webhookInbox: Array<{ receivedAt: string; type: string; body: string }>;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export type { ProductUser, ProductEvent, ConnectionDiagnostics, SandboxUser, ConnectionCatalog };

export interface ApiResponse<T> {
  ok: boolean;
  status: number;
  data: T;
}

/** JSON fetch against the admin API. Never throws on HTTP errors. */
export async function api<T = Record<string, unknown>>(path: string, init: RequestInit = {}): Promise<ApiResponse<T>> {
  try {
    const res = await fetch(path, {
      ...init,
      headers: { "content-type": "application/json", ...(init.headers ?? {}) },
    });
    const data = (await res.json().catch(() => ({}))) as T;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "network" } as T };
  }
}

/** With AI credits on, a plan that leaves out learning an app again from its repo (decision 34). */
export const REPO_LEARN_NOT_INCLUDED = "Learning your app again from its repo isn't in your plan. What it learned is kept.";

const MESSAGES: Record<string, string> = {
  lifecycle_disabled: "Lifecycle journeys are switched off in this environment.",
  forbidden: "Only admins can do that.",
  unauthorized: "Your session expired — sign in again.",
  not_found: "Not found.",
  connection_revoked: "This connection has been revoked.",
  sandbox_endpoints_fixed: "A sandbox's endpoints are fixed.",
  invalid_url: "That URL isn't allowed. Use a public https address on port 443.",
  invalid_link_domain: "That link domain isn't valid.",
  recipient_not_allowed: "Test users must use your own address or one on a verified sending domain.",
  duplicate_user_id: "Two test users share the same user id.",
  connect_enc_key_unconfigured: "Connection secrets aren't configured in this environment yet.",
  network: "Couldn't reach the server.",
  // Learn from repo
  invalid_repo_url: "That isn't a GitHub or GitLab repository address (e.g. github.com/your-org/your-app).",
  analysis_in_progress: "An analysis of this product is already running.",
  analysis_daily_cap: "You've reached today's limit for repo analyses. Try again tomorrow.",
  repo_learn_not_included: REPO_LEARN_NOT_INCLUDED,
  rate_limited: "Too many requests — try again in a minute.",
  job_not_configured: "Repo analysis isn't set up in this environment yet.",
  job_dispatch_failed: "Couldn't start the analysis — try again shortly.",
  no_map: "That analysis has no results to add.",
  invalid_app_origin: "Your app's address must start with https://.",
  catalog_invalid: "Those items don't fit the catalog (too many, or an invalid id).",
  // Catalog saves
  catalog_changed: "The catalog was changed elsewhere since you opened it.",
  catalog_page_outdated: "This page is out of date.",
  date_facts_unavailable: "Date facts aren't switched on in this environment yet.",
  stage_clocks_unavailable: "Stage clocks aren't switched on in this environment yet.",
  built_with_unavailable: "That app builder isn't switched on in this environment. Choose another under Built with.",
  not_a_date_start: "This journey doesn't start when a date passes — publish it with that start first.",
  no_last_active_fact: "Add a date fact with the id last_active_at to this sandbox's catalog first (Catalog tab).",
  version_not_found: "That version is no longer kept.",
  no_readable_files: "We couldn't find source files in that repository (or couldn't read it — check the connected account can access it).",
  analysis_not_queued: "That analysis had already started.",
  // What we can say
  brand_figures_disabled: "Your figures aren't switched on in this environment.",
  figure_changed: "The number changed since you opened this. Look at the new one before you approve it.",
  figure_gone: "This figure can't be offered any more.",
  figure_decided: "Someone approved or withdrew this figure after you opened the tab. Reload the page to see what they decided.",
  figure_unreadable: "YouGrow couldn't count it this time. Try again in a minute.",
  too_many_figures: "You have 20 approved figures, the most a brand can have. Withdraw one first.",
  // Brand map
  brand_map_disabled: "The brand map isn't switched on in this environment.",
  map_changed: "The brand map was changed elsewhere since you opened it.",
  map_unreadable: "Your brand map can't be read, so nothing can be changed until it is fixed.",
  map_too_large: "The brand map is too big to save. Remove some names or suggestions.",
  invalid_map: "Fix the lines marked below, then save.",
  no_brand_map: "There is no brand map yet.",
  research_disabled: "Research for the brand map isn't switched on in this environment.",
  pages_disabled: "Your pages on the brand map aren't switched on in this environment.",
  no_model: "The AI model isn't set up in this environment, so research can't run.",
  nothing_to_read: "There's nothing to research from yet: add your website in Settings, or a source in a programme's knowledge.",
  research_failed: "Research didn't come back with anything usable. Try again in a minute.",
  search_limit: `${WEB_SEARCH_LIMIT_MESSAGE} It starts again next month, or ask whoever runs your copy of YouGrow for more.`,
  brand_map_scale_disabled: "The brand map at any size isn't switched on in this environment.",
  situations_disabled: "Buying situations aren't switched on in this environment.",
  import_disabled: "Research from a PDF isn't switched on in this environment.",
  record_changed: "Someone changed this since you opened it. It now shows what they saved: check it, then try again.",
  subject_exists: "There's a subject with that name already.",
  question_exists: "That question is on the map already.",
  group_exists: "There's a group with that name already.",
  situation_exists: "That buying situation is on the map already.",
  too_many_subjects: "The map holds as many subjects as it can (10,000).",
  too_many_questions: "This subject holds as many questions as it can (500).",
  too_many_groups: "The map holds as many groups as it can (500).",
  too_many_situations: "The map holds as many buying situations as it can (1,000).",
  no_subject: "That subject has gone.",
  no_question: "That question has gone.",
  no_group: "That group has gone.",
  no_situation: "That buying situation has gone.",
  invalid_name: "The name needs letters or numbers.",
  invalid_question: "Write the question.",
  invalid_situation: "Say the situation in a few words.",
  home_not_https: "A home page must be an https address.",
  home_not_own_site: "A home page must be on your own site.",
  same_subject: "Choose another subject to merge into.",
  not_a_pdf: "Only a PDF can be read here.",
  pdf_too_large: "That PDF is too large (14 MB at most).",
  import_failed: "Nothing could be read from that PDF. Try another, or one with clearer screenshots.",
  too_many_imports: "You have as many imports as the map keeps (200). Remove an old one first.",
  no_import: "That import has gone.",
  no_run: "That run has gone. Start again.",
  wrong_run: "That run was for something else. Start again.",
  run_expired: "That run ended after half an hour. Start again to carry on.",
  run_used_up: "That run has taken all its steps. Start again to carry on.",
  step_done: "That part of the research has already run. Start again to run it again.",
  lookup_disabled: "Looking up identifiers isn't switched on in this environment. You can paste a link instead.",
  lookup_unavailable: "Wikidata didn't answer. Try again, or paste a link instead.",
  // Competitors
  competitors_disabled: "Competitors isn't switched on in this environment.",
  not_included: "Competitors isn't included for this brand.",
  website_required: "Type their website first.",
  website_invalid: "That isn't a website address we can read. Try one like acme.example.",
  website_not_https: "We can only read sites that use https.",
  already_watching: "You're already watching this site.",
  too_many: "You can watch up to 10 competitors. Stop watching one to add another.",
  not_on_their_site: "That page isn't on their site.",
  not_watching: "This competitor isn't being watched right now. Resume it or try again first.",
  names_full: "Your brand map has no room for another name. Remove one there first.",
  // Lifecycle journeys
  connection_not_found: "That product connection doesn't exist.",
  connection_unavailable: "The journey's product connection is revoked.",
  invalid_draft: "The journey couldn't be saved — part of it is malformed.",
  invalid_journey: "Fix the issues listed before publishing.",
  journey_links_unavailable: "Starting a journey after another one isn't switched on in this environment.",
  after_journey_required: "Choose the journey this one continues from.",
  after_journey_not_found: "That journey can't be continued from — it's gone, or it belongs to another product.",
  next_journey_not_found: "I couldn't find the journey to continue to.",
  continue_from_not_found: "The journey this one continues from is gone — choose another on Settings.",
  continue_from_self: "A journey can't continue from itself.",
  continue_from_other_product: "A journey can only continue from a journey on the same product.",
  continue_from_loop: "Those two journeys would lead back into each other.",
  publish_conflict: "Someone else published at the same moment — reload and try again.",
  not_published: "Publish the journey first.",
  sender_unverified: "Live sending needs a From address on a verified sending domain.",
  shadow_inbox_required: "Shadow mode needs a shadow inbox.",
  shadow_inbox_not_allowed: "The shadow inbox must be your own address or on a verified sending domain.",
  journey_not_active: "The journey must be published and active.",
  user_not_found: "We haven't received this user from the product yet. The product must send an identify (or sign-up) event for them first.",
  sandbox_send_failed: "The Sandbox couldn't send this test user — check its test users in Products.",
  already_enrolled: "That user is already in this journey.",
  invalid_document: "That isn't a journey file this version of the platform can read.",
  document_too_large: "That journey file is too large.",
  not_a_test_recipient: "In test mode only listed test users can be enrolled.",
  enrolment_cap: "Today's enrolment cap for this journey is reached.",
  user_deleted: "That user has been deleted.",
  not_a_sandbox: "Only a Sandbox's test users can do that.",
  // A person's plan
  names_the_person: "A plan can't include their full name or an email address. Say “they” instead.",
  draft_changed: "This draft changed while you were reading it. Here is the one waiting now.",
  invalid_plan: "A plan needs a goal and an angle.",
  no_draft: "There's no draft to do that with — it may have been approved or discarded already.",
  no_plan: "There's no plan in force.",
  cannot_email: "They can't be emailed, so there's nothing to plan.",
  person_not_found: "YouGrow doesn't hold this person any more.",
  no_email_sent: "They haven't been sent an email yet. Enrol them in a journey and run its first step.",
  live: "Run-now is only for test and shadow enrolments.",
  busy: "That enrolment is being processed right now — try again in a moment.",
  not_active: "That enrolment has already finished.",
  // Invites (nav v2 phase 4)
  invites_disabled: "Invites are switched off in this environment.",
  invites_locked: "Invites are locked for this launch.",
  connection_not_eligible: "That product can't receive invites — it needs to be a live production app with a sign-up link.",
  wave_not_found: "That invite wave doesn't exist any more.",
  wave_not_draft: "That wave has already been sent — only drafts can be changed.",
  campaign_not_found: "That launch doesn't exist.",
  invalid_signup_url: "The sign-up link must be a full https address.",
  signup_url_domain_not_allowed: "The sign-up link must be on one of this product's allowed link domains.",
  no_email_on_account: "Your account has no email address to send a test to.",
  send_failed: "The email couldn't be sent.",
};

/** The messages that name a launch, while launches are called ideas. */
const MESSAGES_AS_IDEAS: Readonly<Record<string, string>> = {
  invites_locked: "Invites are locked for this idea.",
  campaign_not_found: "That idea doesn't exist.",
};

/** A readable message for an admin-API error body. `ideas` (useWords().ideas) names a launch an idea. */
export function errorText(data: unknown, ideas = false): string {
  const d = (data ?? {}) as { error?: string; detail?: string; limit?: unknown; from?: unknown };
  // Monitor's too_many names the brand's own or its plan's limit when it has one (src/lib/competitors/watchWords.ts).
  if (d.error === "too_many" && typeof d.limit === "number") return tooManyText(d.limit, d.from === "plan" ? "plan" : "brand");
  const asIdea = ideas && d.error && Object.hasOwn(MESSAGES_AS_IDEAS, d.error) ? MESSAGES_AS_IDEAS[d.error] : undefined;
  const base = asIdea || (d.error && MESSAGES[d.error]) || d.error || "Something went wrong.";
  return d.detail ? `${base} (${d.detail})` : base;
}

/** "3 min ago" style relative time. */
export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "never";
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(s)) return "—";
  if (s < 60) return `${Math.max(s, 0)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}
