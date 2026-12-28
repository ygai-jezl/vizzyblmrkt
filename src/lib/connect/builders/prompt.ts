import { buildBase44Prompt } from "@/lib/connect/base44Prompt";
import { buildLovablePrompt } from "@/lib/connect/lovablePrompt";
import { n8nChangeNodes, n8nEveryoneNodes, n8nPasteText, n8nRemoveNodes, n8nSignUpNodes } from "@/lib/connect/n8nNodes";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import type { BuilderExtra, BuilderPromptInput } from "./types";

/**
 * What a person pastes into their builder (Work task 85): a prompt for its AI chat, or for n8n the nodes
 * themselves. Each builder's own, since each keeps secrets, runs code and knows who is signed in its own
 * way. Server side only, and it never holds a secret: at most the secret's name and the public key id.
 */
const PROMPT: Readonly<Record<BuiltWithPlatform, (input: BuilderPromptInput) => string>> = {
  base44: buildBase44Prompt,
  lovable: buildLovablePrompt,
  n8n: (p) => n8nPasteText(n8nSignUpNodes(p.origin)),
};

/** What else a builder's product may copy, named by its words (BuilderWords.more). An AI's prompt covers all of it itself. */
const MORE: Readonly<Partial<Record<BuiltWithPlatform, (origin: string) => Record<BuilderExtra, string>>>> = {
  n8n: (origin) => ({
    everyone: n8nPasteText(n8nEveryoneNodes(origin)),
    changes: n8nPasteText(n8nChangeNodes(origin)),
    remove: n8nPasteText(n8nRemoveNodes(origin)),
  }),
};

export function buildBuilderPrompt(id: BuiltWithPlatform, input: BuilderPromptInput): string {
  return PROMPT[id](input);
}

export function builderExtras(id: BuiltWithPlatform, origin: string): Record<BuilderExtra, string> | null {
  return MORE[id]?.(origin) ?? null;
}
