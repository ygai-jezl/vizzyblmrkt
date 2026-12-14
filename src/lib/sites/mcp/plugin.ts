import { sourceRepoUrl } from "@/lib/developers/flags";

/**
 * Where this copy's YouGrow plugin for Antigravity installs from (slice 4): the `plugins/yougrow`
 * folder of the repo this copy is built from, or SITES_PLUGIN_SOURCE when a deployment keeps the
 * plugin in a repository of its own. It goes into a line people run in a terminal, so only a plain
 * https address with no spaces, quotes or shell signs is used; anything else falls back.
 */

const PLAIN_HTTPS = /^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~%-]+)*\/?$/;

/** The folder's address in the source repo, used when no source of its own is set. */
export function defaultPluginSource(): string {
  const repo = sourceRepoUrl();
  const folder = `${repo}/tree/main/plugins/yougrow`;
  return PLAIN_HTTPS.test(folder) ? folder : "https://github.com/ygai-jezl/vizzyblmrkt/tree/main/plugins/yougrow";
}

/** What `agy plugin install` takes for this copy. */
export function pluginSource(): string {
  const own = process.env.SITES_PLUGIN_SOURCE?.trim().replace(/\/+$/, "");
  return own && PLAIN_HTTPS.test(own) ? own : defaultPluginSource();
}
