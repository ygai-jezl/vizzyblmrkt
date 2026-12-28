import { BUILT_WITH_PLATFORMS, type BuiltWithPlatform } from "@/lib/types/productConnection";
import { BASE44 } from "./base44";
import { LOVABLE } from "./lovable";
import type { Builder } from "./types";

/**
 * Every app builder YouGrow knows, one entry each (Work task 85). The screens, the wrong secret note,
 * the Integration guide and Home ask this list, so adding a builder is adding its entry here, its
 * switch in ./on.ts and its prompt in ./prompt.ts, not finding each place that names one.
 *
 * Plain data: a screen may import it. Which builders are on is the server's to say (./on.ts).
 */
export const BUILDERS: Readonly<Record<BuiltWithPlatform, Builder>> = { base44: BASE44, lovable: LOVABLE };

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

export type { Builder, BuilderPromptInput, BuilderWords } from "./types";
