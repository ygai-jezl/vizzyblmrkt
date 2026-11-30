/**
 * What people said across one launch's sign-up voice chats (VOICE_INSIGHTS_THEMES_ENABLED,
 * ADR-0032): themes in AI's words, rebuilt from the chats' AI summaries (never what people said),
 * each with the sign-ups whose summary speaks to it. One document per launch, `vt_<campaignId>`,
 * in the brand's regional database, through forTenant(ctx).voiceThemes. Labels hold no quotes and
 * no names. A sign-up id goes when its person is erased, and the document goes with its launch.
 */

/** The most sign-up ids one theme keeps (a person counts once a theme). */
export const THEME_SIGNUPS_MAX = 500;

export interface VoiceTheme {
  /** Stable within one build: `th_` and the label's key. */
  id: string;
  /** In AI's words, at most 60 characters, scrubbed. */
  label: string;
  /** How many people's summaries speak to it: signupIds' length. */
  count: number;
  signupIds: string[];
}

export interface VoiceThemesDoc {
  /** `vt_<campaignId>`. */
  id: string;
  tenantId: string;
  campaignId: string;
  /** Most people first. Empty until the first build. */
  themes: VoiceTheme[];
  /** How many chat summaries the themes were built from. */
  chatsRead: number;
  /** Summaries done since the last build: at THEMES_EVERY the launch is due for a build. */
  newSince: number;
  /** The tick's lane finds launches to rebuild by this, by equality. */
  due: boolean;
  /** Builds that failed in a row; the lane sets a launch aside after THEMES_TRIES until more chats come in. */
  tries: number;
  /**
   * How many times a person's erase touched these themes, a count of no one: a build writes its
   * themes only while it is the number the build last checked, so an erase while the model was
   * asked can't put the erased sign-up back. Missing on a record from before it: 0.
   */
  erasures?: number;
  /** The last build, or null before the first. */
  at: string | null;
  model: string | null;
  promptVersion: number | null;
  createdAt: string;
}

/** A launch's themes document id. */
export function voiceThemesDocId(campaignId: string): string {
  return `vt_${campaignId}`;
}
