import { version } from "react";

/**
 * The `inert` attribute, as the React drawing it wants it: the app's pages run on Next's React 19,
 * which takes `true` (an empty string there means off), while React 18 (the unit tests) only knows
 * it as an unknown attribute and needs an empty string. Spread it onto the element.
 */
export const INERT: Record<string, unknown> = Number.parseInt(version, 10) >= 19 ? { inert: true } : { inert: "" };
