/**
 * grant-feature.ts: give one brand a feature this copy keeps for granted brands, or take it
 * away (GRANTED_ONLY_FEATURES; see src/lib/plans/brandAccess.ts). Until billing sets them, this
 * is how a managed copy decides which brands get a costly feature such as edit_vizzy_learning.
 *
 * DRY RUN by default: it says what the brand has and what would change. Pass --apply to write.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/grant-feature.ts --tenant <tenantId> --feature edit_vizzy_learning
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/grant-feature.ts --tenant <tenantId> --feature edit_vizzy_learning --apply
 * Optional:  --remove  (take the feature away)
 *
 * A brand's monthly cap (src/lib/plans/limits.ts), for a feature that has one (next_up,
 * competitor_articles, publisher_articles). It says the cap in force and where it comes from;
 * --apply writes:
 *
 *   ... scripts/grant-feature.ts --tenant <tenantId> --feature next_up --limit 150
 *   ... scripts/grant-feature.ts --tenant <tenantId> --feature next_up --limit default   (the copy's cap again)
 *
 * A paid resource every brand uses (web searches for research) is never granted, only capped:
 *
 *   ... scripts/grant-feature.ts --tenant <tenantId> --feature web_searches --limit 2000
 *
 * How many competitors or publishers (PUBLISHERS_ENABLED) a brand may watch at once (0 to 10),
 * over its plan's number (WATCH_LIMITS_ENABLED) or the most any brand may watch:
 *
 *   ... scripts/grant-feature.ts --tenant <tenantId> --feature competitors_watched --limit 5
 *   ... scripts/grant-feature.ts --tenant <tenantId> --feature publishers_watched --limit 3
 *   ... scripts/grant-feature.ts --tenant <tenantId> --feature competitors_watched --limit default   (no limit of its own)
 *
 * Auth = Application Default Credentials (`gcloud auth application-default login`).
 */

// Never touch a local emulator (a dev shell may export these).
delete process.env.FIRESTORE_EMULATOR_HOST;
delete process.env.FIREBASE_AUTH_EMULATOR_HOST;

import { getTenantById } from "@/lib/tenant";
import { setTenantFeatureGrant, setTenantFeatureLimit } from "@/lib/tenant/control";
import { METERED_FEATURES, type MeteredFeature } from "@/lib/plans/brandAccess";
import {
  LIMITED_FEATURES,
  LIMITED_RESOURCES,
  MAX_WATCHED,
  WATCHED_KEYS,
  isCapKey,
  isLimitedResource,
  isWatchedKey,
  monthlyLimitOf,
  parseLimitArg,
  parseWatchedLimitArg,
  watchListOf,
  watchedLimit,
} from "@/lib/plans/limits";

const APPLY = process.argv.includes("--apply");
const REMOVE = process.argv.includes("--remove");

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  const tenantId = flag("tenant");
  const feature = flag("feature");
  if (!project || !tenantId || !feature) {
    console.error("Set GOOGLE_CLOUD_PROJECT, and pass --tenant <tenantId> --feature <feature>.");
    process.exit(1);
  }
  // How many a brand may watch: only ever a number of its own, never granted.
  if (isWatchedKey(feature)) {
    const list = watchListOf(feature);
    const limitRaw = flag("limit");
    if (limitRaw === undefined) {
      console.error(`"${feature}" is how many ${list} a brand may watch: set it with --limit 0 to ${MAX_WATCHED[list]}, or --limit default.`);
      process.exit(1);
    }
    const wanted = parseWatchedLimitArg(limitRaw, list);
    if (wanted === "invalid") {
      console.error(`--limit for ${feature} takes a whole number from 0 to ${MAX_WATCHED[list]}, or "default".`);
      process.exit(1);
    }
    const tenant = await getTenantById(tenantId);
    if (!tenant) {
      console.error(`No brand "${tenantId}" in ${project}.`);
      process.exit(1);
    }
    // Worked out with this shell's PLANS_ENABLED and WATCH_LIMITS_ENABLED: export the deployment's own first.
    const now = watchedLimit(tenant, list);
    const where = now.from === "brand" ? "brand's own limit" : now.from === "plan" ? "plan's limit" : "most any brand may watch";
    console.log(`[grant-feature] project=${project} brand=${tenantId} ${feature} now: ${now.limit} (from the ${where})`);
    const own = tenant.featureLimits?.[feature];
    if ((wanted === null && own === undefined) || wanted === own) {
      console.log("[grant-feature] nothing to change");
      return;
    }
    if (!APPLY) {
      console.log(`[grant-feature] would ${wanted === null ? "remove the brand's own limit" : `set the brand's own limit to ${wanted}`} (dry run: pass --apply to write). Competitors already watched are kept either way.`);
      return;
    }
    const after = await setTenantFeatureLimit(tenantId, feature, wanted);
    console.log(`[grant-feature] done: the brand's own limits are now ${JSON.stringify(after ?? {})}`);
    return;
  }
  // A paid resource (web searches for research) is never granted, only capped.
  const resource = isLimitedResource(feature);
  if (resource && flag("limit") === undefined) {
    console.error(`"${feature}" is a paid resource every brand uses: it can't be granted or taken away, only capped with --limit.`);
    process.exit(1);
  }
  if (!resource && !(METERED_FEATURES as readonly string[]).includes(feature)) {
    console.error(`Unknown feature "${feature}". Features: ${METERED_FEATURES.join(", ")}. Resources: ${LIMITED_RESOURCES.join(", ")}. Watch limits: ${Object.values(WATCHED_KEYS).join(", ")}.`);
    process.exit(1);
  }
  const tenant = await getTenantById(tenantId);
  if (!tenant) {
    console.error(`No brand "${tenantId}" in ${project}.`);
    process.exit(1);
  }
  const limitArg = flag("limit");
  if (limitArg !== undefined) {
    if (!isCapKey(feature)) {
      console.error(`"${feature}" has no monthly cap. Features with one: ${LIMITED_FEATURES.join(", ")}; resources: ${LIMITED_RESOURCES.join(", ")}.`);
      process.exit(1);
    }
    const wanted = parseLimitArg(limitArg);
    if (wanted === "invalid") {
      console.error(`--limit takes a whole number from 0 to 100000, or "default".`);
      process.exit(1);
    }
    const now = monthlyLimitOf(tenant, feature);
    console.log(`[grant-feature] project=${project} brand=${tenantId} feature=${feature} cap now: ${now.limit} a month (from the ${now.from === "brand" ? "brand's own cap" : now.from === "plan" ? "plan's cap" : now.from === "copy" ? "copy's setting" : "default"})`);
    const own = tenant.featureLimits?.[feature];
    if ((wanted === null && own === undefined) || wanted === own) {
      console.log("[grant-feature] nothing to change");
      return;
    }
    if (!APPLY) {
      console.log(`[grant-feature] would set ${wanted === null ? "the copy's cap again" : `the brand's own cap to ${wanted} a month`} (dry run: pass --apply to write)`);
      return;
    }
    const after = await setTenantFeatureLimit(tenantId, feature, wanted);
    console.log(`[grant-feature] done: the brand's own caps are now ${JSON.stringify(after ?? {})}`);
    return;
  }
  const has = tenant.grantedFeatures?.includes(feature as MeteredFeature) ?? false;
  console.log(`[grant-feature] project=${project} brand=${tenantId} feature=${feature} has it now: ${has ? "yes" : "no"}`);
  if (has === !REMOVE) {
    console.log("[grant-feature] nothing to change");
    return;
  }
  if (!APPLY) {
    console.log(`[grant-feature] would ${REMOVE ? "take it away" : "grant it"} (dry run: pass --apply to write)`);
    return;
  }
  const after = await setTenantFeatureGrant(tenantId, feature, !REMOVE);
  console.log(`[grant-feature] done: the brand's granted features are now [${(after ?? []).join(", ")}]`);
}

main().catch((err) => {
  console.error("[grant-feature] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
