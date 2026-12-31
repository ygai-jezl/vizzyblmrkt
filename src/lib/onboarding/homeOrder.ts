import { SITE_ON, type Growth, type GrowthSignals, type StageKey, type StageView } from "@/lib/nav/growth";
import type { GrowthExtras } from "@/lib/nav/growthSignals";
import { BUILDER_LIST, type Builder } from "@/lib/connect/builders";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import type { ProfileAnswers } from "@/lib/types/businessProfile";
import { HOME_WORDS } from "./words";

/**
 * Home's "Your next action" (ONBOARDING_ENABLED): which stage's steps the card lists, picked from
 * what the brand told Vizzy. Pure, and no reads: the answers are on the brand record Home has
 * already read. Only the card follows the answers; the track, the line under the title, the
 * tiles and the prompts keep the growth path's own current stage. Steps inside a stage keep
 * their order, since what a step needs depends on it.
 */

/** The growth path's own order. */
const BASE: readonly StageKey[] = ["ready", "launch", "grow", "product", "retain"];

/** The stages a brand's answers bring to the front, or none when the answers don't say. */
function leadOf(answers: ProfileAnswers): StageKey[] {
  if (answers.stage === "idea" || answers.want === "waitlist") return ["launch"];
  if (answers.want === "audience") return ["grow"];
  if (answers.want === "customers") return answers.run === "app" ? ["product", "retain"] : ["launch"];
  return [];
}

/**
 * The order the card looks through the stages, or null with no answers (the growth path's own).
 * A shop or a service has connecting a product and its journeys last: once the rest is done they come
 * up, where its track still has them (with IDEA_OFFER_ENABLED, only once something is connected). Then the lead stage goes first.
 */
export function nextActionOrder(answers: ProfileAnswers | null | undefined): StageKey[] | null {
  if (!answers || !Object.values(answers).some(Boolean)) return null;
  const late: StageKey[] = answers.run === "shop" || answers.run === "service" ? ["product", "retain"] : [];
  const base = [...BASE.filter((k) => !late.includes(k)), ...late];
  const lead = leadOf(answers);
  return [...lead, ...base.filter((k) => !lead.includes(k))];
}

/**
 * The stage whose steps Home's card lists: the first not done in the answers' order. With no
 * answers (none given, or the welcome skipped) it is the growth path's current stage, as before.
 * A page that waits to be published (`pageWaits`, IDEA_START_ENABLED) puts its stage first whatever
 * they answered: it came with their brand, and until it's published it says nothing of their idea.
 * Null once every stage is done, as `allRunning` is.
 */
export function nextActionStage(growth: Pick<Growth, "stages" | "current">, answers: ProfileAnswers | null | undefined, pageWaits = false): StageView | null {
  const order = nextActionOrder(answers);
  if (!order && !pageWaits) return growth.stages.find((s) => s.key === growth.current) ?? null;
  for (const key of [...(pageWaits ? (["launch"] as const) : []), ...(order ?? BASE)]) {
    const stage = growth.stages.find((s) => s.key === key);
    if (stage && stage.status !== "done") return stage;
  }
  return null;
}

/** The card's title: "Your next action" with the switch on, whether the brand answered or skipped. */
export function nextActionTitle(onboarding: boolean, stage: Pick<StageView, "label">): string {
  return onboarding ? HOME_WORDS.nextAction : `Next for ${stage.label.toLowerCase()}`;
}

/** One row of a builder's card on Home. A locked row waits on the one before it, so it has no link. */
export interface BuilderCardRow {
  key: "waitlist" | "signups" | "welcome";
  title: string;
  detail: string;
  href: string | null;
}

export interface BuilderCardView {
  title: string;
  lead: string;
  rows: BuilderCardRow[];
  /** On the builder's own host with no verified sending domain: where to add one. */
  domain: { text: string; href: string } | null;
}

/** The facts a builder's card reads, all already loaded for Home. */
type CardSignals = Pick<GrowthSignals & GrowthExtras, BuiltWithPlatform | "eventsReceived" | "firstLaunchId" | "setup">;

const onItsHost = (builder: Builder, s: CardSignals) => {
  const fact = SITE_ON[builder.id];
  return !!fact && s.setup?.[fact] === true;
};

function cardOf(builder: Builder, s: CardSignals, sending: { label: string; href: string }): BuilderCardView {
  const W = builder.words.card;
  const productId = s[builder.id]?.productId;
  return {
    title: W.title,
    lead: W.lead,
    rows: [
      ...(W.waitlist ? [{ key: "waitlist" as const, ...W.waitlist, href: s.firstLaunchId ? `/admin/launches/${s.firstLaunchId}/widget` : "/admin/launches/new" }] : []),
      { key: "signups", ...W.signups, href: productId ? `/admin/products/${productId}` : "/admin/products" },
      { key: "welcome", ...W.welcome, href: null },
    ],
    domain: W.domain && onItsHost(builder, s) && s.setup?.domainVerified !== true ? { text: W.domain(sending.label), href: sending.href } : null,
  };
}

/**
 * Home's card for an app made with a builder (Work tasks 34 and 85): in the next action card's place
 * until the app sends its first sign up. The newest product connected as built with one decides, so a
 * brand that moved builders sees the one it connected last, and none once that sends. Before any is
 * connected, a brand map site on a builder's host does, until any product sends. Pure, and null while
 * every builder is off: a builder that is off has no signal.
 */
export function builderCard(s: CardSignals, sending: { label: string; href: string }): BuilderCardView | null {
  const connectedAt = (b: Builder) => s[b.id]?.connectedAt ?? "";
  const [newest] = BUILDER_LIST.filter((b) => s[b.id]?.productId).sort((a, b) => connectedAt(b).localeCompare(connectedAt(a)));
  if (newest) return s[newest.id]?.sent ? null : cardOf(newest, s, sending);
  const site = s.eventsReceived ? undefined : BUILDER_LIST.find((b) => s[b.id] && onItsHost(b, s));
  return site ? cardOf(site, s, sending) : null;
}
