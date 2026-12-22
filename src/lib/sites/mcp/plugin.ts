import { sourceRepoUrl } from "@/lib/developers/flags";
import type { PluginRepo } from "@/lib/work/keys/screenWords";

/**
 * Where this copy's YouGrow plugin for Antigravity installs from (slice 4): the `plugins/yougrow`
 * folder of the repo this copy is built from, or SITES_PLUGIN_SOURCE when a deployment keeps the
 * plugin in a repository of its own. It goes into a line people run in a terminal, so only a plain
 * https address with no spaces, quotes or shell signs is used; anything else falls back.
 */

const PLAIN_HTTPS = /^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~%-]+)*\/?$/;

/** The plugin's folder in the open source repo, when this copy's own address can't be used. */
const UPSTREAM_PLUGIN = "https://github.com/ygai-jezl/vizzyblmrkt/tree/main/plugins/yougrow";

/** The folder's address in the source repo, used when no source of its own is set. */
export function defaultPluginSource(): string {
  const repo = sourceRepoUrl();
  const folder = `${repo}/tree/main/plugins/yougrow`;
  return PLAIN_HTTPS.test(folder) ? folder : UPSTREAM_PLUGIN;
}


/** What `agy plugin install` takes for this copy. */
export function pluginSource(): string {
  const own = process.env.SITES_PLUGIN_SOURCE?.trim().replace(/\/+$/, "");
  return own && PLAIN_HTTPS.test(own) ? own : defaultPluginSource();
}

/**
 * A GitHub repo, or a folder on its main branch, as Claude Code, VS Code and Grok Build take it
 * (website builder 8): Claude Code and VS Code add the repo's marketplace, Grok Build's lines clone
 * the folder. Null for anything else, such as another host, another branch or a `..` in the path.
 */
const GITHUB_SOURCE = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*?)(?:\.git)?(?:\/tree\/main((?:\/[A-Za-z0-9._-]+)+))?\/?$/;

export function pluginRepoOf(source: string): PluginRepo | null {
  const m = GITHUB_SOURCE.exec(source.trim());
  if (!m) return null;
  const folder = (m[3] ?? "").replace(/^\//, "");
  if (folder.split("/").some((part) => part === "." || part === "..")) return null;
  const slug = `${m[1]}/${m[2]}`;
  return { slug, url: `https://github.com/${slug}`, folder };
}

/**
 * Where Claude Code, VS Code and Grok Build take this copy's YouGrow plugin from: the repo of
 * pluginSource() when it is on GitHub's main branch, else the open source repo. Its marketplace
 * files sit at the repo's root and list the plugin's folder.
 */
export function pluginRepo(): PluginRepo {
  return pluginRepoOf(pluginSource()) ?? pluginRepoOf(defaultPluginSource()) ?? pluginRepoOf(UPSTREAM_PLUGIN)!;
}
