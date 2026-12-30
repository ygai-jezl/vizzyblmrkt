import { isAiDraftsKeptEnabled } from "@/lib/aiDrafts/flags";
import { isRefreshReasonLearningEnabled } from "@/lib/brandMap/flags";
import { isNotesRemovedRestOn } from "@/lib/brandNotes/flags";
import { isSignalCutoffLearningEnabled } from "@/lib/connectors/flags";
import { isAngleLearningOn, isArticleLearningOn } from "@/lib/content/create/flags";
import { isImagePicksLearningOn } from "@/lib/content/imageStyle/flags";
import { isLinesTurnedDownOn } from "@/lib/lifecycle/flags";
import { isPicksKeptEnabled, isRuleResultsKeptEnabled } from "@/lib/loops/picks/flags";
import { isInvestorQuietLearningEnabled } from "@/lib/raise/pipeline/flags";
import { isIntroLearningOn } from "@/lib/raise/said/flags";
import { isWhatsNewLearningOn, isWhatsNewPicksLearningOn } from "@/lib/whatsNew/flags";
import { isWorkDecisionLearningOn, isWorkDraftLearningOn, isWorkKindLearningOn } from "@/lib/work/flags";
import type { LearningHelpProps } from "./pages";

/**
 * What this copy learns and keeps, for the help pages that say it. They are server switches, and the
 * How to drawer draws those pages in the browser, where each reads off: the admin shell is given this
 * one object, so a page says the same in the drawer as on /help.
 */
export function learningHelpProps(): Required<LearningHelpProps> {
  return {
    introLearning: isIntroLearningOn(),
    articleLearning: isArticleLearningOn(),
    whatsNewLearning: isWhatsNewLearningOn(),
    workLearning: isWorkDraftLearningOn(),
    decisionLearning: isWorkDecisionLearningOn(),
    angleLearning: isAngleLearningOn(),
    whatsNewPicksLearning: isWhatsNewPicksLearningOn(),
    kindLearning: isWorkKindLearningOn(),
    imagePicks: isImagePicksLearningOn(),
    notesRemovedRest: isNotesRemovedRestOn(),
    linesTurnedDown: isLinesTurnedDownOn(),
    signalCutoffs: isSignalCutoffLearningEnabled(),
    refreshReasons: isRefreshReasonLearningEnabled(),
    quietAfter: isInvestorQuietLearningEnabled(),
    draftsKept: isAiDraftsKeptEnabled(),
    picksKept: isPicksKeptEnabled(),
    resultsKept: isRuleResultsKeptEnabled(),
  };
}
