"use client";

import type { ComponentProps } from "react";
import { BUILDERS } from "@/lib/connect/builders";
import { aiAnchor, BuilderSecretStep, BuilderSteps, BuilderWhatsNext } from "./BuilderSteps";

export { MASKED_SECRET } from "./BuilderSteps";

/** The builder steps with Base44's entry filled in: its tests hold the shared steps to what Base44 had before (Work task 85). */
export const BASE44_AI_ANCHOR = aiAnchor(BUILDERS.base44);

export function Base44Steps(props: Omit<ComponentProps<typeof BuilderSteps>, "builder">) {
  return <BuilderSteps builder={BUILDERS.base44} {...props} />;
}

/** Base44 has a name for its secret, so its step never shows the key id. */
export function Base44SecretStep(props: Omit<ComponentProps<typeof BuilderSecretStep>, "builder" | "keyId">) {
  return <BuilderSecretStep builder={BUILDERS.base44} keyId="" {...props} />;
}

export function Base44WhatsNext(props: Omit<ComponentProps<typeof BuilderWhatsNext>, "builder">) {
  return <BuilderWhatsNext builder={BUILDERS.base44} {...props} />;
}
