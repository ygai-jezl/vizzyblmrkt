"use client";

import type { ComponentProps } from "react";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { BuilderAiKey, builderKeyName, builderKeyRequest } from "./BuilderAiKey";

export { CopyLine } from "./BuilderAiKey";

/** The steps for a builder's AI key with Base44's entry filled in: its tests hold the shared steps to what Base44 had before (Work task 85). */
export const base44KeyName = (productName: string) => builderKeyName(BASE44_WORDS.ai, productName);

export const base44KeyRequest = (productName: string) => builderKeyRequest("base44", BASE44_WORDS.ai, productName);

export function Base44AiKey(props: Omit<ComponentProps<typeof BuilderAiKey>, "app" | "words">) {
  return <BuilderAiKey app="base44" words={BASE44_WORDS.ai} {...props} />;
}
