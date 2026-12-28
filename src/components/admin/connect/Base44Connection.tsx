"use client";

import type { ComponentProps } from "react";
import { BUILDERS } from "@/lib/connect/builders";
import type { PublicConnection } from "./api";
import { BuilderConnection, secretStatus } from "./BuilderConnection";

export { whenText } from "./BuilderConnection";

/** The product's panel with Base44's entry filled in, as in Base44Steps.tsx. */
export function Base44Connection(props: Omit<ComponentProps<typeof BuilderConnection>, "builder">) {
  return <BuilderConnection builder={BUILDERS.base44} {...props} />;
}

export const appSecretStatus = (health: PublicConnection["health"] | null | undefined) => secretStatus(BUILDERS.base44, health);
