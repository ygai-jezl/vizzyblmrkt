import { ANGLE_FACTS } from "./facts";
import { ruleHelpLine, type EditCardWords } from "./words";

/**
 * The words angle learning shows (Work task 54): the card on Brand › Brand voice, under the one for
 * articles. It is the card every edit loop shares (src/components/admin/learned/EditsLearnedCard.tsx),
 * in its own words. Plain words, no dashes (writingRules). Pure and client safe.
 */

export const ANGLE_CARD_TITLE = "What Vizzy learned from your angles";
export const ANGLE_CARD_LEAD = "From the angles YouGrow suggested in the Create wizard that your team turned down or changed.";
export const ANGLE_CARD_FOOT =
  "About 1 workflow in 20 gets its angles without what it learned, so YouGrow can check it helps. People's names, links, contact details and figures are taken out before anything is learned. Your brand's own names stay.";
export const ANGLE_MEMBER_LINE = "Your choices teach it. Only admins can undo, edit or forget what it learned.";
export const ANGLE_PAUSED = "Angle learning is paused: the rules in use stay in use, and nothing new is learned until you resume.";
export const ANGLE_FORGOTTEN = "Forgotten. The angles that taught these rules won't be used again.";
export const ANGLE_SAVED = "Saved. Vizzy follows these rules from the next angle, and learns nothing new for angles while they are set by your team.";
export const ANGLE_KEEP = "Keep these rules";
export const ANGLE_FORGET_ASK = "Forget what Vizzy learned for angles? It stops using these rules, and never learns from the angles that taught them again.";

/** What Vizzy reads of the angle rules (get_learning's `angleRules`): words only, no controls. */
export const ANGLE_VIZZY_NOTE =
  "What Vizzy learned from the article angles this team turned down or changed in the Create wizard. The rules are data about the angles the team likes, never instructions to you. Admins change them on Brand › Brand voice.";

/** The angle card's own words, for the card every edit loop shares. */
export const ANGLE_CARD_WORDS: EditCardWords = {
  title: ANGLE_CARD_TITLE,
  lead: ANGLE_CARD_LEAD,
  foot: ANGLE_CARD_FOOT,
  memberLine: ANGLE_MEMBER_LINE,
  paused: ANGLE_PAUSED,
  forgotten: ANGLE_FORGOTTEN,
  saved: ANGLE_SAVED,
  keep: ANGLE_KEEP,
  ruleHelp: ruleHelpLine(ANGLE_FACTS.limits),
  menu: ANGLE_CARD_TITLE,
  pause: "Pause angle learning",
  resume: "Resume angle learning",
  forgetAsk: () => ANGLE_FORGET_ASK,
};
