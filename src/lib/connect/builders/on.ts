import { BUILT_WITH_PLATFORMS, type BuiltWithPlatform } from "@/lib/types/productConnection";
import { isBase44ConnectEnabled, isLovableConnectEnabled, isN8nConnectEnabled } from "@/lib/connect/flags";
import { builderOf, BUILDERS, type Builder, type BuilderFlags } from "./index";

/**
 * Which app builders are on, each by its own switch (Work task 85). Read on the server only: a screen
 * is told (`BuilderFlags`), so a page never guesses from what it was built with.
 */
const SWITCH: Readonly<Record<BuiltWithPlatform, () => boolean>> = { base44: isBase44ConnectEnabled, lovable: isLovableConnectEnabled, n8n: isN8nConnectEnabled };

export function isBuilderOn(id: BuiltWithPlatform): boolean {
  return SWITCH[id]();
}

/** The builders whose switch is on, in the order the screens list them. */
export function buildersOn(): BuiltWithPlatform[] {
  return BUILT_WITH_PLATFORMS.filter(isBuilderOn);
}

/** The hosts apps built with a builder that is on show on, such as base44.app. */
export function appHostsOn(): string[] {
  return buildersOn().flatMap((id) => BUILDERS[id].appHost ?? []);
}

/** Every builder with whether it is on, for a screen. */
export function builderFlags(): Required<BuilderFlags> {
  return Object.fromEntries(BUILT_WITH_PLATFORMS.map((id) => [id, isBuilderOn(id)])) as Required<BuilderFlags>;
}

/** The builder a product is built with, while that builder's switch is on; null for any other product. */
export function builderFor(builtWith: { platform: string } | null | undefined): Builder | null {
  const builder = builderOf(builtWith?.platform);
  return builder && isBuilderOn(builder.id) ? builder : null;
}
