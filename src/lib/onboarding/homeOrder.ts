import type { Growth, GrowthSignals, SetupSignals, StageKey, StageView } from "@/lib/nav/growth";
import type { GrowthExtras } from "@/lib/nav/growthSignals";
import { BUILDER_LIST, type Builder } from "@/lib/connect/builders";
import { BASE44 } from "@/lib/connect/builders/base44";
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
 * A shop or a service has connecting a product and its journeys last, never hidden: once the rest
 * is done they come up, as the track still shows them. Then the lead stage goes first.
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
 * Null once every stage is done, as `allRunning` is.
 */
export function nextActionStage(growth: Pick<Growth, "stages" | "current">, answers: ProfileAnswers | null | undefined): StageView | null {
  const order = nextActionOrder(answers);
  if (!order) return growth.stages.find((s) => s.key === growth.current) ?? null;
  for (const key of order) {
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

/** The setup fact that says the brand map's site is on a builder's own host. */
const SITE_ON = { base44: "siteOnBase44" } as const satisfies Record<BuiltWithPlatform, keyof SetupSignals>;

const onItsHost = (builder: Builder, s: CardSignals) => s.setup?.[SITE_ON[builder.id]] === true;

/**
 * Whether the brand's app is built with this builder and hasn't sent its first sign up: a connected
 * product built with it, or, before any is connected, a brand map site on its host. Never while the
 * builder's switch is off.
 */
function isWaiting(builder: Builder, s: CardSignals): boolean {
  const signal = s[builder.id];
  if (!signal) return false;
  return signal.productId ? !signal.sent : onItsHost(builder, s) && !s.eventsReceived;
}

function cardOf(builder: Builder, s: CardSignals, sending: { label: string; href: string }): BuilderCardView {
  const W = builder.words.card;
  const productId = s[builder.id]?.productId;
  return {
    title: W.title,
    lead: W.lead,
    rows: [
      { key: "waitlist", ...W.waitlist, href: s.firstLaunchId ? `/admin/launches/${s.firstLaunchId}/widget` : "/admin/launches/new" },
      { key: "signups", ...W.signups, href: productId ? `/admin/products/${productId}` : "/admin/products" },
      { key: "welcome", ...W.welcome, href: null },
    ],
    domain: onItsHost(builder, s) && s.setup?.domainVerified !== true ? { text: W.domain(sending.label), href: sending.href } : null,
  };
}

/**
 * Home's card for an app made with a builder (Work tasks 34 and 85): in the next action card's place
 * until the app sends its first sign up. A connected product comes before an address, so a brand that
 * moved builders sees the one it connected. Pure, and null while every builder is off.
 */
export function builderCard(s: CardSignals, sending: { label: string; href: string }): BuilderCardView | null {
  const waiting = BUILDER_LIST.filter((b) => isWaiting(b, s));
  const builder = waiting.find((b) => s[b.id]?.productId) ?? waiting[0];
  return builder ? cardOf(builder, s, sending) : null;
}

/** Base44's card alone, as builderCard gives it. */
export function base44Card(s: CardSignals, sending: { label: string; href: string }): BuilderCardView | null {
  return isWaiting(BASE44, s) ? cardOf(BASE44, s, sending) : null;
}
export type Base44CardView = BuilderCardView;
