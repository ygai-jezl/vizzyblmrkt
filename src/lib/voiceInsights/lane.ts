import { runVoiceInsights, type VoiceInsightsDeps, type VoiceInsightsResult } from "./tick";

/**
 * The lane as the lifecycle tick runs it (VOICE_INSIGHTS_ENABLED): the summaries, then, with
 * VOICE_INSIGHTS_THEMES_ENABLED, each brand's launch themes where enough new summaries came in.
 * Loaded only inside the tick's branch, so with the switch off none of it loads.
 */
export async function runVoiceInsightsLane(opts: { deadlineMs: number }, deps: VoiceInsightsDeps = {}): Promise<VoiceInsightsResult> {
  return runVoiceInsights(opts, deps);
}
