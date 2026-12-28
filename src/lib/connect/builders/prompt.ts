import { buildBase44Prompt } from "@/lib/connect/base44Prompt";
import { buildLovablePrompt } from "@/lib/connect/lovablePrompt";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import type { BuilderExtra, BuilderPromptInput } from "./types";

/**
 * What a person pastes into their builder (Work task 85), such as a prompt for its AI chat. Each builder's
 * own, since each keeps secrets, runs code and knows who is signed in its own way. Server side only, and it
 * never holds a secret: at most the secret's name and the public key id.
 */
const PROMPT: Readonly<Record<BuiltWithPlatform, (input: BuilderPromptInput) => string>> = {
  base44: buildBase44Prompt,
  lovable: buildLovablePrompt,
};

/** What else a builder's product may copy, named by its words (BuilderWords.more). An AI's prompt covers both itself. */
const MORE: Readonly<Partial<Record<BuiltWithPlatform, (origin: string) => Record<BuilderExtra, string>>>> = {};

export function buildBuilderPrompt(id: BuiltWithPlatform, input: BuilderPromptInput): string {
  return PROMPT[id](input);
}

export function builderExtras(id: BuiltWithPlatform, origin: string): Record<BuilderExtra, string> | null {
  return MORE[id]?.(origin) ?? null;
}
