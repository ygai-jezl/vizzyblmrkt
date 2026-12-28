import { BASE44_APP_ID_RE, type BuiltWith, type BuiltWithPlatform } from "@/lib/types/productConnection";
import { BUILDER_LIST } from "./builders";
import { BASE44 } from "./builders/base44";

/**
 * Which app builder a connected product is built with (Work tasks 34 and 85): one of the list in
 * ./builders, or nothing. It decides which way Connect a product and Home set the product up: a
 * builder's app is wired by the builder's own AI from our prompt, not by a developer in a repo.
 *
 * Recognised three ways, each a fact rather than a taste (its line in src/lib/loops/registry.ts is
 * `built_with`):
 *
 * - `address`: the app's address is on its builder's own host, such as base44.app, where every app
 *   gets its own subdomain. The public suffix list already treats each one as its own site, so
 *   `fernhill.base44.app` and `other.base44.app` are two brands' apps, never one.
 * - `chosen`: the person picked the builder in Connect a product.
 * - `base44`: Base44 named the app when its AI called YouGrow's tools (route 2, a later piece).
 *
 * Nothing here reads a page. Pure, so the wizard, Home and the tests share it.
 */

export { BASE44_APP_ID_RE, BUILT_WITH_BY, BUILT_WITH_PLATFORMS, BuiltWithSchema, type BuiltWith, type BuiltWithBy, type BuiltWithPlatform } from "@/lib/types/productConnection";

/** The host every Base44 app gets a subdomain of. */
export const BASE44_APP_HOST = BASE44.appHost;

/** A Base44 app id, lower-cased, or null when the value isn't one. Never throws. */
export function base44AppId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return BASE44_APP_ID_RE.test(v) ? v : null;
}

/**
 * The host of an address a person typed (with or without https://), lower-case, without a trailing
 * dot; null when it names no host or isn't http(s).
 */
function hostOf(address: string): string | null {
  const raw = address.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  return host || null;
}

/**
 * Which builder an address says made the app, or null: exactly one label in front of the builder's own
 * host, such as fernhill.base44.app. The host itself, deeper names and look-alikes (notbase44.app,
 * base44.app.example.test) are not.
 */
export function builderOfAddress(address: string | null | undefined): BuiltWithPlatform | null {
  const host = address ? hostOf(address) : null;
  const builder = host ? BUILDER_LIST.find((b) => host.endsWith(`.${b.appHost}`)) : undefined;
  if (!host || !builder) return null;
  const label = host.slice(0, -(builder.appHost.length + 1));
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) ? builder.id : null;
}

/** Whether an address is a Base44 app's own (builderOfAddress). */
export function isBase44AppAddress(address: string | null | undefined): boolean {
  return builderOfAddress(address) === "base44";
}

/** What an address says about the builder: its name by its host, or nothing. */
export function builtWithFromAddress(address: string | null | undefined, at: string): BuiltWith | null {
  const platform = builderOfAddress(address);
  return platform ? { platform, appId: null, by: "address", at } : null;
}
