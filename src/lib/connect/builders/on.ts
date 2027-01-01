import { BUILT_WITH_PLATFORMS, type BuiltWithPlatform } from "@/lib/types/productConnection";
import { isBase44ConnectEnabled, isBase44McpEnabled, isLovableConnectEnabled, isLovableMcpEnabled, isN8nConnectEnabled } from "@/lib/connect/flags";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import { isBuilderKeyApp, type BuilderKeyApp, type BuilderOff, type WorkKey } from "@/lib/work/keys/types";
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

/** The builders whose own AI YouGrow works inside, each by its own switch and with a key made for it. */
const AI_SWITCH: Readonly<Partial<Record<BuiltWithPlatform, () => boolean>> & Record<BuilderKeyApp, () => boolean>> = { base44: isBase44McpEnabled, lovable: isLovableMcpEnabled };

/** Whether any builder's AI may propose a product's steps here, by the switches alone. */
export const isAnyBuilderAiOn = (): boolean => Object.values(AI_SWITCH).some((on) => on());

/** Whether a builder's AI may have the Products tools here: its switch, and the product connections they read. */
export function isBuilderAiOn(id: BuiltWithPlatform): boolean {
  return AI_SWITCH[id]?.() === true && isLifecycleEnabled();
}

/**
 * Why a key made for an app builder has no tools now, or null for one that does and for every other key:
 * turning a builder's AI off stops all its keys at once.
 */
export function builderKeyOff(key: Pick<WorkKey, "app">): BuilderOff | null {
  return isBuilderKeyApp(key.app) && !AI_SWITCH[key.app]() ? `${key.app}_off` : null;
}

/**
 * The builder whose AI a call comes from, while YouGrow works inside it: the one its key was made for, or
 * the one its app signed in from (WorkKey.signIn.builder). Null for every other key and app.
 */
export function aiBuilderOf(key: Pick<WorkKey, "app" | "signIn">): Builder | null {
  const builder = builderOf(key.signIn ? key.signIn.builder : key.app);
  return builder && isBuilderAiOn(builder.id) ? builder : null;
}
