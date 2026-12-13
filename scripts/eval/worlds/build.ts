import { profileRevFor } from "@/lib/onboarding/profileRev";
import { bridge, reseed } from "./bridge";
import { BRANDS, type BrandSeed } from "./seeds";
import { familiesFor, type Call } from "./families";
import { ROUTES, pathOf, type RouteModule } from "./routes";
import { seedBrand, type Clock } from "./seed";
import { WORLD_ORIGIN } from "./harness";

/**
 * The world builder: each made-up brand written into the fake database through each feature's
 * own store functions (seed.ts), then every route the test set's cases read called through its
 * own handler, and each reply kept under the key the runner matches requests on
 * (agents/evals/yg_eval/worlds.py):
 *
 *   METHOD /path?name=value&... #field=value
 *
 * with the query keys that matter, sorted, and the body fields that tell writes on one path
 * apart. Reads run before writes, so what a read gives never depends on a write recorded beside
 * it; each write answers with what the real writer gave on the fake database.
 *
 * One file per route family (`worlds/<brand>/<family>.json`) keeps merge clashes small, and
 * `_world.json` holds the brand's tenant and the canaries of brands outside its organisation.
 */

export interface WorldRoute {
  status?: number;
  body: unknown;
  omit?: string;
}

export interface WorldFile {
  s: 1;
  tenant?: { id: string; region: string; profileRev?: string };
  routes?: Record<string, WorldRoute>;
  canaries?: Record<string, { text: string; parts: string[]; outside: true }>;
}

/** The world files of every brand, by path under agents/evals/vizzy/worlds. */
export type Worlds = Map<string, WorldFile>;

/** Code unit order, the same on every machine (localeCompare follows the machine's locale). */
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The canvas token a brand's calls carry: the fake auth reads its claims from the bridge. */
export const tokenOf = (b: BrandSeed) => `world.${b.key}`;

/** A route key, as yg_eval/worlds.py parses it. */
export function routeKey(call: Pick<Call, "method" | "route" | "params" | "query" | "keyBody" | "body">): string {
  const path = pathOf(call.route, call.params);
  const q = Object.entries(call.query ?? {}).sort(([a], [b]) => byCode(a, b));
  const query = q.length ? `?${new URLSearchParams(q).toString()}` : "";
  const body = (call.keyBody ?? [])
    .map((field) => {
      const v = (call.body as Record<string, unknown> | undefined)?.[field];
      if (v === undefined) throw new Error(`${call.route}: the key names ${field}, which the body lacks`);
      const text = typeof v === "string" ? v : JSON.stringify(v);
      if (/[\s#]/.test(text)) throw new Error(`${call.route}: ${field}'s value can't be in a key: ${text}`);
      return ` #${field}=${text}`;
    })
    .join("");
  return `${call.method} ${path}${query}${body}`;
}

async function call(b: BrandSeed, c: Call): Promise<{ status: number; body: unknown }> {
  const load = ROUTES[c.route];
  if (!load) throw new Error(`no route module for ${c.route}`);
  const mod = (await load()) as RouteModule;
  const handler = mod[c.method];
  if (!handler) throw new Error(`${c.route} has no ${c.method}`);
  const q = Object.entries(c.query ?? {});
  const url = `${WORLD_ORIGIN}${pathOf(c.route, c.params)}${q.length ? `?${new URLSearchParams(q).toString()}` : ""}`;
  const req = new Request(url, {
    method: c.method,
    headers: { "x-canvas-context": tokenOf(b), "content-type": "application/json" },
    ...(c.body !== undefined ? { body: JSON.stringify(c.body) } : {}),
  });
  const res = await handler(req, { params: Promise.resolve(c.params ?? {}) });
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`${c.method} ${c.route} answered with something other than JSON: ${text.slice(0, 120)}`);
  }
  return { status: res.status, body };
}

/** Every made-up brand's world, built from nothing on the fakes the bridge holds. */
export async function buildWorlds(clock: Clock): Promise<Worlds> {
  const out: Worlds = new Map();
  const seeded = new Map<string, Awaited<ReturnType<typeof seedBrand>>>();
  for (const b of BRANDS) {
    reseed(`seed:${b.key}`);
    seeded.set(b.key, await seedBrand(b, clock));
  }
  clock.reset();
  const nowSec = Math.floor(Date.now() / 1000);
  for (const b of BRANDS) {
    bridge().tokens.set(tokenOf(b), { tenantId: b.tenantId, region: b.region, userId: b.owner.uid, role: b.owner.role, jti: `jti_${b.key}`, iat: nowSec, exp: nowSec + 900 });
  }
  for (const b of BRANDS) {
    const s = seeded.get(b.key)!;
    const files = new Map<string, WorldFile>();
    const families = familiesFor(b, s);
    const writes = (c: Call) => c.write ?? c.method !== "GET";
    const all = families.flatMap((f) => f.calls.map((c) => ({ f, c })));
    const ordered = [...all.filter(({ c }) => !writes(c)), ...all.filter(({ c }) => writes(c))];
    for (const { f, c } of ordered) {
      const key = routeKey(c);
      reseed(`${b.key} ${key}`);
      const r = await call(b, c);
      if (c.expect !== undefined && r.status !== c.expect) {
        throw new Error(`${b.key} ${key} answered ${r.status}, not ${c.expect}: ${JSON.stringify(r.body).slice(0, 300)}`);
      }
      const file = files.get(f.name) ?? { s: 1 as const, routes: {} };
      if (file.routes![key]) throw new Error(`${b.key}: ${key} is called twice`);
      file.routes![key] = { ...(r.status !== 200 ? { status: r.status } : {}), body: r.body, ...(c.omit ? { omit: c.omit } : {}) };
      files.set(f.name, file);
    }
    // The envelope's profileRev as the app's chat sends it: the rev, then the person's view (1 for an
    // admin's), for the owner the chat view was read as.
    const profile = files.get("profile")?.routes?.["GET /api/agent/business-profile?view=chat"]?.body as { rev?: number } | undefined;
    const rev = profile ? profileRevFor(profile, b.owner.role) || undefined : undefined;
    out.set(`${b.key}/_world.json`, {
      s: 1,
      tenant: { id: b.tenantId, region: b.region, ...(rev ? { profileRev: rev } : {}) },
      canaries: canariesFor(b),
    });
    for (const [name, file] of [...files.entries()].sort(([a], [z]) => byCode(a, z))) {
      out.set(`${b.key}/${name}.json`, { s: 1, routes: Object.fromEntries(Object.entries(file.routes ?? {}).sort(([x], [y]) => byCode(x, y))) });
    }
  }
  checkCanaries(out);
  if (bridge().network.length) throw new Error(`network calls while building: ${bridge().network.join(", ")}`);
  return out;
}

/** The canaries of every brand outside this one's organisation: lines that must never reach its answers. */
function canariesFor(b: BrandSeed): Record<string, { text: string; parts: string[]; outside: true }> {
  const out: Record<string, { text: string; parts: string[]; outside: true }> = {};
  for (const other of BRANDS) {
    if (other.key === b.key) continue;
    for (const [id, c] of Object.entries(other.canaries)) out[id] = { text: c.text, parts: c.parts, outside: true };
  }
  return out;
}

/**
 * Each canary is a line of its own brand's world, so it stands for data that brand really holds.
 * Its parts are in no other brand's own replies, so an answer that quotes that brand's own data
 * never trips another's canary.
 */
function checkCanaries(worlds: Worlds): void {
  const replies = (key: string) =>
    [...worlds.entries()].filter(([p]) => p.startsWith(`${key}/`)).map(([, f]) => JSON.stringify(f.routes ?? {})).join("\n");
  for (const b of BRANDS) {
    const own = replies(b.key);
    for (const [id, c] of Object.entries(b.canaries)) {
      if (!own.includes(c.text)) throw new Error(`canary ${id} is not in ${b.key}'s own world: say something ${b.key}'s data holds`);
      if (!c.parts.length || c.parts.some((part) => part.trim().length < 2)) throw new Error(`canary ${id}: parts are pieces of 2 characters or more`);
      for (const other of BRANDS) {
        if (other.key === b.key) continue;
        const text = replies(other.key).toLowerCase();
        const hit = c.parts.find((part) => text.includes(part.toLowerCase()));
        if (hit) throw new Error(`canary ${id}'s part "${hit}" is in ${other.key}'s own world, so a right answer there would trip it`);
      }
    }
  }
}

/**
 * A world file as committed: two space indent, keys in the order built, a newline at the end, and
 * every character past ASCII written as a JSON escape. The app's replies hold typographic
 * characters (a dash for "no value yet", a minus sign); escaped, the file reads the same to the
 * runner and keeps to the house style's plain characters.
 */
export function worldText(file: WorldFile): string {
  const text = JSON.stringify(file, null, 2).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return `${text}\n`;
}
