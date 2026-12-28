import { gapsIn } from "@/lib/raise/gaps";
import type { FaqQuestion } from "./faq";

/** An FAQ answer a person wrote or accepted, with no gap left to fill: Vizzy's own drafts wait until someone does. Ask the room answers from these alone, and Before you send counts the rest. Pure and client safe. */
export const approvedAnswer = (q: Pick<FaqQuestion, "answer" | "answerBy">): boolean => !!q.answer?.trim() && !!q.answerBy && q.answerBy !== "vizzy" && !gapsIn(q.answer);
