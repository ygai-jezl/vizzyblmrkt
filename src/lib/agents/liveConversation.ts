import { Modality, type LiveConnectConfig } from "@google/genai";
import {
  languageDirective,
  liveCodeFor,
  resolveCampaignLocale,
} from "@/lib/i18n/locale";
import { LIVE_MODEL } from "./modelConfig";
import { renderPrompt } from "./prompts/registry";
import { ideaSection } from "./prompts/compose";
import type { IdeaAudience } from "@/lib/ideas/audience";
import { offerToTell } from "@/lib/ideas/offer";
import { resolveProductName, type Campaign } from "@/lib/types/campaign";

/**
 * Post-signup Gemini Live voice conversation: the per-launch system instruction
 * + the locked session config. Server-only — the system prompt is baked into the
 * ephemeral token via `liveConnectConstraints` and never reaches the browser.
 */

/** The Gemini Live model for the conversation. Single source of truth in
 *  modelConfig; re-exported here so existing importers keep their path. */
export { LIVE_MODEL };

/**
 * Native-audio Live models (our default) switch language naturally and REJECT
 * `speech_config.language_code` — they're steered purely by the system instruction.
 * Half-cascade models accept `language_code` and steer better with it. We default
 * to native-audio (the safe choice) and only set `language_code` for a model in the
 * known-cascaded allow-list, so a `GEMINI_LIVE_MODEL` override can't error the session.
 */
function isCascadedLiveModel(model: string): boolean {
  return model.startsWith("gemini-live-2.5-flash") && !model.includes("native-audio");
}

/** What a session is told besides the campaign's own settings. */
export interface LiveContext {
  /** Who the launch is for, from `ideaAudience`. Null leaves it out. Never optional, so no caller forgets to ask. */
  audience: IdeaAudience | null;
  /**
   * The resolved tenant-global authored voice (plaintext), fenced as untrusted before it enters
   * the instruction. Absent ⇒ the assistant keeps to the tone a person picked, if they did.
   */
  brandVoice?: string | null;
  /**
   * Base code, e.g. "fr": steers the spoken language via a system-prompt directive — the only
   * lever for the native-audio Live model, which cannot take `speech_config.language_code`.
   * Defaults to the launch's resolved locale.
   */
  locale?: string;
}

/**
 * Build the spoken-conversation system instruction from the campaign's strategy
 * (tone / goal), who it's for, and its `aiConversation` config (goal + probe
 * topics), with sensible fallbacks so a sparsely-configured launch still runs.
 */
export function buildLiveSystemInstruction(campaign: Campaign, { audience, brandVoice, locale }: LiveContext): string {
  const c = campaign.aiConversation;
  const topics = (c?.probeTopics ?? []).map((t) => `- ${t}`).join("\n");
  const lang = locale ?? resolveCampaignLocale(campaign);
  return renderPrompt("conversation.golden_data", {
    waitlist_name: resolveProductName(campaign),
    response_language_directive: languageDirective(lang),
    conversation_goal:
      c?.conversationGoal?.trim() ||
      "Understand why this person joined the waitlist and what problem they want solved.",
    idea: ideaSection({ strategy: campaign.strategy, audience, offer: offerToTell(campaign), brandVoice, spoken: true }),
    probe_topics:
      topics ||
      "- Why they signed up\n- What they use today\n- What would make this a must-have",
  });
}

/**
 * The Live session config locked into the ephemeral token. Voice in/out, with
 * input + output transcription enabled so the spoken conversation is captured as
 * text ("golden data"). The same shape as Talk with Vizzy's working config
 * (src/lib/onboarding/voice/config.ts), less its voice and tools.
 *
 * Left out on purpose: session resumption (the chat ends within a few minutes,
 * well inside one Live connection, and the browser never reconnects with a
 * resumption handle).
 */
export function buildLiveConnectConfig(campaign: Campaign, context: LiveContext): LiveConnectConfig {
  const lang = context.locale ?? resolveCampaignLocale(campaign);
  const liveCode = liveCodeFor(lang);

  // Transcription stays enabled (golden data) but with NO `languageCodes` hint: that
  // field is Vertex/Enterprise-only and ERRORS the Developer-API ephemeral-token mint
  // ("languageCodes ... only supported in Gemini Enterprise Agent Platform mode, not in
  // Gemini Developer API mode"). The server auto-detects the transcript language; the
  // spoken language is steered by the system instruction (the only lever the native-audio
  // model accepts).
  const config: LiveConnectConfig = {
    responseModalities: [Modality.AUDIO],
    systemInstruction: buildLiveSystemInstruction(campaign, { ...context, locale: lang }),
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };

  // Half-cascade models steer better with an explicit language code; native-audio
  // models reject it (we steer those via the system instruction instead).
  // SpeechConfig.languageCode is ISO 639-1 (the base `lang`, e.g. "fr"); `liveCode`
  // is only a "does this locale have a Live voice?" gate here (text-only locales
  // have none, so we skip speechConfig and fall back to system-instruction steering).
  if (liveCode && isCascadedLiveModel(LIVE_MODEL)) {
    config.speechConfig = { languageCode: lang };
  }
  return config;
}
