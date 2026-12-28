/**
 * The part of the fake gcloud that infra/sites-hosting uses: buckets, and each other thing it makes,
 * kept in state.things by its group and name with the few fields its reads look at. fake-cloud.mjs
 * answers with it as a command, and the hosting tests call it directly, which is much faster.
 *
 * state.refuse fails a command that starts with those words, as a missing permission would.
 *
 * @param {any} state
 * @param {string[]} args
 * @returns {{ data?: unknown, error?: string } | null} null when it isn't one of its commands
 */
export function hosting(state, args) {
  const flag = (/** @type {string} */ name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const words = args.filter((a) => !a.startsWith("--"));
  const at = words.findIndex((w) => ["create", "describe", "delete", "deploy", "import", "update", "submit", "add-backend", "list"].includes(w));
  const line = words.join(" ");
  if (at < 0 || !["compute ", "certificate-manager ", "iam service-accounts ", "artifacts ", "run ", "builds ", "recaptcha "].some((g) => line.startsWith(g))) return null;
  if (state.refuse && line.startsWith(state.refuse)) return { error: "PERMISSION_DENIED: you may not do that" };
  const things = (state.things ??= {});
  const verb = words[at];
  const name = words[at + 1] ?? "";
  if (verb === "submit") {
    things[`artifacts docker images ${flag("tag")}`] = {};
    return {};
  }
  if (words[at - 1] === "rules") {
    const policy = things[`compute security-policies ${flag("security-policy")}`];
    const rule = { priority: Number(name), action: flag("action"), rateLimitOptions: { rateLimitThreshold: { count: Number(flag("rate-limit-threshold-count")), intervalSec: Number(flag("rate-limit-threshold-interval-sec")) } } };
    if (verb === "create" && policy.rules.some((/** @type {any} */ r) => r.priority === rule.priority)) return { error: "ALREADY_EXISTS: that priority is taken" };
    policy.rules = [...policy.rules.filter((/** @type {any} */ r) => r.priority !== rule.priority), rule];
    return {};
  }
  const group = verb === "deploy" ? "run services" : words.slice(0, at).join(" ");
  let key = `${group} ${group === "iam service-accounts" && !name.includes("@") ? `${name}@${state.project}.iam.gserviceaccount.com` : name}`;
  // The same name in another region is another thing.
  const where = flag("region") ?? flag("location");
  if (where && things[key]?.where && things[key].where !== where) key = `${key} in ${where}`;
  if (verb === "list" && group === "artifacts repositories") return { data: Object.keys(things).filter((k) => k.startsWith(`${group} `)).map((k) => ({ name: `projects/x/locations/${things[k].where}/repositories/${k.split(" ")[2]}` })) };
  if (verb === "list" && group === "run services") return { data: Object.keys(things).filter((k) => k.startsWith(`${group} `)).map((k) => things[k]) };
  if (verb === "list") return { data: Object.keys(things).filter((k) => k.startsWith(`${group} `)).map((k) => ({ name: `x/${k.slice(group.length + 1)}`, hostname: things[k].hostname })) };
  if (verb === "describe") return things[key] ? { data: things[key] } : { error: `NOT_FOUND: ${key} was not found` };
  if (verb === "delete") {
    if (!things[key]) return { error: `NOT_FOUND: ${key} was not found` };
    delete things[key];
    return {};
  }
  if (verb === "create" && things[key]) return { error: `ALREADY_EXISTS: ${key} already exists` };
  const kept = things[key] ?? {};
  if (where) kept.where = where;
  if (group === "compute addresses") kept.address = "192.0.2.10";
  if (group === "compute security-policies") kept.rules ??= [{ priority: 2147483647, action: "deny(403)" }];
  if (group === "certificate-manager dns-authorizations") Object.assign(kept, { domain: flag("domain"), dnsResourceRecord: { name: `_acme-challenge.${flag("domain")}.`, type: "CNAME", data: "abc.4.authorize.certificatemanager.goog." } });
  if (group === "certificate-manager certificates") kept.managed = { domains: [flag("domains")], state: "PROVISIONING" };
  if (group === "certificate-manager maps entries") kept.hostname = flag("hostname");
  if (group === "compute backend-services" && flag("security-policy")) kept.securityPolicy = `https://x/securityPolicies/${flag("security-policy")}`;
  if (verb === "add-backend") kept.backends = [{ group: `https://x/regions/${flag("network-endpoint-group-region")}/networkEndpointGroups/${flag("network-endpoint-group")}` }];
  if (group === "run services") {
    kept.metadata = { name, labels: { "cloud.googleapis.com/location": where }, annotations: { "run.googleapis.com/ingress": flag("ingress"), "run.googleapis.com/default-url-disabled": "True" } };
    kept.spec = { template: { spec: { containers: [{ env: (flag("set-env-vars") ?? "").split(",").map((p) => ({ name: p.split("=")[0], value: p.split("=").slice(1).join("=") })) }] } } };
  }
  if (group === "recaptcha keys") Object.assign(kept, { name: `projects/x/keys/${name}` }, flag("domains") ? { webSettings: { allowedDomains: flag("domains")?.split(",") } } : {});
  things[key] = kept;
  return { data: kept };
}
