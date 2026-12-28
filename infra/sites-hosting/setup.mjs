#!/usr/bin/env node
/**
 * Set up, check or take down hosting for the pages brands build in their own editor (Work task 28).
 *
 *   node infra/sites-hosting/setup.mjs up     --project <id> --pages-host pages.example.com --app-url https://app.example.com
 *   node infra/sites-hosting/setup.mjs verify --project <id>
 *   node infra/sites-hosting/setup.mjs down   --project <id>
 *
 *   up      makes what is missing and leaves what is there: private buckets, the pages server with
 *           an identity of its own, one internet address, a certificate and a load balancer with a
 *           limit on repeated requests. Then it prints two DNS records for you to add.
 *   verify  only reads: what is there, the certificate, your DNS records, and that the address answers.
 *   down    removes all of it but the buckets. Every hosted page stops opening. It won't start while
 *           your DNS record still points here: whoever got the address next could show pages under
 *           your name. Delete the records first.
 *
 *   --dry-run              prints every command up or down would run, and runs none of them
 *   --region               where the pages server runs (default: where it is now, or us-central1)
 *   --app-account          the app's own identity (default: App Hosting's). Give it each time you run up
 *   --old-cookie-domain    a domain above the pages host that once had Google Analytics cookies for
 *                          every address under it: the pages server clears them. Kept once given
 *   --records-are-gone     with down, when the script can't tell from DNS: you have checked yourself
 *   --yes                  don't ask (coding agents: only after the person agreed)
 *
 * It costs about $25 a month while it is up, plus traffic: the balancer about $18, the limit about $7.
 * `npm run selfhost -- --project <id> --apply addon:sites-hosting` does `up` and the app's settings too.
 * Node built-ins only.
 */

import { randomBytes } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { capture, gcloudJson, reason } from "../../scripts/selfhost/cloud.mjs";
import { createPrompter } from "../../scripts/selfhost/prompt.mjs";
import { DEFAULT_REGION, PROJECT_ID_RE, REGION_RE } from "../../scripts/selfhost/spec.mjs";
import { DRAFT_BUCKETS, NAME, backendRegion, downSteps, draftBucketName, liveBucketName, pagesHostProblem, settingsFor, upSteps } from "./plan.mjs";

/** gcloud's words for "it isn't there", or for a service that isn't on yet, so nothing of it is. */
const MISSING = /not.?found|does not exist|cannot find|unknown service account|\b404\b|has not been used|not enabled|service_disabled/i;
/** What a service that was turned on a moment ago still says, for up to a few minutes. */
const NOT_ON_YET = /has not been used|not enabled|is disabled|service_disabled/i;
const WAITS_MS = [5_000, 10_000, 20_000, 30_000, 60_000];
/** A step that is patient for any other reason tries again after these first ones only. */
const PATIENT_MS = 20_000;

/** Why a gcloud command failed. The load balancer's commands say it on the line after the first. */
function because(result) {
  const line = reason(result);
  if (!line.endsWith(":")) return line;
  const lines = result.stderr.split("\n").map((/** @type {string} */ l) => l.trim());
  const next = lines.slice(lines.findIndex((/** @type {string} */ l) => l.endsWith(line)) + 1).find(Boolean);
  return next ? `${line} ${next.replace(/^- /, "")}` : line;
}

/**
 * What the steps run with. Tests give their own.
 * @typedef {object} Io
 * @property {(line: string) => void} say
 * @property {(args: string[]) => { ok: boolean, data: any, why: string }} read
 * @property {(args: string[]) => { ok: boolean, why: string }} run
 * @property {(ms: number) => Promise<void>} wait
 * @property {{ a: (name: string) => Promise<string[]>, cname: (name: string) => Promise<string[]> }} dns
 * @property {typeof fetch} fetch
 */

/** @returns {Io} */
export function realIo(project, say = (line) => console.log(line)) {
  const resolver = new Resolver({ timeout: 4_000, tries: 2 });
  // Not this computer's own DNS, which can remember a record for hours after it is gone.
  resolver.setServers(["8.8.8.8", "1.1.1.1"]);
  const none = (/** @type {any} */ e) => {
    if (["ENOTFOUND", "ENODATA"].includes(e?.code)) return [];
    throw e;
  };
  return {
    say,
    read(args) {
      const r = gcloudJson([...args, `--project=${project}`]);
      // A list over every region leaves out one that is down, with a warning and no failure.
      if (r.ok && /did not respond|failed to list/i.test(r.result.stderr)) return { ok: false, data: null, why: "a Google region didn't answer, so the list may not be whole. Try again later." };
      return { ok: r.ok, data: Array.isArray(r.data) && args.includes("describe") ? r.data[0] : r.data, why: r.ok ? "" : because(r.result) };
    },
    run(args) {
      const r = capture("gcloud", [...args, `--project=${project}`, "--quiet"], { timeoutMs: 900_000 });
      return { ok: r.ok, why: r.ok ? "" : because(r) };
    },
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    dns: { a: (name) => resolver.resolve4(name).catch(none), cname: (name) => resolver.resolveCname(name).catch(none) },
    fetch,
  };
}

const quote = (/** @type {string} */ s) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
const shown = (/** @type {string[]} */ args, /** @type {string} */ project) => `gcloud ${[...args, `--project=${project}`].map(quote).join(" ")}`;

/** Read one thing: there, not there, or no answer. */
function look(io, args) {
  const r = io.read(args);
  if (r.ok) return { there: true, data: r.data };
  if (MISSING.test(r.why)) return { there: false, data: null };
  return { failed: r.why || "gcloud gave no reason" };
}

/** The regions with a place for the pages server's images. */
function imagesIn(io) {
  const r = look(io, ["artifacts", "repositories", "list", "--location=all", `--filter=name~/${NAME}$`]);
  if (r.failed) throw new Error(`Can't tell where hosting is set up: ${r.failed}`);
  return (Array.isArray(r.data) ? r.data : []).flatMap((x) => new RegExp(`/locations/([^/]+)/repositories/${NAME}$`).exec(x?.name ?? "")?.[1] ?? []);
}

/**
 * What is set up: the region the pages server is in, and the old cookie domain it was given, so a
 * second run neither makes another in a new place nor drops a setting. Where visitors are sent says
 * the region first, since that stays when the server itself was deleted by hand, and where its images
 * are says it last. Throws when it can't be read, or when `asked` is another region.
 * @param {Io} io
 * @param {string} [asked] The region the person named, if they did.
 * @returns {{ region: string, oldCookieDomain: string }} Both "" when nothing is set up.
 */
export function whatIsUp(io, asked = "") {
  const b = look(io, ["compute", "backend-services", "describe", NAME, "--global"]);
  if (b.failed) throw new Error(`Can't tell where hosting is set up: ${b.failed}`);
  const sent = backendRegion(b.data);
  const r = look(io, ["run", "services", "list", `--filter=metadata.name=${NAME}`]);
  if (r.failed) throw new Error(`Can't tell whether a pages server is running: ${r.failed}`);
  const found = (Array.isArray(r.data) ? r.data : []).filter((s) => s?.metadata?.name === NAME);
  const regionOf = (/** @type {any} */ s) => String(s.metadata.labels?.["cloud.googleapis.com/location"] ?? "");
  const regions = sent ? [sent] : found.length ? found.map(regionOf) : imagesIn(io);
  if (!regions.length) return { region: "", oldCookieDomain: "" };
  if (asked && !regions.includes(asked)) throw new Error(`Hosting is set up in ${regions.join(" and ")}, not ${asked}. Leave --region out, or take it down there first.`);
  if (!asked && regions.length > 1) throw new Error(`Hosting is in ${regions.join(" and ")}. Say which with --region.`);
  const region = asked || regions[0];
  const env = found.find((s) => regionOf(s) === region)?.spec?.template?.spec?.containers?.[0]?.env ?? [];
  return { region, oldCookieDomain: String(env.find((/** @type {any} */ e) => e?.name === "OLD_ANALYTICS_COOKIE_DOMAIN")?.value ?? "") };
}

/**
 * Make what is missing. Stops at the first thing that fails, and says what: running it again goes on
 * from there.
 * @param {import("./plan.mjs").Settings} s
 * @param {Io} io
 * @param {{ dryRun?: boolean }} [opts]
 * @returns {Promise<{ ok: boolean, why: string }>}
 */
export async function bringUp(s, io, { dryRun = false } = {}) {
  for (const step of upSteps(s)) {
    let data = null;
    if (step.read) {
      const r = look(io, step.read);
      if (r.failed) return { ok: false, why: `Can't tell whether this is there: ${step.what}. ${r.failed}` };
      const right = r.there && (step.has ? step.has(r.data) : true);
      if (typeof right === "string") return { ok: false, why: right };
      if (right) {
        io.say(`  there   ${step.what}`);
        continue;
      }
      data = r.data;
    }
    const commands = typeof step.run === "function" ? step.run(data) : step.run;
    if (dryRun) {
      io.say(`  would   ${step.what}`);
      for (const c of commands) io.say(`          $ ${shown(c, s.project)}`);
      continue;
    }
    for (const c of commands) {
      let r = io.run(c);
      for (const ms of WAITS_MS) {
        const early = NOT_ON_YET.test(r.why);
        if (r.ok || !(early || (step.patient && ms <= PATIENT_MS))) break;
        if (early && ms === WAITS_MS[0]) io.say("  waiting for Google to finish turning a service on, which can take a few minutes");
        await io.wait(ms);
        r = io.run(c);
      }
      if (!r.ok) {
        io.say(`  FAILED  ${step.what}`);
        return { ok: false, why: `${r.why || "gcloud gave no reason"}\n  The command was: ${shown(c, s.project)}${step.hint ? `\n  ${step.hint}` : ""}` };
      }
    }
    io.say(`  done    ${step.what}`);
  }
  return { ok: true, why: "" };
}

/**
 * The two DNS records to add where the domain is looked after, or why they can't be read yet.
 * @returns {{ host: string, records: { type: string, name: string, value: string }[], ip: string }}
 */
export function dnsRecords(io) {
  const auth = look(io, ["certificate-manager", "dns-authorizations", "describe", `${NAME}-auth`]).data;
  const ip = String(look(io, ["compute", "addresses", "describe", `${NAME}-ip`, "--global"]).data?.address ?? "");
  const dot = (/** @type {unknown} */ v) => String(v ?? "").replace(/\.$/, "");
  const host = dot(auth?.domain);
  const proof = auth?.dnsResourceRecord;
  return {
    host,
    ip,
    records: [
      ...(proof?.name && proof?.data ? [{ type: "CNAME", name: dot(proof.name), value: dot(proof.data) }] : []),
      ...(host && ip ? [{ type: "A", name: `*.${host}`, value: ip }] : []),
    ],
  };
}

export function sayRecords(io, { host, records }) {
  io.say("");
  if (records.length < 2) return io.say("The two DNS records can't be read yet. Run verify in a minute to see them.");
  io.say(`Add these two records where the DNS of ${host.split(".").slice(1).join(".")} is looked after. Keep the first one: Google renews the certificate with it.`);
  for (const r of records) io.say(`  ${r.type.padEnd(6)} ${r.name.padEnd(44)} ${r.value}`);
  io.say("If that domain has CAA records, they have to allow pki.goog. The certificate can take up to an hour after that.");
}

/**
 * Look at everything and say how it stands. Only reads.
 * @param {{ project: string, region: string }} s
 * @param {Io} io
 */
export async function verify(s, io) {
  let good = true;
  const line = (/** @type {boolean} */ ok, /** @type {string} */ text) => {
    good &&= ok;
    io.say(`  ${ok ? "ok    " : "look  "} ${text}`);
  };
  const steps = downSteps(s);
  const missing = /** @type {string[]} */ ([]);
  for (const step of steps) {
    const r = look(io, step.read);
    if (r.failed) line(false, `${step.what}: can't tell. ${r.failed}`);
    else if (!r.there) missing.push(step.what);
  }
  if (missing.length === steps.length) {
    io.say(`Hosting isn't set up in ${s.project}. Nothing is running, and nothing costs money.`);
    return { ok: false, up: false };
  }
  line(!missing.length, missing.length ? `Not there: ${missing.join("; ")}. Run up again.` : "Everything it needs is there");

  const service = look(io, ["run", "services", "describe", NAME, `--region=${s.region}`]).data;
  const notes = service?.metadata?.annotations ?? {};
  const shut = notes["run.googleapis.com/ingress"] === "internal-and-cloud-load-balancing" && String(notes["run.googleapis.com/default-url-disabled"]).toLowerCase() === "true";
  line(shut, shut ? "Only the balancer can reach the pages server" : "The pages server may answer without the balancer in front of it. Run up again.");
  const backend = look(io, ["compute", "backend-services", "describe", NAME, "--global"]).data;
  const limited = String(backend?.securityPolicy ?? "").endsWith(`/${NAME}-limit`);
  line(limited, limited ? "Repeated requests are limited" : "Nothing limits repeated requests. Run up again.");

  const found = dnsRecords(io);
  for (const r of found.records) {
    const name = r.type === "A" ? r.name.replace("*", `check-${randomBytes(4).toString("hex")}`) : r.name;
    try {
      const values = (r.type === "A" ? await io.dns.a(name) : await io.dns.cname(name)).map((v) => v.replace(/\.$/, "").toLowerCase());
      const right = values.length > 0 && values.every((v) => v === r.value.toLowerCase());
      line(right, right ? `${r.type} ${r.name} is right` : `${r.type} ${r.name} should be ${r.value}, and is ${values.join(", ") || "not there"}`);
    } catch (e) {
      line(false, `${r.type} ${r.name}: this computer couldn't look it up (${/** @type {any} */ (e)?.code ?? "no answer"})`);
    }
  }

  const cert = look(io, ["certificate-manager", "certificates", "describe", `${NAME}-cert`]).data?.managed;
  if (cert?.state === "ACTIVE") line(true, "The certificate is ready");
  else if (cert?.state === "FAILED") {
    line(false, "Google gave up on the certificate, and won't try again by itself. Put the records right, then run these two commands and up again:");
    io.say(`          $ ${shown(["certificate-manager", "maps", "entries", "delete", `${NAME}-entry`, `--map=${NAME}-map`], s.project)}`);
    io.say(`          $ ${shown(["certificate-manager", "certificates", "delete", `${NAME}-cert`], s.project)}`);
  } else if (cert) {
    const attempt = (cert.authorizationAttemptInfo ?? [])[0];
    line(false, `The certificate is on its way${attempt?.failureReason ? `: Google says ${attempt.failureReason}${attempt.details ? ` (${attempt.details})` : ""}` : ". It can take up to an hour after the records are in."}`);
  }

  if (cert?.state === "ACTIVE" && found.host && good) {
    const nobody = `check-${randomBytes(4).toString("hex")}.${found.host}`;
    for (const [url, want, words] of /** @type {const} */ ([[`https://${nobody}/`, 404, "An address nobody has says Not found"], [`http://${nobody}/`, 301, "http goes on to https"]])) {
      try {
        const res = await io.fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
        line(res.status === want, res.status === want ? words : `${url} answered ${res.status}, not ${want}`);
      } catch (e) {
        line(false, `${url} didn't answer (${/** @type {any} */ (e)?.cause?.code ?? /** @type {any} */ (e)?.name ?? "no reason given"})`);
      }
    }
  }
  if (found.records.length) sayRecords(io, found);
  return { ok: good, up: true };
}

/** Why hosting can't come down yet, or "" when it can. */
export async function notYet(io, { recordsAreGone = false } = {}) {
  const entries = look(io, ["certificate-manager", "maps", "entries", "list", `--map=${NAME}-map`]);
  if (entries.failed) return `Can't read the list of certificates: ${entries.failed}`;
  const others = (Array.isArray(entries.data) ? entries.data : []).filter((e) => String(e?.name ?? "").split("/").at(-1) !== `${NAME}-entry`);
  if (others.length) return `${others.length === 1 ? "1 brand's own domain has" : `${others.length} brands' own domains have`} a certificate here (${others.map((e) => e.hostname ?? "no name").join(", ")}). Stop hosting there first, on Settings, Domains.`;

  const address = look(io, ["compute", "addresses", "describe", `${NAME}-ip`, "--global"]);
  if (address.failed) return `Can't read the internet address: ${address.failed}`;
  const ip = String(address.data?.address ?? "");
  if (!address.there || recordsAreGone) return "";
  const { host } = dnsRecords(io);
  if (!host) return "Can't tell which name points here, so whether its DNS record is gone. When you have deleted it, run this again with --records-are-gone.";
  try {
    const values = await io.dns.a(`check-${randomBytes(4).toString("hex")}.${host}`);
    if (values.includes(ip)) return `*.${host} still points at ${ip}. Delete that DNS record first: whoever Google gives the address to next could show pages under your name. If you just did, give it the few minutes its TTL says.`;
    // Something in front of it, such as a proxy, answers with an address of its own and still sends visitors here.
    if (values.length) return `*.${host} still leads somewhere (${values.join(", ")}). If that is a proxy in front of ${ip}, delete that DNS record first: whoever Google gives the address to next could show pages under your name. When you have checked that it doesn't lead here, run this again with --records-are-gone.`;
  } catch (e) {
    return `This computer couldn't look up *.${host} (${/** @type {any} */ (e)?.code ?? "no answer"}), so it can't tell whether the record is gone. When you have checked, run this again with --records-are-gone.`;
  }
  return "";
}

/**
 * @param {{ project: string, region: string }} s
 * @param {Io} io
 * @param {{ dryRun?: boolean, recordsAreGone?: boolean }} [opts]
 */
export async function takeDown(s, io, { dryRun = false, recordsAreGone = false } = {}) {
  const wait = await notYet(io, { recordsAreGone });
  if (wait && !dryRun) return { ok: false, why: wait };
  if (wait) io.say(`  It would stop here for now: ${wait}`);
  for (const step of downSteps(s)) {
    const r = look(io, step.read);
    if (r.failed) return { ok: false, why: `Can't tell whether this is there: ${step.what}. ${r.failed}` };
    if (!r.there) continue;
    if (dryRun) {
      io.say(`  would remove   ${step.what}`);
      for (const c of step.run) io.say(`          $ ${shown(c, s.project)}`);
      continue;
    }
    for (const c of step.run) {
      const done = io.run(c);
      if (!done.ok) return { ok: false, why: `Couldn't remove this: ${step.what}. ${done.why}\n  The command was: ${shown(c, s.project)}` };
    }
    io.say(`  removed  ${step.what}`);
  }
  return { ok: true, why: "" };
}

// ---------------------------------------------------------------------------

const FLAGS = new Set(["dry-run", "records-are-gone", "yes", "help"]);
const VALUES = new Set(["project", "region", "pages-host", "app-url", "app-account", "old-cookie-domain"]);
const USAGE = "Usage: node infra/sites-hosting/setup.mjs <up|verify|down> --project <id> [--pages-host pages.example.com] [--app-url https://app.example.com] [--region us-central1] [--dry-run] [--yes]";

export function parse(argv) {
  const out = /** @type {Record<string, any>} */ ({ command: "", errors: [] });
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      if (out.command) out.errors.push(`unexpected "${a}"`);
      else out.command = a;
      continue;
    }
    const [key, inline] = a.slice(2).split(/=(.*)/s, 2);
    if (FLAGS.has(key) && inline === undefined) out[key] = true;
    else if (VALUES.has(key)) {
      const value = inline ?? argv[++i];
      if (!value || (inline === undefined && value.startsWith("--"))) out.errors.push(`--${key} needs a value`);
      else out[key] = value;
    } else out.errors.push(`unknown option ${a}`);
  }
  if (out.help) return out;
  if (!["up", "verify", "down"].includes(out.command)) out.errors.push("say up, verify or down");
  if (!PROJECT_ID_RE.test(out.project ?? "")) out.errors.push("--project needs your Google Cloud project id");
  if (out.region !== undefined && !REGION_RE.test(out.region)) out.errors.push(`"${out.region}" isn't a region, such as us-central1`);
  if (out.command === "up") {
    let app = null;
    try {
      app = new URL(out["app-url"] ?? "");
    } catch {
      // Said below.
    }
    if (!app || app.protocol !== "https:" || app.pathname !== "/" || app.search || app.hash || app.username) out.errors.push("--app-url needs the app's https address with no path, such as https://app.example.com");
    const wrong = pagesHostProblem(out["pages-host"], out["app-url"]);
    if (wrong) out.errors.push(`--pages-host: ${wrong}`);
    else if (out["old-cookie-domain"] && !out["pages-host"].toLowerCase().endsWith(`.${out["old-cookie-domain"].toLowerCase()}`)) out.errors.push("--old-cookie-domain is a domain the pages host is under");
  }
  return out;
}

/** Which of the app's databases this project has, and where: a region without one gets no bucket. */
export function databasesOf(io) {
  const found = /** @type {Record<string, string>} */ ({});
  for (const { database } of DRAFT_BUCKETS) {
    const r = look(io, ["firestore", "databases", "describe", `--database=${database}`]);
    if (r.failed) throw new Error(`Can't tell whether the ${database} database is there: ${r.failed}`);
    if (r.there) found[database] = String(r.data?.locationId ?? "");
  }
  return found;
}

/** Ask for the project id to be typed, as the other scripts here do. */
async function agreed(project, yes) {
  if (yes) return true;
  const prompt = createPrompter();
  const typed = await prompt.ask("Type the project id to go ahead:", "");
  prompt.close();
  if (typed === project) return true;
  console.log("Stopped. Nothing changed.");
  return false;
}

async function main() {
  const a = parse(process.argv.slice(2));
  if (a.help || a.errors.length) {
    for (const e of a.errors) console.error(`Error: ${e}`);
    console.log(USAGE);
    return a.help ? 0 : 2;
  }
  const io = realIo(a.project);
  const dryRun = Boolean(a["dry-run"]);
  const up = whatIsUp(io, a.region);
  const where = { project: a.project, region: up.region || a.region || DEFAULT_REGION };
  if (a.command === "verify") return (await verify(where, io)).ok ? 0 : 1;

  if (a.command === "up") {
    const databases = databasesOf(io);
    if (!Object.keys(databases).length) {
      console.error(`Error: ${a.project} has no Firestore database, so YouGrow isn't set up there. See docs/self-host.md.`);
      return 1;
    }
    const s = settingsFor({ ...where, pagesHost: a["pages-host"], appOrigin: a["app-url"], appAccount: a["app-account"], oldCookieDomain: a["old-cookie-domain"] ?? up.oldCookieDomain, databases });
    console.log(`${dryRun ? "What setting up hosting would do" : "Setting up hosting"} in project ${a.project}, for addresses ending in .${s.pagesHost}`);
    if (!dryRun) {
      console.log("It makes private buckets, a small server, an internet address, a certificate and a load balancer. About $25 a month while it is up, plus traffic.");
      if (!(await agreed(a.project, a.yes))) return 1;
    }
    const r = await bringUp(s, io, { dryRun });
    if (!r.ok) {
      console.error(`\nStopped: ${r.why}\nPut that right and run it again: it goes on from there.`);
      return 1;
    }
    if (dryRun) {
      console.log("\nA dry run: nothing was changed.");
      return 0;
    }
    sayRecords(io, dnsRecords(io));
    console.log("\nThen set these in the app's apphosting.<env>.yaml and roll out:");
    for (const [name, value] of [["SITES_PAGES_HOST", s.pagesHost], ["SITES_LIVE_BUCKET", liveBucketName(a.project)], ...s.drafts.map((d) => [d.env, d.name])]) console.log(`  ${name}: ${value}`);
    return 0;
  }

  console.log(`${dryRun ? "What taking hosting down would do" : "Taking hosting down"} in project ${a.project}`);
  if (!dryRun) {
    const wait = await notYet(io, { recordsAreGone: a["records-are-gone"] });
    if (wait) {
      console.error(`Stopped, and nothing changed: ${wait}`);
      return 1;
    }
    console.log("Every hosted page stops opening. The buckets stay, with the brands' files in them.");
    if (!(await agreed(a.project, a.yes))) return 1;
  }
  const r = await takeDown(where, io, { dryRun, recordsAreGone: a["records-are-gone"] });
  if (!r.ok) {
    console.error(`\nStopped: ${r.why}\nPut that right and run it again: it goes on from there.`);
    return 1;
  }
  const more = dryRun ? "" : whatIsUp(io).region;
  if (more) {
    console.error(`\nThere is more of it in ${more}. Run this again to take that down too.`);
    return 1;
  }
  console.log(dryRun ? "\nA dry run: nothing was changed." : "\nHosting is down, and costs nothing now.");
  console.log(`Still there: gs://${liveBucketName(a.project)} and the drafts' buckets (${DRAFT_BUCKETS.map((b) => `gs://${draftBucketName(a.project, b.region)}`).join(", ")}, where they were made).`);
  console.log("Take SITES_PAGES_HOST out of the app's apphosting.<env>.yaml and roll out, so nobody can press Publish.");
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    },
  );
}
