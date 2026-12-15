import type { Growth, GrowthSignals, StageKey, StageView } from "@/lib/nav/growth";
import type { GrowthExtras } from "@/lib/nav/growthSignals";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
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

/** One row of Home's Base44 card. A locked row waits on the one before it, so it has no link. */
export interface Base44CardRow {
  key: "waitlist" | "signups" | "welcome";
  title: string;
  detail: string;
  href: string | null;
}

export interface Base44CardView {
  title: string;
  lead: string;
  rows: Base44CardRow[];
  /** On a base44.app address with no verified sending domain: where to add one. */
  domain: { text: string; href: string } | null;
}

/**
 * Home's Base44 card (BASE44_CONNECT_ENABLED): in the next action card's place while the brand's
 * app is built with Base44 and hasn't sent its first sign up. Built with Base44 means a connected
 * product built with it, or, before any is connected, a brand map site on base44.app. Pure: it
 * reads the facts Home has already loaded, and is null while the switch is off.
 */
export function base44Card(
  s: Pick<GrowthSignals & GrowthExtras, "base44" | "eventsReceived" | "firstLaunchId" | "setup">,
  sending: { label: string; href: string },
): Base44CardView | null {
  if (!s.base44) return null;
  const site = s.setup?.siteOnBase44 === true;
  const waiting = s.base44.productId ? !s.base44.sent : site && !s.eventsReceived;
  if (!waiting) return null;
  const W = BASE44_WORDS.card;
  return {
    title: W.title,
    lead: W.lead,
    rows: [
      { key: "waitlist", ...W.waitlist, href: s.firstLaunchId ? `/admin/launches/${s.firstLaunchId}/widget` : "/admin/launches/new" },
      { key: "signups", ...W.signups, href: s.base44.productId ? `/admin/products/${s.base44.productId}` : "/admin/products" },
      { key: "welcome", ...W.welcome, href: null },
    ],
    domain: site && s.setup?.domainVerified !== true ? { text: W.domain(sending.label), href: sending.href } : null,
  };
}
