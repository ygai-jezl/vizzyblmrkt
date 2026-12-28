"use client";

import type { ComponentProps } from "react";
import { BUILDERS } from "@/lib/connect/builders";
import { BuilderStatus } from "./BuilderStatus";

/** The live check with Base44's entry filled in, as in Base44Steps.tsx. */
export function Base44Status(props: Omit<ComponentProps<typeof BuilderStatus>, "builder">) {
  return <BuilderStatus builder={BUILDERS.base44} {...props} />;
}
