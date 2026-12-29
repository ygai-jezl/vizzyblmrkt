import { BUILT_WITH_PLATFORMS, type BuiltWithPlatform } from "@/lib/types/productConnection";
import { BASE44 } from "./base44";
import { LOVABLE } from "./lovable";
import { N8N } from "./n8n";
import type { Builder, BuilderExtra } from "./types";

/**
 * Every app builder YouGrow knows, one entry each (Work task 85). The screens, the wrong secret note,
 * the Integration guide and Home ask this list, so adding a builder is adding its entry here, its
 * switch in ./on.ts and its prompt in ./prompt.ts, not finding each place that names one.
 *
 * Plain data: a screen may import it. Which builders are on is the server's to say (./on.ts).
 */
export const BUILDERS: Readonly<Record<BuiltWithPlatform, Builder>> = { base44: BASE44, lovable: LOVABLE, n8n: N8N };

/** The builders in the order the screens list them. */
export const BUILDER_LIST: readonly Builder[] = BUILT_WITH_PLATFORMS.map((id) => BUILDERS[id]);

/**
 * The builder a stored or asked for name means, or null. Null for a name this version doesn't know too:
 * a product marked by a newer version is an ordinary product here, never an error.
 */
export function builderOf(platform: string | null | undefined): Builder | null {
  return platform && Object.hasOwn(BUILDERS, platform) ? BUILDERS[platform as BuiltWithPlatform] : null;
}

/** One yes or no for each builder, by its id: which are on, as the server tells a screen. */
export type BuilderFlags = { [K in BuiltWithPlatform]?: boolean };

/**
 * Whether a builder that came after Base44 is on. What came with them (each builder's logo beside its
 * name, and Built with in a product's settings) waits for this, so with their switches off every screen
 * is as it was. It goes when those switches do.
 */
export const newBuildersOn = (on: BuilderFlags): boolean => BUILDER_LIST.some((b) => b.id !== "base44" && on[b.id] === true);

/** What a product copies from its Integration guide for its builder: the prompt or the nodes, and anything else it may copy. */
export interface BuilderPrompt {
  builder: BuiltWithPlatform;
  prompt: string;
  /** Partial, as a server a version behind may know fewer of them than the screen does. */
  more?: Partial<Record<BuilderExtra, string>>;
}

/**
 * The prompt a product's Integration guide gives for its builder. A server one version behind, as during a
 * rollout, answers with Base44's alone, under its older name.
 */
export const builderPromptOf = (guide: { builderPrompt?: BuilderPrompt | null; base44Prompt?: string | null }): BuilderPrompt | null =>
  guide.builderPrompt ?? (guide.base44Prompt ? { builder: "base44", prompt: guide.base44Prompt } : null);

export type { Builder, BuilderExtra, BuilderPromptInput, BuilderWords } from "./types";
