import { buildBase44Prompt } from "@/lib/connect/base44Prompt";
import { buildLovablePrompt } from "@/lib/connect/lovablePrompt";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import type { BuilderPromptInput } from "./types";

/**
 * The prompt a person pastes into their builder's AI chat (Work task 85): each builder's own, since
 * each keeps secrets, runs code and knows who is signed in its own way. Server side only, and it never
 * holds a secret: only the secret's name and the public key id.
 */
const PROMPT: Readonly<Record<BuiltWithPlatform, (input: BuilderPromptInput) => string>> = { base44: buildBase44Prompt, lovable: buildLovablePrompt };

export function buildBuilderPrompt(id: BuiltWithPlatform, input: BuilderPromptInput): string {
  return PROMPT[id](input);
}
