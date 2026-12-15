import { BASE44_APP_ID_RE, type BuiltWith } from "@/lib/types/productConnection";

/**
 * Which app builder a connected product is built with (Work task 34, BASE44_CONNECT_ENABLED). Today
 * that is Base44 or nothing. It decides which way Connect a product and Home set the product up:
 * a Base44 app is wired by Base44's own AI from our prompt, not by a developer in a repo.
 *
 * Recognised three ways, each a fact rather than a taste (its line in src/lib/loops/registry.ts is
 * `built_with`):
 *
 * - `address`: the app's address is on base44.app, where every Base44 app gets its own subdomain.
 *   The public suffix list already treats each one as its own site, so `fernhill.base44.app` and
 *   `other.base44.app` are two brands' apps, never one.
 * - `chosen`: the person picked Built with Base44 in Connect a product.
 * - `base44`: Base44 named the app when its AI called YouGrow's tools (route 2, a later piece).
 *
 * Nothing here reads a page. Pure, so the wizard, Home and the tests share it.
 */

export { BASE44_APP_ID_RE, BUILT_WITH_BY, BUILT_WITH_PLATFORMS, BuiltWithSchema, type BuiltWith, type BuiltWithBy, type BuiltWithPlatform } from "@/lib/types/productConnection";

/** The host every Base44 app gets a subdomain of. */
export const BASE44_APP_HOST = "base44.app";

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
 * Whether an address is a Base44 app's own: exactly one label in front of base44.app, such as
 * fernhill.base44.app. base44.app itself, deeper names and look-alikes (notbase44.app,
 * base44.app.example.test) are not.
 */
export function isBase44AppAddress(address: string | null | undefined): boolean {
  if (!address) return false;
  const host = hostOf(address);
  if (!host || !host.endsWith(`.${BASE44_APP_HOST}`)) return false;
  const label = host.slice(0, -(BASE44_APP_HOST.length + 1));
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label);
}

/** What an address says about the builder: Base44 by its address, or nothing. */
export function builtWithFromAddress(address: string | null | undefined, at: string): BuiltWith | null {
  return isBase44AppAddress(address) ? { platform: "base44", appId: null, by: "address", at } : null;
}
