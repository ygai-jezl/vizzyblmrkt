import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import type { BrandViewsStore } from "@/lib/analytics/brandViews";
import type { Transport } from "@/lib/connectors/safeFetch";
import { organisationShareDescription, shareDescription } from "@/lib/connectors/shareAccess";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import { createDataConnection, createOrganisationConnection, newBuiltDraftId, newLiveId, newPreviewId, type BuiltPageStore, type TenantContext } from "@/lib/tenant";
import { databaseIdForRegion } from "@/lib/tenant/region";
import { seedBrand } from "@/lib/tenant/testing/brand";
import { FakeBuiltPageStore } from "@/lib/tenant/testing/fakeBuiltPageStore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { FakeLivePageStore } from "@/lib/tenant/testing/fakeLivePageStore";
import { FakeTranscriptStore } from "@/lib/tenant/testing/fakeTranscriptStore";
import type { Region } from "@/lib/types/tenant";
import type { TenantRole } from "@/lib/types/tenantUser";
import { SessionTranscriptSchema } from "@/lib/work/sessions/types";
import { agentId, aSession } from "@/lib/work/testing/sessions";
import { aStoredTask } from "@/lib/work/testing/fixtures";
import type { BrandFolderStore } from "@/lib/workspace/assetStore";
import { foldersOf, placesThat, rowsPlace } from "../deletePlan";
import type { DeleteStores } from "../deleteSteps";

/**
 * A made-up copy of YouGrow for testing Delete a brand: its databases, and everything it keeps
 * outside them. `fill` gives a brand one of each thing in every place ../deletePlan.ts lists, so a new
 * place is covered here the day it gets its line there. No real brands or people.
 *
 * A test's own mocks point the app at it: getDb at `db`, adminAuth at `auth`, searchStoreFor at
 * `search`; the rest goes in as `stores`.
 */

export interface MadeUpBrand {
  id: string;
  /** Its own word: its name, its site, its address and everything it keeps have it in them. */
  word: string;
  region: Region;
}
/** The copy's own brand, which nobody can delete. */
export const MAIN: MadeUpBrand = { id: "ten_main", word: "mainstay", region: "us" };
/** A repair shop's, and the one a test deletes. */
export const TIDEWELL: MadeUpBrand = { id: "ten_tidewell", word: "tidewell", region: "eu" };
/** Two others, in the same region and with one of everything too. */
export const HARBOUR: MadeUpBrand = { id: "ten_harbour", word: "harbour", region: "eu" };
export const QUAYSIDE: MadeUpBrand = { id: "ten_quayside", word: "quayside", region: "eu" };

const T0 = "2026-06-01T09:00:00.000Z";
export const ENGINE = "projects/example-project/locations/us-central1/reasoningEngines/4242";
/** What CONNECTORS_IDENTITIES_PROJECT says here, when it is set. */
export const IDENTITIES_PROJECT = "made-up-identities";
/** What a connection and an organisation's have alike, with a made-up key. Each is to a tool of its own, so nothing can take one for the other. */
const connected = (connectorId: "cloudflare" | "chartmogul", label: string) => ({
  connectorId,
  method: "token_fields" as const,
  label,
  secrets: { token: { blob: { ct: "Y3Q=", iv: "aXY=", tag: "dGFn" }, encKeyId: "00112233aabbccdd", sealedAt: T0 } },
  health: { state: "ok" as const, lastOkAt: T0, lastCheckedAt: T0, lastErrorCode: null, failures: 0, pausedUntil: null },
  pausedAt: null,
  pausedBy: null,
  status: "connected" as const,
  createdAt: T0,
  updatedAt: T0,
  disconnectedAt: null,
});
const id20 = () => Array.from(randomBytes(20), (b) => "abcdefghijklmnopqrstuvwxyz234567"[b % 32]).join("");
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
export const orgOf = (brand: Pick<MadeUpBrand, "id">) => `org_${brand.id}`;

export class MadeUpCopy {
  /** The control database is the United States' one too, as on a real copy. */
  readonly control = new FakeFirestore();
  readonly eu = new FakeFirestore();
  readonly asia = new FakeFirestore();
  readonly files = new Map<string, string>();
  readonly live = new FakeLivePageStore();
  readonly built = new FakeBuiltPageStore();
  readonly transcripts = new FakeTranscriptStore();
  /** Views by region: whose form each one was of. */
  readonly views: Record<Region, string[]> = { us: [], eu: [], asia: [] };
  readonly search = new MemorySearchIndex();
  /** What Google's Agent Engine keeps, by its name there. */
  readonly chats = new Map<string, string>();
  readonly memories = new Map<string, { tenant_id: string; user_id: string }>();
  /** The Google addresses made for connections, by their id there: the description each carries, and whose it is. */
  readonly addresses = new Map<string, { description: string; about: string }>();
  readonly accounts = new Map<string, { email: string; claims?: Record<string, unknown> }>();
  /** The audit log in the bucket nobody can change. */
  readonly audit: Array<{ path: string; entry: Record<string, unknown> }> = [];

  /** Every write this copy was asked for, anywhere. The one numbered `failAt` is turned down. */
  writes = 0;
  failAt: number | null = null;
  /** Google's answers before it does anything: 429 while it is busy. */
  readonly googleSays: number[] = [];
  /** How many more looks Google still lists what it was told to delete for. */
  googleSlow = 0;
  readonly slept: number[] = [];

  constructor() {
    for (const db of [this.control, this.eu, this.asia]) db.writeFails = () => this.turnedDown();
    const failing = (store: object, method: string) => {
      const real = Reflect.get(store, method) as (...args: unknown[]) => Promise<unknown>;
      Reflect.set(store, method, async (...args: unknown[]) => {
        if (this.turnedDown()) throw new Error(`${method} turned down`);
        return real.apply(store, args);
      });
    };
    for (const method of ["removeFiles", "removeHost", "writeHost"]) failing(this.live, method);
    failing(this.built, "removeForBrand");
    failing(this.transcripts, "deleteSession");
  }

  private turnedDown(): boolean {
    this.writes += 1;
    return this.writes === this.failAt;
  }

  /** The database with this id, as getDb gives it. */
  db(id: string = databaseIdForRegion("us")): FakeFirestore {
    return id === databaseIdForRegion("eu") ? this.eu : id === databaseIdForRegion("asia") ? this.asia : this.control;
  }
  dbOf(region: Region): FakeFirestore {
    return this.db(databaseIdForRegion(region));
  }

  searchFor(ctx: { tenantId: string }) {
    const store = this.search.storeFor(ctx);
    return {
      ...store,
      clear: async () => {
        if (this.turnedDown()) throw new Error("clear turned down");
        return store.clear();
      },
    };
  }

  /** Firebase Auth: accounts listed two to a page. */
  readonly auth = {
    listUsers: async (_max: number, token?: string) => {
      const from = Number(token ?? 0);
      const users = [...this.accounts].slice(from, from + 2).map(([uid, { claims }]) => ({ uid, customClaims: claims }));
      return { users, ...(from + 2 < this.accounts.size ? { pageToken: String(from + 2) } : {}) };
    },
    getUser: async (uid: string) => {
      const account = this.account(uid);
      return { uid, customClaims: account.claims };
    },
    setCustomUserClaims: async (uid: string, claims: Record<string, unknown>) => {
      if (this.turnedDown()) throw Object.assign(new Error("turned down"), { code: "auth/internal-error" });
      this.account(uid).claims = claims;
    },
    deleteUser: async (uid: string) => {
      if (this.turnedDown()) throw Object.assign(new Error("turned down"), { code: "auth/internal-error" });
      this.account(uid);
      this.accounts.delete(uid);
    },
    revokeRefreshTokens: async () => {},
  };
  private account(uid: string) {
    const account = this.accounts.get(uid);
    if (!account) throw Object.assign(new Error("no such user"), { code: "auth/user-not-found" });
    return account;
  }

  private readonly folders: BrandFolderStore = {
    ready: () => true,
    count: async (folder) => [...this.files.keys()].filter((name) => name.startsWith(folder)).length,
    deleteAll: async (folder) => {
      if (this.turnedDown()) throw new Error("the bucket turned it down");
      for (const name of [...this.files.keys()]) if (name.startsWith(folder)) this.files.delete(name);
    },
  };
  private readonly viewsStore: BrandViewsStore = {
    ready: () => true,
    count: async ({ tenantId, region }) => this.views[region].filter((id) => id === tenantId).length,
    deleteAll: async ({ tenantId, region }) => {
      if (this.turnedDown()) throw new Error("views_left");
      this.views[region] = this.views[region].filter((id) => id !== tenantId);
    },
  };

  /** What Google has been told to delete and still lists. */
  private readonly going = new Map<string, () => void>();
  private readonly google = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const says = this.googleSays.shift();
    if (says) return answer({}, says);
    const url = new URL(String(input));
    const name = url.pathname.replace("/v1beta1/", "");
    if (init?.method === "DELETE") {
      if (this.turnedDown()) return answer({}, 500);
      const store = name.includes("/sessions/") ? this.chats : this.memories;
      if (!store.has(name)) return answer({}, 404);
      this.going.set(name, () => store.delete(name));
      if (!this.googleSlow) this.finishGoogle();
      return answer({});
    }
    const from = Number(url.searchParams.get("pageToken") ?? 0);
    if (!from && this.going.size) {
      if (this.googleSlow) this.googleSlow -= 1;
      else this.finishGoogle();
    }
    // Two to a page, so whatever reads them has to follow the pages.
    const all = name.endsWith("/sessions") ? [...this.chats].map(([n, userId]) => ({ name: n, userId })) : [...this.memories].map(([n, scope]) => ({ name: n, scope }));
    return answer({ [name.endsWith("/sessions") ? "sessions" : "memories"]: all.slice(from, from + 2), ...(from + 2 < all.length ? { nextPageToken: String(from + 2) } : {}) });
  };
  private finishGoogle(): void {
    for (const done of this.going.values()) done();
    this.going.clear();
  }

  /** What Google won't do with the addresses: list them (GET), or delete one (DELETE, with its id). */
  iamRefuses: (method: string, id: string) => boolean = () => false;
  /** Its list of them says there are more, however many pages have been read. */
  iamGoesOn = false;
  private readonly iam: Transport = async (url, init) => {
    const { pathname } = new URL(url);
    const id = pathname.split("/").pop()!;
    if (!pathname.startsWith(`/v1/projects/${IDENTITIES_PROJECT}/serviceAccounts`)) return answer({}, 404);
    if (this.iamRefuses(init.method!, id)) return answer({ error: { status: "PERMISSION_DENIED" } }, 403);
    if (init.method === "DELETE") {
      if (this.turnedDown()) return answer({}, 500);
      return this.addresses.delete(id) ? answer({}) : answer({}, 404);
    }
    return answer({ accounts: [...this.addresses].map(([uniqueId, { description }]) => ({ uniqueId, description, email: `ygc-${"a".repeat(20)}@${IDENTITIES_PROJECT}.iam.gserviceaccount.com` })), ...(this.iamGoesOn ? { nextPageToken: "more" } : {}) });
  };

  readonly stores: Required<Pick<DeleteStores, "builtPages" | "livePages" | "transcripts" | "audit" | "files" | "views" | "google" | "transport" | "appToken" | "sleep" | "bucketsElsewhere">> = {
    builtPages: this.built as BuiltPageStore,
    livePages: this.live,
    transcripts: this.transcripts,
    audit: { put: async (path, body) => void this.audit.push({ path, entry: JSON.parse(body) as Record<string, unknown> }) },
    files: this.folders,
    views: this.viewsStore,
    google: { fetch: this.google as typeof fetch, token: async () => "made-up" },
    transport: this.iam,
    appToken: async () => "made-up",
    sleep: async (ms) => void this.slept.push(ms),
    bucketsElsewhere: async () => [],
  };

  // --- Its brands and people ----------------------------------------------------------------------

  /** Somebody whose own brand is `home`, and who is in `also` too. */
  person(name: string, home: MadeUpBrand, also: ReadonlyArray<readonly [MadeUpBrand, TenantRole]> = [], role: TenantRole = "admin"): string {
    const uid = `u-${name}`;
    this.accounts.set(uid, { email: `${name}@people.test`, claims: { tenant_id: home.id, region: home.region, role } });
    let joined = Date.parse(T0);
    for (const [brand, as] of [[home, role] as const, ...also]) this.control.seed("tenant_users", `${brand.id}_${uid}`, { userId: uid, tenantId: brand.id, role: as, joinedAt: new Date((joined += 60_000)).toISOString() });
    return uid;
  }

  /** A brand's record, and an organisation for it alone. */
  brand(brand: MadeUpBrand, over: Record<string, unknown> = {}): void {
    const { id, word, region } = brand;
    const organisationId = orgOf(brand);
    seedBrand(this.control, id, { tenantName: `${word} bikes`, rootDomain: `${word}.test`, region, organisationId, orgPlan: "pro", allowedOrigins: [`https://${word}.test`, `https://www.${word}.test`], ...over });
    this.control.seed("organisations", organisationId, { name: `${word} bikes`, plan: "pro", planSince: T0, brandIds: [id], ownerIds: [], createdBy: "script:sam", createdAt: T0, updatedAt: T0 });
  }

  /** One of everything a brand can have, in every place Delete a brand looks in. Its team's list is its own organisation's unless told. */
  async fill(brand: MadeUpBrand, teamsList: string = orgOf(brand)): Promise<void> {
    const { id: tenantId, word, region } = brand;
    const organisationId = orgOf(brand);
    const ctx: TenantContext = { tenantId, region, source: "system" };
    const regional = this.dbOf(region);
    const put = (place: string, id: string, row: Record<string, unknown>) => (place.startsWith("control:") ? this.control : regional).seed(place.slice(place.indexOf(":") + 1), id, row);

    for (const place of placesThat("rows")) put(place, `${word}-row`, { tenantId, about: word });
    for (const place of placesThat("under")) {
      const { under, collection } = rowsPlace(place);
      // One idea or programme still here, and one deleted before, whose record is gone.
      regional.seed(under!, `${word}-1`, { tenantId, waitlistName: word });
      for (const parent of [`${word}-1`, `${word}-gone`]) regional.seed(`${under}/${parent}/${collection}`, "row", { tenantId, about: word });
    }
    for (const place of placesThat("history")) put(place, `${word}-row`, { tenantId, about: word });
    // A whole connection, since ending what it connected reads it.
    regional.cols.get("data_connections")?.delete(`${word}-row`);
    const connectionId = `dcn_${id20()}`;
    await createDataConnection(ctx, { id: connectionId, account: word, ownerUid: `u-${word}`, grants: [{ to: "members", can: "read" }], ...connected("cloudflare", word) }, [{ kind: "connected", by: `u-${word}`, at: T0 }], regional);
    // Ending it takes these, and their neighbours above, which name no connection, go with the brand's other rows.
    for (const collection of ["data_connection_activity", "metric_snapshots", "data_signals"]) regional.seed(collection, `${word}-collected`, { tenantId, connectionId, about: word });

    for (const folder of foldersOf(tenantId)) for (const file of ["a.png", "deep/er/b.svg"]) this.files.set(`${folder}${file}`, word);
    const page = (text: string) => new Map([["index.html", { data: new TextEncoder().encode(text), type: "text/html" }]]);
    const [live, preview] = [newLiveId(tenantId), newLiveId(tenantId)];
    this.live.files.set(live, page(`${word} is live`)).set(preview, page(`${word} soon`));
    for (const liveId of [live, preview]) this.live.putAt.set(liveId, 0);
    this.live.hosts.set(word, { host: { v: 1, tenant: tenantId, pages: { repairs: { live } } }, generation: 1 });
    this.live.hosts.set(`preview-${newPreviewId(tenantId)}`, { host: { v: 1, tenant: tenantId, pages: { repairs: { live: preview } } }, generation: 1 });
    this.control.seed("site_addresses", word, { tenantId, takenAt: T0 });
    await this.built.put({ region, tenantId, campaignId: `${word}-1` }, newBuiltDraftId(), new Uint8Array([1]));
    this.views[region].push(tenantId, tenantId);
    const chunk = { tenantId, kind: "article" as const, ref: `${word}-1`, sourceKey: `article:${word}`, chunk: 0, title: word, text: word, url: "/", lang: "en", updatedAt: T0 };
    await this.search.storeFor(ctx).putSource({ sourceKey: chunk.sourceKey, kind: "article", ref: chunk.ref, hash: "h", chunks: 1, embedded: false, indexedAt: T0 }, [chunk], 0);

    const uid = `u-${word}`;
    this.chats.set(`${ENGINE}/sessions/${id20()}`, `${tenantId}_${uid}`);
    this.memories.set(`${ENGINE}/memories/${id20()}`, { tenant_id: tenantId, user_id: uid });
    // Each of these two was made for a connection whose record was never saved, so only Google has it.
    for (const description of [shareDescription(tenantId, `dcn_${id20()}`), organisationShareDescription(organisationId, `ocn_${id20()}`)]) this.addresses.set(String(100 + this.addresses.size), { description, about: word });
    const keyId = `wk_${id20()}`;
    this.control.seed("work_keys", keyId, { brandId: tenantId, userId: uid, name: word });
    this.control.seed("oauth_tokens", `${word}-token`, { grantId: keyId, clientName: word });

    await this.work(brand, teamsList);
    regional.seed("work_ship_paths", word, { organisationId, about: word });
    await createOrganisationConnection(
      { id: `ocn_${id20()}`, organisationId, region, createdBy: `u-${word}`, signerUid: null, connectedFromTenantId: tenantId, collectHold: null, parts: [], ...connected("chartmogul", word) },
      [{ kind: "connected", by: `u-${word}`, at: T0 }],
      { regionDb: (r) => this.dbOf(r) },
    );
    this.control.seed("work_refs", organisationId, { next: 9 });
    this.control.seed("loop_lane", `o:t:${tenantId}`, { d: {} });
    this.control.seed("loop_lane", `o:${organisationId}`, { d: {} });
    this.control.seed("organisation_changes", `${word}-made`, { organisationId, kind: "brand.joined", tenantId, actor: "script:sam", at: T0 });
    this.control.seed("organisation_changes", `${word}-named`, { organisationId, kind: "organisation.renamed", from: word, to: `${word} bikes`, actor: `u-${word}`, at: T0 });
  }

  /** What a brand's people put on their team's list, in the organisation that keeps it. */
  async work(brand: MadeUpBrand, organisationId: string): Promise<void> {
    const { id: brandId, word, region } = brand;
    const regional = this.dbOf(region);
    const task = aStoredTask({ organisationId, brandId, region, title: `Fix the ${word} page` });
    regional.seed("work_tasks", task.id, { ...task });
    const transcript = SessionTranscriptSchema.parse({ on: true, why: null, parts: 1, storedBytes: word.length, keptBytes: word.length, lines: 1, removed: {}, serverCaught: 0, refused: null, scanVersion: 1, deleteAfter: null });
    const session = aSession({ keyId: `wk_${id20()}`, agentSessionId: agentId(), organisationId, brandId, region, title: word, transcript });
    regional.seed("work_sessions", session.id, { ...session });
    await this.transcripts.writePart(region, session.id, 1, Readable.from([Buffer.from(word)]), { offset: 0, scan: 1 });
    for (const collection of ["work_log", "work_plans", "work_session_notes"]) regional.seed(collection, `${word}-${collection}`, { organisationId, brandId, taskId: task.id, sessionId: session.id, about: word });
    // A row about it from before the task was given to a brand names none.
    regional.seed("work_log", `${word}-early`, { organisationId, brandId: null, taskId: task.id, about: word });
  }

  // --- What is in it ------------------------------------------------------------------------------

  /** Everything it holds, by where it is, as words that can be compared. */
  all(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [name, db] of [["control", this.control], ["eu", this.eu], ["asia", this.asia]] as const) {
      for (const [collection, rows] of db.cols) for (const [id, row] of rows) out.set(`${name}:${collection}/${id}`, JSON.stringify(row));
    }
    for (const [name, text] of this.files) out.set(`files:${name}`, text);
    for (const [name, { host }] of this.live.hosts) out.set(`hosts:${name}`, JSON.stringify(host));
    for (const [liveId, files] of this.live.files) for (const [name, { data }] of files) out.set(`live:${liveId}/${name}`, new TextDecoder().decode(data));
    for (const name of this.built.zips.keys()) out.set(`built:${name}`, "");
    for (const [name, { bytes }] of this.transcripts.parts) out.set(`transcripts:${name}`, bytes.toString("utf8"));
    for (const [region, ids] of Object.entries(this.views)) ids.forEach((id, i) => out.set(`views:${region}/${id}/${i}`, ""));
    for (const [id, docs] of [...this.search.chunks, ...this.search.manifests]) for (const [key, doc] of docs) out.set(`search:${id}/${key}`, JSON.stringify(doc));
    for (const [name, userId] of this.chats) out.set(`chats:${name}`, userId);
    for (const [name, scope] of this.memories) out.set(`memories:${name}`, JSON.stringify(scope));
    for (const [id, { about, description }] of this.addresses) out.set(`addresses:${id}`, `${about}: ${description}`);
    for (const [uid, account] of this.accounts) out.set(`accounts:${uid}`, JSON.stringify(account));
    return out;
  }

  /** The places that name a brand in any way: its id, or its word. */
  naming(brand: MadeUpBrand): string[] {
    const says = (text: string) => text.includes(brand.id) || text.includes(brand.word);
    return [...this.all()].flatMap(([where, text]) => (says(where) || says(text) ? [where] : []));
  }
}
