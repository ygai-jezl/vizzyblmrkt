/**
 * What hosting pages needs on Google Cloud (Work task 28), as a list: each thing, how to see whether
 * it is there, and the gcloud command that makes it. setup.mjs and `npm run selfhost` (addon:sites-hosting)
 * both work from this list, so a dry run prints exactly what a real run does. Nothing here runs anything.
 *
 *   visitor > one internet address > load balancer (certificate, request limit) > the pages server > live files
 *
 * The app isn't behind this balancer, and the pages server can't reach anything of the app's but the
 * bucket of live files.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runtimeServiceAccount, storageLocationFor } from "../../scripts/selfhost/spec.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const SERVER_FOLDER = join(HERE, "..", "..", "workers", "pages-server");

/** Everything made here is called this, or starts with it, so it is easy to see and to remove. */
export const NAME = "yougrow-pages";

/** How often one internet address may ask before it is told to wait: a busy office is well under it. */
export const REQUESTS_A_MINUTE = 1200;
/** The most copies of the server that run at once, so a flood of visits can't start more without end. What visitors download is billed all the same. */
export const MOST_COPIES = 10;

const APIS = ["run.googleapis.com", "cloudbuild.googleapis.com", "artifactregistry.googleapis.com", "compute.googleapis.com", "certificatemanager.googleapis.com"];
const LIMIT_RULE = 1000;
const DEFAULT_RULE = 2147483647;

/** The drafts' buckets, one a region, beside that region's own database. Must match src/lib/tenant/builtPageStore.ts. */
export const DRAFT_BUCKETS = [
  { region: "us", env: "SITES_DRAFT_BUCKET_US", database: "(default)" },
  { region: "eu", env: "SITES_DRAFT_BUCKET_EU", database: "signups-eu" },
  { region: "asia", env: "SITES_DRAFT_BUCKET_ASIA", database: "signups-asia" },
];
export const draftBucketName = (project, region) => `${project}-yougrow-sites-${region}`;
export const liveBucketName = (project) => `${project}-yougrow-live-pages`;
export const serverAccount = (project) => `${NAME}@${project}.iam.gserviceaccount.com`;

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}$/;

/**
 * @typedef {object} Settings
 * @property {string} project
 * @property {string} region Where the pages server and its live files are.
 * @property {string} pagesHost What each brand's name goes in front of, such as pages.example.com.
 * @property {string} appOrigin The app's own address.
 * @property {string} appAccount The app's own identity, which puts the files there.
 * @property {string} oldCookieDomain "" or a domain whose old analytics cookies the server clears.
 * @property {{ env: string, name: string, location: string }[]} drafts
 */

/** Why a pages host won't do, or "" when it will. */
export function pagesHostProblem(value, appOrigin = "") {
  const host = String(value ?? "").trim().toLowerCase();
  if (!HOST.test(host) || host.length > 200) return `"${value ?? ""}" isn't a host (it looks like pages.example.com, with no https:// and no path)`;
  if (host.split(".").length < 3) return `use a name under your domain, such as pages.${host}, so brands' pages never share an address with your own site`;
  let app = "";
  try {
    app = new URL(appOrigin).hostname;
  } catch {
    // No app address given, or not one: the caller checks that.
  }
  if (app && (app === host || app.endsWith(`.${host}`))) return `the app itself is at ${app}, so pick another name: a brand's page must never have an address of the app's`;
  return "";
}

/**
 * @param {{ project: string, region: string, pagesHost: string, appOrigin: string, appAccount?: string, oldCookieDomain?: string, databases?: Record<string, string> }} given
 * databases: each database that exists, with its place, so a region with no database gets no bucket.
 * @returns {Settings}
 */
export function settingsFor(given) {
  return {
    project: given.project,
    region: given.region,
    pagesHost: given.pagesHost.trim().toLowerCase(),
    appOrigin: given.appOrigin.replace(/\/+$/, ""),
    appAccount: given.appAccount || runtimeServiceAccount(given.project),
    oldCookieDomain: (given.oldCookieDomain ?? "").trim().toLowerCase(),
    drafts: DRAFT_BUCKETS.filter((b) => given.databases?.[b.database]).map((b) => ({ env: b.env, name: draftBucketName(given.project, b.region), location: storageLocationFor(given.databases[b.database]) })),
  };
}

/** The server's image, named by what is in its folder: the same code is never built twice. */
export function imageOf(s, folder = SERVER_FOLDER) {
  const files = /** @type {string[]} */ ([]);
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      if (e.isDirectory()) walk(join(dir, e.name));
      else files.push(join(dir, e.name));
    }
  };
  walk(folder);
  const hash = createHash("sha256");
  for (const f of files.sort()) hash.update(relative(folder, f)).update("\0").update(readFileSync(f)).update("\0");
  return `${s.region}-docker.pkg.dev/${s.project}/${NAME}/server:${hash.digest("hex").slice(0, 16)}`;
}

/**
 * @typedef {object} Step
 * @property {string} what In a few plain words.
 * @property {string[]} [read] The gcloud read that shows it. Without one the step runs every time.
 * @property {(data: any) => boolean | string} [has] Whether what it read is right. Words are a reason to stop.
 * @property {string[][] | ((data: any) => string[][])} run The gcloud commands that make it.
 * @property {string} [hint] What to try when it fails for a reason seen before.
 * @property {boolean} [patient] Google can take a moment to know something made just before: try again.
 */

const holds = (/** @type {any} */ policy, /** @type {string} */ role, /** @type {string} */ member) => (policy?.bindings ?? []).some((/** @type {any} */ b) => b.role === role && (b.members ?? []).includes(member));
const last = (/** @type {unknown} */ url) => String(url ?? "").split("/").at(-1);

/** @returns {Step[]} */
function bucketSteps(uri, location, who, what) {
  return [
    { what, read: ["storage", "buckets", "describe", uri], run: [["storage", "buckets", "create", uri, `--location=${location}`, "--uniform-bucket-level-access", "--public-access-prevention"]] },
    { what: `${uri}: private, and a deleted file is gone at once`, run: [["storage", "buckets", "update", uri, "--uniform-bucket-level-access", "--public-access-prevention", "--clear-soft-delete"]] },
    ...who.map(([account, role, why]) => ({
      what: `${uri}: ${why}`,
      read: ["storage", "buckets", "get-iam-policy", uri],
      has: (/** @type {any} */ p) => holds(p, role, `serviceAccount:${account}`),
      run: [["storage", "buckets", "add-iam-policy-binding", uri, `--member=serviceAccount:${account}`, `--role=${role}`]],
      patient: true,
    })),
  ];
}

/** The region of the pages server visitors are sent to, or "" while there is none behind the balancer. */
export function backendRegion(/** @type {any} */ backend) {
  const way = (backend?.backends ?? []).find((/** @type {any} */ x) => last(x.group) === `${NAME}-neg`);
  return /\/regions\/([^/]+)\//.exec(way?.group ?? "")?.[1] ?? "";
}

/**
 * Everything, in the order it has to be made. The address starts answering with the last two steps,
 * when the request limit and the certificate are already in front of the server.
 * @param {Settings} s
 * @returns {Step[]}
 */
export function upSteps(s) {
  const image = imageOf(s);
  const server = serverAccount(s.project);
  const wildcard = `*.${s.pagesHost}`;
  const env = [`SITES_PAGES_HOST=${s.pagesHost}`, `PAGES_APP_ORIGIN=${s.appOrigin}`, `SITES_LIVE_BUCKET=${liveBucketName(s.project)}`, ...(s.oldCookieDomain ? [`OLD_ANALYTICS_COOKIE_DOMAIN=${s.oldCookieDomain}`] : [])].join(",");
  const rule = (/** @type {any} */ policy, /** @type {number} */ priority) => (policy?.rules ?? []).find((/** @type {any} */ r) => Number(r.priority) === priority);
  const limit = [`--security-policy=${NAME}-limit`, "--action=throttle", `--rate-limit-threshold-count=${REQUESTS_A_MINUTE}`, "--rate-limit-threshold-interval-sec=60", "--conform-action=allow", "--exceed-action=deny-429", "--enforce-on-key=IP", "--src-ip-ranges=*"];
  const policy = ["compute", "security-policies", "describe", `${NAME}-limit`, "--global"];
  return [
    { what: "The Google services it uses are on", read: ["services", "list", "--enabled"], has: (list) => APIS.every((api) => (list ?? []).some((/** @type {any} */ x) => x?.config?.name === api)), run: [["services", "enable", ...APIS]] },
    // Before anything a page that is live depends on: another name would take every address down.
    {
      what: `The proof that ${s.pagesHost} is yours, as a DNS record to add`,
      read: ["certificate-manager", "dns-authorizations", "describe", `${NAME}-auth`],
      has: (a) => !a?.domain || a.domain === s.pagesHost || `Hosting is set up for ${a.domain}, not ${s.pagesHost}. Nothing changed. To move it, take it down first, then set it up again.`,
      run: [["certificate-manager", "dns-authorizations", "create", `${NAME}-auth`, `--domain=${s.pagesHost}`]],
    },
    { what: "An identity of its own for the pages server, which may do nothing yet", read: ["iam", "service-accounts", "describe", server], run: [["iam", "service-accounts", "create", NAME, "--display-name=YouGrow pages server"]] },

    ...bucketSteps(`gs://${liveBucketName(s.project)}`, s.region, [
      [s.appAccount, "roles/storage.objectUser", "the app may put files there and take them away"],
      [server, "roles/storage.objectViewer", "the pages server may read them, and nothing else"],
    ], "A private bucket for the files of pages that are live"),
    ...s.drafts.flatMap((d) => bucketSteps(`gs://${d.name}`, d.location, [[s.appAccount, "roles/storage.objectUser", "the app may keep drafts there"]], `A private bucket for drafts, in ${d.location}, where the pages server can't look`)),

    { what: "A place for the pages server's image", read: ["artifacts", "repositories", "describe", NAME, `--location=${s.region}`], run: [["artifacts", "repositories", "create", NAME, `--location=${s.region}`, "--repository-format=docker", "--description=YouGrow pages server"]] },
    { what: "The pages server's image, built from workers/pages-server", read: ["artifacts", "docker", "images", "describe", image], run: [["builds", "submit", SERVER_FOLDER, `--tag=${image}`]], hint: "If the build's own account isn't allowed to: give it roles/cloudbuild.builds.builder on the project (the account is named in the build's log)." },
    {
      what: `The pages server: only the balancer can reach it, it stops when nobody visits, and at most ${MOST_COPIES} copies run`,
      run: [["run", "deploy", NAME, `--image=${image}`, `--region=${s.region}`, `--service-account=${server}`, "--ingress=internal-and-cloud-load-balancing", "--no-default-url", "--no-invoker-iam-check", "--min-instances=0", `--max-instances=${MOST_COPIES}`, "--concurrency=40", "--cpu=1", "--memory=1Gi", "--timeout=60", `--set-env-vars=${env}`]],
      patient: true,
    },

    { what: "One internet address", read: ["compute", "addresses", "describe", `${NAME}-ip`, "--global"], run: [["compute", "addresses", "create", `${NAME}-ip`, "--global", "--ip-version=IPV4", "--network-tier=PREMIUM"]] },
    {
      what: `One certificate for every address ending in .${s.pagesHost}`,
      read: ["certificate-manager", "certificates", "describe", `${NAME}-cert`],
      has: (c) => !c?.managed?.domains || c.managed.domains.includes(wildcard) || `The certificate is for ${c.managed.domains.join(", ")}, not ${wildcard}. Take hosting down first, then set it up again.`,
      run: [["certificate-manager", "certificates", "create", `${NAME}-cert`, `--domains=${wildcard}`, `--dns-authorizations=${NAME}-auth`]],
    },
    { what: "The list of certificates the balancer uses", read: ["certificate-manager", "maps", "describe", `${NAME}-map`], run: [["certificate-manager", "maps", "create", `${NAME}-map`]] },
    { what: "That certificate's place in the list", read: ["certificate-manager", "maps", "entries", "describe", `${NAME}-entry`, `--map=${NAME}-map`], run: [["certificate-manager", "maps", "entries", "create", `${NAME}-entry`, `--map=${NAME}-map`, `--certificates=${NAME}-cert`, `--hostname=${wildcard}`]] },

    { what: "The way from the balancer to the pages server", read: ["compute", "network-endpoint-groups", "describe", `${NAME}-neg`, `--region=${s.region}`], run: [["compute", "network-endpoint-groups", "create", `${NAME}-neg`, `--region=${s.region}`, "--network-endpoint-type=serverless", `--cloud-run-service=${NAME}`]] },
    { what: "A limit on repeated requests", read: policy, run: [["compute", "security-policies", "create", `${NAME}-limit`, "--global", "--type=CLOUD_ARMOR", "--description=YouGrow pages: how often one internet address may ask"]] },
    // Google's pages disagree on what a new policy does with everyone else, so it is said out loud.
    { what: "It lets everyone in", read: policy, has: (p) => rule(p, DEFAULT_RULE)?.action === "allow", run: [["compute", "security-policies", "rules", "update", String(DEFAULT_RULE), `--security-policy=${NAME}-limit`, "--action=allow"]] },
    {
      what: `It tells one internet address to wait after ${REQUESTS_A_MINUTE} requests in a minute`,
      read: policy,
      has: (p) => {
        const r = rule(p, LIMIT_RULE);
        return r?.action === "throttle" && Number(r.rateLimitOptions?.rateLimitThreshold?.count) === REQUESTS_A_MINUTE && Number(r.rateLimitOptions?.rateLimitThreshold?.intervalSec) === 60;
      },
      run: (p) => [["compute", "security-policies", "rules", rule(p, LIMIT_RULE) ? "update" : "create", String(LIMIT_RULE), ...limit]],
    },
    { what: "The balancer's inside: where it sends every request", read: ["compute", "backend-services", "describe", NAME, "--global"], run: [["compute", "backend-services", "create", NAME, "--global", "--load-balancing-scheme=EXTERNAL_MANAGED"]] },
    { what: "The limit is on it", read: ["compute", "backend-services", "describe", NAME, "--global"], has: (b) => last(b?.securityPolicy) === `${NAME}-limit`, run: [["compute", "backend-services", "update", NAME, "--global", `--security-policy=${NAME}-limit`]] },
    {
      what: "The pages server is behind it",
      read: ["compute", "backend-services", "describe", NAME, "--global"],
      has: (b) => {
        const there = backendRegion(b);
        return Boolean(there) && (there === s.region || `Visitors go to a pages server in ${there}, not ${s.region}. Run this again with --region ${there}.`);
      },
      run: [["compute", "backend-services", "add-backend", NAME, "--global", `--network-endpoint-group=${NAME}-neg`, `--network-endpoint-group-region=${s.region}`]],
    },
    { what: "Every address goes to the pages server, so a new brand changes nothing here", read: ["compute", "url-maps", "describe", NAME, "--global"], run: [["compute", "url-maps", "create", NAME, `--default-service=${NAME}`, "--global"]] },
    { what: "http goes on to https", read: ["compute", "url-maps", "describe", `${NAME}-to-https`, "--global"], run: [["compute", "url-maps", "import", `${NAME}-to-https`, `--source=${join(HERE, "to-https.yaml")}`, "--global"]] },
    { what: "No old, weak encryption (TLS 1.2 or newer)", read: ["compute", "ssl-policies", "describe", `${NAME}-tls`, "--global"], run: [["compute", "ssl-policies", "create", `${NAME}-tls`, "--global", "--profile=MODERN", "--min-tls-version=1.2"]] },
    { what: "The balancer's https side", read: ["compute", "target-https-proxies", "describe", `${NAME}-https`, "--global"], run: [["compute", "target-https-proxies", "create", `${NAME}-https`, "--global", `--url-map=${NAME}`, `--certificate-map=${NAME}-map`, `--ssl-policy=${NAME}-tls`]] },
    { what: "The balancer's http side", read: ["compute", "target-http-proxies", "describe", `${NAME}-http`, "--global"], run: [["compute", "target-http-proxies", "create", `${NAME}-http`, "--global", `--url-map=${NAME}-to-https`]] },
    ...[["https", "443"], ["http", "80"]].map(([side, port]) => ({
      what: `The address answers ${side}`,
      read: ["compute", "forwarding-rules", "describe", `${NAME}-${side}`, "--global"],
      run: [["compute", "forwarding-rules", "create", `${NAME}-${side}`, "--global", "--load-balancing-scheme=EXTERNAL_MANAGED", "--network-tier=PREMIUM", `--address=${NAME}-ip`, `--target-${side}-proxy=${NAME}-${side}`, `--ports=${port}`]],
    })),
  ];
}

/**
 * Taking it down, front door first. The server goes after everything else in its region, since it is
 * what says which region that is when this is run again. The buckets stay: they hold brands' files,
 * and cost next to nothing. Every read is a plain describe, and what isn't there is passed over.
 * @param {{ project: string, region: string }} s
 * @returns {{ what: string, read: string[], run: string[][] }[]}
 */
export function downSteps(s) {
  const each = (/** @type {string} */ what, /** @type {string[]} */ group, /** @type {string} */ name, /** @type {string[]} */ where) => ({ what, read: [...group, "describe", name, ...where], run: [[...group, "delete", name, ...where]] });
  const all = ["--global"];
  const here = [`--region=${s.region}`];
  return [
    each("The address answers https", ["compute", "forwarding-rules"], `${NAME}-https`, all),
    each("The address answers http", ["compute", "forwarding-rules"], `${NAME}-http`, all),
    each("The balancer's https side", ["compute", "target-https-proxies"], `${NAME}-https`, all),
    each("The balancer's http side", ["compute", "target-http-proxies"], `${NAME}-http`, all),
    each("Where every address goes", ["compute", "url-maps"], NAME, all),
    each("http goes on to https", ["compute", "url-maps"], `${NAME}-to-https`, all),
    each("The balancer's inside", ["compute", "backend-services"], NAME, all),
    each("The limit on repeated requests", ["compute", "security-policies"], `${NAME}-limit`, all),
    each("The way to the pages server", ["compute", "network-endpoint-groups"], `${NAME}-neg`, here),
    each("The rule on old encryption", ["compute", "ssl-policies"], `${NAME}-tls`, all),
    each("The pages server's images", ["artifacts", "repositories"], NAME, [`--location=${s.region}`]),
    each("The pages server", ["run", "services"], NAME, here),
    each("Its identity", ["iam", "service-accounts"], serverAccount(s.project), []),
    each("The certificate's place in the list", ["certificate-manager", "maps", "entries"], `${NAME}-entry`, [`--map=${NAME}-map`]),
    each("The list of certificates", ["certificate-manager", "maps"], `${NAME}-map`, []),
    each("The certificate", ["certificate-manager", "certificates"], `${NAME}-cert`, []),
    each("The internet address", ["compute", "addresses"], `${NAME}-ip`, all),
    // Last, since it names the host the DNS check above looks up when this is run again.
    each("The proof the name is yours", ["certificate-manager", "dns-authorizations"], `${NAME}-auth`, []),
  ];
}
