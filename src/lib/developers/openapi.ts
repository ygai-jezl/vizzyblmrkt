import { z } from "zod";
import { ContextRequestSchema, ContextResponseSchema, LIMITS, TimestampSchema, WebhookPayloadSchema } from "@/lib/connect/protocol";
import {
  BatchResponseSchema,
  BRAND_STOPPED,
  ErrorSchema,
  EventRequestSchema,
  EventResponseSchema,
  FieldErrorSchema,
  MeResponseSchema,
  PatchResponseSchema,
  UserIdSchema,
  UserPatchSchema,
  UserStateSchema,
  UserViewSchema,
  V2_LIMITS,
  V2_PATHS,
} from "@/lib/connect/v2/contract";
import { BATCH_ITEM_NOTES, BatchItemDocSchema, BatchRequestDocSchema, describeProperties, tidy, toJson, USER_NOTES, type Io } from "./schemas";
import { STATE_NOTES, USER_ID_NOTES } from "./userFields";
import { isSiteSignupsEnabled } from "@/lib/waitlist/siteFlags";
import { SITE_SIGNUP_LIMITS, SITE_SIGNUPS_PATH, SiteSignupReplySchema, SiteSignupRequestSchema } from "@/lib/waitlist/siteSignupContract";
import { isWorkDeliveryEnabled, isWorkKeysEnabled } from "@/lib/work/flags";
import { isListsApiEnabled } from "@/lib/lists/flags";
import { isSitesPanelEnabled, isSitesVisitsEnabled } from "@/lib/sites/flags";
import { FormSettingsSchema } from "@/lib/sites/formSettings";
import { PageRefusalReplySchema } from "@/lib/sites/words";
import { LIST_KEY_ERRORS, LIST_KEY_TOOLS, LIST_REST_READS } from "@/lib/lists/keyTools";
import { inputSchemaOf, KEY_TOOLS } from "@/lib/work/keyTools";
import { keyNote } from "@/lib/work/keys/words";
import { TRANSCRIPT_LIMITS } from "@/lib/work/sessions/transcriptWords";
import { HookEventSchema, WORK_SESSION_LIMITS } from "@/lib/work/sessions/types";
import { HOOK_ROUTES, WORK_GATE_ERRORS, WORK_REST_READS, WORK_STATUS_WORDS, WORK_TOOL_ERRORS, type WorkErrorRow } from "./workDocs";

/**
 * API v2 as an OpenAPI 3.1 document, built from the contract's Zod schemas
 * (src/lib/connect/v2/contract.ts) — so the spec, the routes and the docs can't
 * drift. What you send is the schemas' input side, what we send is their output.
 * The top-level `webhooks` describe what YouGrow sends YOU: the optional context
 * request and webhook notifications. Served at /developers/openapi.json and
 * rendered at /developers/api.
 */

type Json = Record<string, unknown>;

const kb = (bytes: number) => `${bytes / 1024} KB`;

interface Component {
  schema: z.ZodType;
  /** input: you send it; output: we send it. */
  io: Io;
  description: string;
  /** Descriptions for its properties. */
  notes?: Record<string, string>;
}

/** Every schema component, with its Zod source. The tests validate each example against these. */
export const COMPONENTS: Record<string, Component> = {
  // What you send.
  UserPatch: {
    schema: UserPatchSchema,
    io: "input",
    description:
      "Any subset of a user's state, as a JSON Merge Patch (RFC 7396): fields you send replace ours, fields you leave out stay, `null` clears one, and `steps`, `facts` and `traits` merge key by key. Unknown fields are refused.",
    notes: USER_NOTES,
  },
  BatchItem: { schema: BatchItemDocSchema, io: "input", description: "One user in a batch: their id plus the same fields as a PATCH.", notes: BATCH_ITEM_NOTES },
  BatchRequest: {
    schema: BatchRequestDocSchema,
    io: "input",
    description: `1–${V2_LIMITS.maxBatch} users. Each is checked and applied on its own, so one bad item never fails the rest.`,
  },
  EventRequest: {
    schema: EventRequestSchema,
    io: "input",
    description: "An optional milestone that journeys can start from or branch on.",
    notes: {
      event:
        "Lower-case, dot-separated, ≤ 80 chars, e.g. `report.exported`. `user.signed_up`, `onboarding.step_completed`, `user.marketing_consent_granted`, `entity.created`, `user.deleted` and `email_preferences.updated` are refused: send `signedUpAt`, `steps`, `consent`, `entities` or `subscribed`, or DELETE the user. `onboarding.completed` marks the user activated.",
      properties: `Anything useful, ≤ ${kb(V2_LIMITS.maxPropertiesBytes)} serialised.`,
      occurredAt: "When it happened (ISO 8601 with a timezone). Defaults to now.",
      idempotencyKey: "Makes a retry harmless: the same key is recorded once.",
      entityId: "The entity it happened to — one of the user's `entities`, e.g. the brand an audit ran on. A journey about one entity follows it.",
    },
  },
  SiteSignupRequest: {
    schema: SiteSignupRequestSchema,
    io: "input",
    description: "One email from your own sign-up box, for the launch your site key belongs to. Unknown fields are refused.",
    notes: {
      email: "The address to confirm and subscribe.",
      firstName: "Used in the greeting.",
      locale: "The language of their emails, e.g. `en-GB`; kept when the launch offers it.",
      source: "Where on your site they signed up, e.g. `blog/first-post`.",
      consentVersion:
        "Optional. The version of the words your form showed, as Settings › What people agree to lists it, e.g. `4` or `d1.newsletter`; kept as their proof once they confirm, and only while this YouGrow has What people agree to turned on. Never a reason to refuse the sign-up: one YouGrow doesn't have is kept as sent, and anything that isn't a version id (up to 40 letters, digits, dots, dashes or underscores, at most 6 digits alone) is read as not sent.",
    },
  },
  ContextResponse: {
    schema: ContextResponseSchema,
    io: "input",
    description: `What your context endpoint returns for one user: at most ${kb(LIMITS.maxContextBytes)}, within your timeout. Only \`asOf\` is required.`,
  },
  // What we send.
  UserState: { schema: UserStateSchema, io: "output", description: "A user's state as YouGrow holds it.", notes: STATE_NOTES },
  UserView: {
    schema: UserViewSchema,
    io: "output",
    description: "A user's state, plus what YouGrow decided: the journeys they're in and their opt-outs.",
    notes: STATE_NOTES,
  },
  PatchResponse: {
    schema: PatchResponseSchema,
    io: "output",
    description:
      "`applied: true` — saved; `user` is what we now hold, and `ignoredFields` lists any profile field (`email`, `firstName`, `lastName`, `timezone`, `locale`) whose value was invalid and so left as it was, and any fact your catalog marks as a date whose value wasn't one. `applied: false` — skipped because we hold something newer: `stale_write` (older than the stored `updatedAt`) or `deleted_later` (older than a later DELETE). Neither needs a retry.",
  },
  BatchResponse: {
    schema: BatchResponseSchema,
    io: "output",
    description:
      "How many users were applied, ignored and failed. `results` lists the items that weren't applied, and applied ones whose invalid profile fields were left as they were (`fields_ignored`); `index` is the item's position in your `users` array.",
    notes: {
      applied: "Users whose state was saved (some perhaps with `fields_ignored`, listed in `results`).",
      ignored: "Users skipped because we hold something newer (`stale_write` or `deleted_later`). Nothing to do.",
      failed: "Users not saved: `invalid` (see `fields`) — fix and resend — or `internal_error` — resend.",
    },
  },
  MeResponse: {
    schema: MeResponseSchema,
    io: "output",
    description: "The connection behind your key.",
    notes: {
      connection: "Its id, name, environment (`staging`, `production`, or null when it has none) and status.",
      keyId: "The key id you authenticated with.",
      rotating: "A new secret was issued in the last 24 hours; the previous one keeps working until then.",
    },
  },
  SiteSignupReply: {
    schema: SiteSignupReplySchema,
    io: "output",
    description:
      "`confirmation_sent` (202): the confirmation email is on its way. `already_confirmed`: already on the list. `not_sent`: nothing was sent, because a confirmation went in the last day (`recently_sent`), the address bounced or reported spam (`blocked`), or they were taken off the launch (`removed`). Show your visitor the same message whatever it says.",
  },
  SitesFormSettings: {
    schema: FormSettingsSchema,
    io: "output",
    description: "What the waitlist parts need to draw a launch's form: only what its hosted page already shows anyone.",
  },
  SitesRefusal: {
    schema: PageRefusalReplySchema,
    io: "output",
    description: "A page's request refused: `error` is a stable code, `message` what the form shows.",
  },
  EventResponse: {
    schema: EventResponseSchema,
    io: "output",
    description: "`recorded: true` — saved. `duplicate: true` — an event with this `idempotencyKey` was already recorded, so this one wasn't.",
  },
  Error: {
    schema: ErrorSchema,
    io: "output",
    description: "An error. `error` is a stable code; a 400 lists what was wrong in `fields`.",
    notes: {
      error:
        "A stable code: `invalid`, `invalid_json`, `unauthorized`, `brand_stopped`, `not_found`, `api_disabled`, `body_too_large`, `rate_limited`, `internal` or `unavailable`.",
      fields: "For `invalid`: each problem, by path.",
      message: "Sometimes: a hint in words.",
      kept: "For `brand_stopped`: the users whose no to email was kept all the same, and which fields said it.",
    },
  },
  FieldError: {
    schema: FieldErrorSchema,
    io: "output",
    description: "One problem with a request body.",
    notes: { path: "Where, e.g. `traits.plan` or `timezone`; `(body)` for the body as a whole.", message: "What's wrong." },
  },
  ContextRequest: { schema: ContextRequestSchema, io: "output", description: "What YouGrow POSTs to your context endpoint about one user." },
  WebhookPayload: { schema: WebhookPayloadSchema, io: "output", description: "What YouGrow POSTs to your webhook endpoint." },
  // Both sides.
  Timestamp: { schema: TimestampSchema, io: "input", description: "ISO 8601 with a timezone, e.g. `2026-09-25T10:00:00Z`." },
};

/** Components used on both sides of the wire (their input and output schemas are the same). */
const SHARED = new Set(["Timestamp"]);

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

function components(): Record<string, Json> {
  const out: Record<string, Json> = {};
  for (const io of ["input", "output"] as const) {
    const registry = z.registry<{ id: string }>();
    for (const [id, c] of Object.entries(COMPONENTS)) if (c.io === io || SHARED.has(id)) registry.add(c.schema, { id });
    const { schemas } = z.toJSONSchema(registry, { io, target: "draft-2020-12", uri: (id) => `#/components/schemas/${id}` });
    for (const [id, generated] of Object.entries(schemas)) {
      // "__shared" holds schemas extracted for reuse or cycles — none today; a contract change that adds some must register them.
      if (!Object.hasOwn(COMPONENTS, id)) throw new Error(`openapi: unexpected generated schema "${id}"`);
      if (out[id] && SHARED.has(id)) continue;
      const { $schema: _dialect, $id: _id, ...schema } = generated as Json;
      out[id] = tidy(schema, io);
    }
  }
  for (const [id, c] of Object.entries(COMPONENTS)) {
    const schema = out[id]!;
    schema.description = c.description;
    if (c.notes) describeProperties(schema, c.notes);
  }
  return out;
}

// ---- Examples (the tests check each one against its schema) ---------------------

const ALEX: Json = {
  userId: "user_123",
  email: "alex@example.com",
  firstName: "Alex",
  lastName: null,
  timezone: "Europe/London",
  locale: "en-GB",
  signedUpAt: "2026-09-25T09:30:00.000Z",
  consent: "soft_opt_in",
  subscribed: true,
  excluded: null,
  steps: { create_project: "2026-09-25T10:02:00.000Z" },
  facts: { projects: 1 },
  traits: { plan: "pro" },
  entities: {},
  updatedAt: "2026-09-25T10:05:00.000Z",
};

const INVALID = {
  error: "invalid",
  fields: [
    { path: "subscribed", message: "Invalid input: expected boolean, received string" },
    { path: "traits.email", message: "send email as a top-level field, not a trait" },
  ],
};

type Examples = Record<string, { summary: string; value: unknown }>;

const body = (schema: string, examples?: Examples) => ({ "application/json": { schema: ref(schema), ...(examples ? { examples } : {}) } });

function responses(): Record<string, Json> {
  return {
    Invalid: {
      description: "The body isn't valid (or the `userId` in the URL isn't): `fields` lists each problem. Fix it; don't retry it as it is.",
      content: body("Error", {
        invalid: { summary: "Invalid fields", value: INVALID },
        invalid_json: { summary: "Not JSON", value: { error: "invalid_json" } },
      }),
    },
    Unauthorized: {
      description: "The key id or secret is missing or wrong, or the connection was revoked.",
      headers: { "WWW-Authenticate": { description: 'Always `Basic realm="YouGrow API", charset="UTF-8"`.', schema: { type: "string" } } },
      content: body("Error", {
        unauthorized: {
          summary: "Wrong key id or secret",
          value: { error: "unauthorized", message: "Use HTTP Basic auth: your key id as the username, your secret as the password." },
        },
      }),
    },
    BrandStopped: {
      description:
        "Whoever runs this YouGrow stopped the brand, so nothing is kept until they start it again, but for a no to email (`subscribed: false`, `consent` taken back, or `excluded`), which `kept` names. Deleting a user still works. Don't retry: ask them, and once it is started again send every user's current state.",
      content: body("Error", {
        brand_stopped: { summary: "The brand is stopped", value: BRAND_STOPPED },
        no_kept: { summary: "The brand is stopped, and a no to email was kept", value: { ...BRAND_STOPPED, kept: [{ userId: "u_1", fields: ["subscribed"] }] } },
      }),
    },
    NotFound: {
      description: "YouGrow doesn't hold this user (never sent, or deleted) — or API v2 isn't switched on for this YouGrow.",
      content: body("Error", {
        not_found: { summary: "Unknown user", value: { error: "not_found" } },
        api_disabled: { summary: "API v2 is off here", value: { error: "api_disabled", message: "API v2 isn't enabled on this YouGrow." } },
      }),
    },
    TooLarge: {
      description: `The body is over ${kb(V2_LIMITS.maxBodyBytes)}.`,
      content: body("Error", { body_too_large: { summary: "Too large", value: { error: "body_too_large", message: `At most ${kb(V2_LIMITS.maxBodyBytes)}.` } } }),
    },
    RateLimited: {
      description: "Over the rate limit (600 requests a minute or 20,000 an hour, per key). Wait `Retry-After` seconds, then retry.",
      headers: { "Retry-After": { description: "Seconds to wait before retrying.", schema: { type: "integer", minimum: 0 } } },
      content: body("Error", { rate_limited: { summary: "Slow down", value: { error: "rate_limited" } } }),
    },
    ServerError: {
      description: "Something failed on our side. Retry with backoff (after `Retry-After`, when given) — every write is idempotent.",
      headers: { "Retry-After": { description: "Seconds to wait, when given.", schema: { type: "integer", minimum: 0 } } },
      content: body("Error", {
        internal: { summary: "500", value: { error: "internal" } },
        unavailable: { summary: "503", value: { error: "unavailable" } },
      }),
    },
  };
}

const use = (name: string) => ({ $ref: `#/components/responses/${name}` });

/** POST /api/v2/signups: a launch's site key, not a product key (LAUNCH_SITE_SIGNUPS_ENABLED; listed only while on). */
function siteSignupPath(): Json {
  const kbSite = kb(SITE_SIGNUP_LIMITS.maxBodyBytes);
  const error = (description: string, examples: Examples) => ({ description, content: body("Error", examples) });
  const shared = (name: string) => ({ $ref: `#/components/responses/${name}` });
  return {
    [SITE_SIGNUPS_PATH]: {
      post: {
        operationId: "addSiteSignup",
        tags: ["Sign-ups"],
        security: [{ siteKeyAuth: [] }],
        summary: "Add a sign-up from your own site",
        description: `Adds one email to the launch your site key belongs to and sends the confirmation email; they join the launch (its journey, broadcasts and weekly newsletter) once they confirm. One confirmation per address per launch a day; an address that bounced or reported spam is never emailed. Server to server only. ${SITE_SIGNUP_LIMITS.perMinute} calls a minute and ${SITE_SIGNUP_LIMITS.perHour} an hour per key, ${kbSite} per call.`,
        requestBody: {
          required: true,
          content: body("SiteSignupRequest", {
            minimal: { summary: "Just the email", value: { email: "sam@example.com" } },
            full: { summary: "With a name, language and source", value: { email: "sam@example.com", firstName: "Sam", locale: "en-GB", source: "blog/first-post" } },
          }),
        },
        responses: {
          "202": { description: "The confirmation email is on its way.", content: body("SiteSignupReply", { sent: { summary: "Sent", value: { status: "confirmation_sent" } } }) },
          "200": {
            description: "Nothing sent: already confirmed, or not sent and why.",
            content: body("SiteSignupReply", {
              already: { summary: "Already on the list", value: { status: "already_confirmed" } },
              recently: { summary: "Sent in the last day", value: { status: "not_sent", reason: "recently_sent" } },
              blocked: { summary: "Bounced or reported spam", value: { status: "not_sent", reason: "blocked" } },
              removed: { summary: "Taken off the launch", value: { status: "not_sent", reason: "removed" } },
            }),
          },
          "400": shared("Invalid"),
          "401": error("The site key id or secret is missing or wrong, or the key was revoked.", {
            unauthorized: {
              summary: "Wrong key id or secret",
              value: { error: "unauthorized", message: "Use HTTP Basic auth: your site key id as the username, its secret as the password." },
            },
          }),
          "404": error("Sign-ups from your site aren't switched on for this YouGrow.", {
            off: { summary: "Switched off", value: { error: "site_signups_disabled", message: "Sign-ups from your site aren't turned on for this YouGrow." } },
          }),
          "409": error("The launch is archived.", {
            closed: { summary: "Archived", value: { error: "launch_closed", message: "This launch is archived, so it takes no new sign-ups." } },
          }),
          "413": error(`The body is over ${kbSite}.`, { too_large: { summary: "Too large", value: { error: "body_too_large", message: `At most ${kbSite}.` } } }),
          "429": shared("RateLimited"),
          "503": error("The confirmation couldn't be sent, or the key couldn't be checked. Retry after `Retry-After`.", {
            email: { summary: "Email unavailable", value: { error: "email_unavailable", message: "The confirmation email couldn't be sent. Try again shortly." } },
            unavailable: { summary: "Can't check the key", value: { error: "unavailable" } },
          }),
        },
      },
    },
  };
}

/**
 * GET /api/v2/work/...: Work's reads for a person's own scripts, with their Work key as a
 * Bearer token (WORK_KEYS_ENABLED; listed only while on). Each runs the read tool of the same name,
 * so its parameters are the tool's own arguments, from the tool's schema.
 */
function workPaths(): Json {
  const errors = [...WORK_GATE_ERRORS.filter((e) => e.where === "both"), ...WORK_TOOL_ERRORS];
  const out: Json = {};
  for (const r of WORK_REST_READS) {
    const tool = KEY_TOOLS.find((t) => t.name === r.tool)!;
    const props = (inputSchemaOf(tool).properties ?? {}) as Record<string, Json>;
    const param = (name: string, where: "path" | "query") => {
      const { description, ...schema } = props[name] ?? {};
      // A task's number: REST takes it as digits, where the tool also takes text.
      const typed = name === "ref" ? { type: "integer", minimum: 1 } : schema;
      // A session's id is required in the address: the tool's "leave out for this chat's own" is MCP's alone.
      const said = where === "path" && name === "id" ? "The coding session's id (ws_ and 20 characters), as get_task's sessions give it." : description;
      // An array is sent repeated (include=tool_calls&include=tool_results); the route takes commas too.
      const array = (typed as { type?: unknown }).type === "array" ? { style: "form", explode: true } : {};
      return { name, in: where, required: where === "path", ...(typeof said === "string" ? { description: said } : {}), ...array, schema: typed };
    };
    const answers = [...WORK_GATE_ERRORS.filter((e) => e.where === "both").map((e) => e.code), ...r.refusals];
    const byStatus = new Map<number, WorkErrorRow[]>();
    for (const code of answers) {
      const e = errors.find((x) => x.code === code)!;
      byStatus.set(e.status, [...(byStatus.get(e.status) ?? []), e]);
    }
    const refusals = Object.fromEntries(
      [...byStatus].sort(([a], [b]) => a - b).map(([status, rows]) => [
        String(status),
        {
          description: WORK_STATUS_WORDS[status]!,
          ...(status === 429 || status === 503 ? { headers: { "Retry-After": { description: "Seconds to wait before trying again.", schema: { type: "integer", minimum: 0 } } } } : {}),
          content: body("Error", Object.fromEntries(rows.map((e) => [e.code, { summary: e.code, value: { error: e.code, message: e.message } }]))),
        },
      ]),
    );
    const pascal = r.tool.replace(/(^|_)([a-z])/g, (_m, _s, c: string) => c.toUpperCase());
    out[r.path] = {
      get: {
        operationId: `work${pascal}`,
        tags: ["Work"],
        security: [{ workKeyAuth: [] }],
        summary: r.summary,
        description: `The \`${r.tool}\` tool of Work's MCP server, for a script. ${tool.description}`,
        parameters: [...r.pathParams.map((p) => param(p, "path")), ...r.query.map((q) => param(q, "query"))],
        responses: {
          "200": {
            description: "The tool's answer, as JSON.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["note"],
                  properties: {
                    note: { type: "string", description: `Every answer carries it: "${keyNote(isWorkDeliveryEnabled())}"` },
                    notice: { type: "string", description: "Once the key has 7 days or fewer left: when it expires, so a script can tell its person." },
                  },
                },
              },
            },
          },
          ...refusals,
        },
      },
    };
  }
  return out;
}

/**
 * The two routes the work-hook command sends a coding session to (K's Work slice, plan section 6b):
 * its events and its transcript's parts, with the person's Work key. The only Work writes outside
 * the MCP server, and they take session events and transcript parts only.
 */
function hookPaths(): Json {
  const { $schema: _dialect, ...event } = z.toJSONSchema(HookEventSchema, { io: "input", target: "draft-2020-12" }) as Json;
  const refusal = (status: number, words: string) => [String(status), { description: words, content: body("Error") }] as const;
  const retry = { headers: { "Retry-After": { description: "Seconds to wait before trying again.", schema: { type: "integer", minimum: 0 } } } };
  const gate = [refusal(401, WORK_STATUS_WORDS[401]!), refusal(404, "Work keys aren't switched on in this copy, or Work has no such session for this key.")] as const;
  return {
    [HOOK_ROUTES.events]: {
      post: {
        operationId: "workHookEvent",
        tags: ["Work"],
        security: [{ workKeyAuth: [] }],
        summary: "A coding session's event, from the hook",
        description: `What the \`work-hook\` command in \`@yougrowai/node\` sends when Claude Code starts, stops, compacts or ends a chat: \`start\`, \`stop\`, \`compact\` or \`end\`; and from 0.6.1 \`status\`, what the chat is doing now (\`working\`, \`waiting\`, \`needs_you\` or \`failed\`, with an optional \`why\`), kept while the copy shows statuses. At most ${WORK_SESSION_LIMITS.eventBytes / 1000} KB, or ${WORK_SESSION_LIMITS.eventBytesWithSummary / 1000} KB with a summary. Only for a Claude Code key that writes back and records sessions.`,
        requestBody: { required: true, content: { "application/json": { schema: event } } },
        responses: {
          "200": { description: "The session as it stands: `{session, task, context, facts, transcript, addSession}`. `context` holds the lines the model reads first, on a start only; `facts` is what the hook prints before a compaction; `transcript` is `{on: true, nextPart, offset, minScan}` or `{on: false, why, message}`; `addSession` is true when this copy lets the hook add the session to the chat's Work calls, and left out otherwise." },
          "201": { description: "The same, for a session this event started." },
          ...Object.fromEntries([
            refusal(400, "That isn't an event the hook sends: `issues` says what's wrong."),
            ...gate,
            refusal(403, "The key isn't for Claude Code, reads only, or doesn't record sessions; or its person or brand stopped. `context` holds the one line the hook prints at start."),
            refusal(413, "The event is over its size."),
          ]),
          "429": { description: "Too many events just now, too many sessions at once, or the day's new sessions are full. `context` says which when it stops recording.", content: body("Error"), ...retry },
        },
      },
    },
    [HOOK_ROUTES.part]: {
      put: {
        operationId: "workHookTranscriptPart",
        tags: ["Work"],
        security: [{ workKeyAuth: [] }],
        summary: "A part of a coding session's transcript, from the hook",
        description: `Gzipped JSON lines, as Claude Code wrote them less what the hook leaves out, after the hook's scan; Work scans them again before it keeps them. At most ${TRANSCRIPT_LIMITS.partBytes / 1024 / 1024} MiB. Parts come in order, from 1, and a part kept already answers 200 and changes nothing.`,
        parameters: [
          { name: "id", in: "path", required: true, description: "The Work session, `ws_` and 20 letters.", schema: { type: "string", pattern: "^ws_[a-z2-7]{20}$" } },
          { name: "part", in: "path", required: true, description: "The part's number, from 1.", schema: { type: "integer", minimum: 1 } },
          { name: "X-Work-Offset", in: "header", required: true, description: "How far into Claude Code's transcript file this part reaches, in bytes.", schema: { type: "integer", minimum: 1 } },
          { name: "X-Work-Scan", in: "header", required: true, description: "The version of the scan the hook ran.", schema: { type: "integer", minimum: 0 } },
        ],
        requestBody: { required: true, content: { "application/gzip": { schema: { type: "string", contentMediaType: "application/gzip" } } } },
        responses: {
          "200": { description: "That part was kept already: `{part, kept: false, nextPart, offset}`." },
          "201": { description: "Kept: `{part, kept: true, nextPart, offset, lines, removed, serverCaught}`, where `removed` counts the hook's labels by kind and `serverCaught` what Work removed that the hook missed." },
          ...Object.fromEntries([
            refusal(400, "The part isn't Claude Code transcript lines, or names another session."),
            ...gate,
            refusal(403, "Transcripts are off for this key, this organisation, this copy or this region; or the key can't record sessions."),
            refusal(409, "The part is out of order (`nextPart` and `offset` say where Work is), the session or the day is full, or the hook is out of date: `message` holds the line that updates it."),
            refusal(413, "The part is over its size."),
          ]),
          "429": { description: "Work is keeping other parts just now: send it again after `Retry-After`.", content: body("Error"), ...retry },
        },
      },
    },
  };
}

/**
 * GET /api/v2/lists...: a brand's lists and their entries with a person's Work key
 * (LISTS_API_ENABLED, piece E; listed only while on). Each runs the list tool of the same name on
 * the key's MCP server. Never a name or an address: entries come by id with their record's id.
 */
function listsPaths(): Json {
  const gate = WORK_GATE_ERRORS.filter((e) => e.where === "both");
  const own: WorkErrorRow[] = [
    { code: "invalid_input", status: 400, message: LIST_KEY_ERRORS.cursor_bad, where: "both" },
    { code: "list_not_found", status: 404, message: LIST_KEY_ERRORS.list_not_found, where: "both" },
    { code: "entry_not_found", status: 404, message: LIST_KEY_ERRORS.entry_not_found, where: "both" },
  ];
  const pathWords: Record<string, string> = { listId: "The list's id: lst_ and 12 letters or digits.", entryId: "The entry's id: le_ and 40 hex characters." };
  const out: Json = {};
  for (const r of LIST_REST_READS) {
    const tool = LIST_KEY_TOOLS.find((t) => t.name === r.tool)!;
    const props = (inputSchemaOf(tool).properties ?? {}) as Record<string, Json>;
    const query = r.query.map((name) => {
      const { description, ...schema } = props[name] ?? {};
      return { name, in: "query", required: false, ...(typeof description === "string" ? { description } : {}), schema };
    });
    const path = r.pathParams.map((name) => ({ name, in: "path", required: true, description: pathWords[name], schema: { type: "string" } }));
    const rows = [...gate, ...own.filter((e) => e.code !== "entry_not_found" || r.tool === "entry_history").filter((e) => e.code !== "invalid_input" || r.tool === "list_entries")];
    const byStatus = new Map<number, WorkErrorRow[]>();
    for (const e of rows) byStatus.set(e.status, [...(byStatus.get(e.status) ?? []), e]);
    const refusals = Object.fromEntries(
      [...byStatus].sort(([a], [b]) => a - b).map(([status, list]) => [
        String(status),
        {
          description: status === 404 ? "Lists over API v2 aren't switched on in this copy, or there's no list or entry by that id in the key's brand." : WORK_STATUS_WORDS[status]!,
          ...(status === 429 || status === 503 ? { headers: { "Retry-After": { description: "Seconds to wait before trying again.", schema: { type: "integer", minimum: 0 } } } } : {}),
          content: body("Error", Object.fromEntries(list.map((e) => [e.code, { summary: e.code, value: { error: e.code, message: e.message } }]))),
        },
      ]),
    );
    const pascal = r.tool.replace(/(^|_)([a-z])/g, (_m, _s, c: string) => c.toUpperCase());
    out[r.path] = {
      get: {
        operationId: `lists${pascal}`,
        tags: ["Lists"],
        security: [{ workKeyAuth: [] }],
        summary: r.summary,
        description: `The \`${r.tool}\` tool of the Work key's MCP server, for a script. ${tool.description}`,
        parameters: [...path, ...query],
        responses: {
          "200": {
            description: "The tool's answer, as JSON.",
            content: { "application/json": { schema: { type: "object", required: ["note"], properties: { note: { type: "string", description: `Every answer carries it: "${keyNote(isWorkDeliveryEnabled())}"` } } } } },
          },
          ...refusals,
        },
      },
    };
  }
  return out;
}

/** GET /api/sites/form: what the waitlist parts on a brand's own page read (listed only while the parts and page keys are on). */
function sitesFormPath(): Json {
  const refused = (description: string) => ({ description, content: body("SitesRefusal") });
  return {
    "/api/sites/form": {
      get: {
        operationId: "getPageFormSettings",
        tags: ["Page components"],
        security: [],
        summary: "A launch's form settings, for the waitlist parts on a page",
        description:
          "Read by the parts from /sites.js on a brand's own page. Public: the page key in the address names the launch, and the page's Origin must be one of the brand's verified domains, or localhost as a test. The answer echoes that origin (CORS, no credentials) and is cached for a minute.",
        parameters: [
          { name: "key", in: "query", required: true, description: "The launch's page key (`ygp_…`).", schema: { type: "string" } },
          { name: "test", in: "query", required: false, description: "`1` for a part with the test attribute.", schema: { type: "string", enum: ["1"] } },
          { name: "lang", in: "query", required: false, description: "The language to draw in, when the launch offers it.", schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "The launch's form settings.", content: body("SitesFormSettings") },
          "403": refused("The page key is unknown or for another launch, or the page isn't on a verified domain."),
          "404": refused("The parts are off, the launch is gone or is a link only list, or the brand is paused."),
          "429": refused("Too many requests from this page."),
          "503": refused("YouGrow couldn't check the page just now."),
        },
      },
    },
  };
}

/** POST /api/sites/visit: one visit from the waitlist parts on a brand's own page (listed only while the parts, page keys and visits are on). */
function sitesVisitPath(): Json {
  const refused = (description: string) => ({ description, content: body("SitesRefusal") });
  const text = (description: string) => ({ type: "string", description });
  return {
    "/api/sites/visit": {
      post: {
        operationId: "countPageVisit",
        tags: ["Page components"],
        security: [],
        summary: "Count one visit to a page with the waitlist parts",
        description:
          "Sent by the parts from /sites.js once per page load, when the form settings say countVisits. Public: the page key in the address names the launch, and the page's Origin must be one of the brand's verified domains. Sent as text, so the browser needs no preflight. A test page is answered and never counted. A visit keeps its page (origin and path), its source and the browser class: no cookie, no IP address and no full referrer.",
        parameters: [
          { name: "key", in: "query", required: true, description: "The launch's page key (`ygp_…`).", schema: { type: "string" } },
          { name: "test", in: "query", required: false, description: "`1` for a part with the test attribute.", schema: { type: "string", enum: ["1"] } },
        ],
        requestBody: {
          required: true,
          content: {
            "text/plain": {
              schema: {
                type: "object",
                additionalProperties: false,
                properties: {
                  page: text("The page's address. Only its origin and path are kept, and only when it is on the page's own origin."),
                  ref: text("The page's document.referrer: where the visitor came from. Only its host is kept."),
                  ua: text("The browser's navigator.userAgent. Only its class (a browser or not) is kept."),
                  utm: {
                    type: "object",
                    additionalProperties: false,
                    properties: { source: text("utm_source"), medium: text("utm_medium"), campaign: text("utm_campaign"), content: text("utm_content"), term: text("utm_term") },
                  },
                },
              },
            },
          },
        },
        responses: {
          "204": { description: "Counted, or answered without counting for a test page or a body it can't read." },
          "403": refused("The page key is unknown, or the page isn't on a verified domain."),
          "404": { description: "Visits or page keys are off." },
          "429": refused("Too many visits from this visitor."),
          "503": refused("YouGrow couldn't check the page just now."),
        },
      },
    },
  };
}

function paths(): Json {
  return {
    ...apiPaths(),
    ...(isSiteSignupsEnabled() ? siteSignupPath() : {}),
    ...(isSitesPanelEnabled() ? sitesFormPath() : {}),
    ...(isSitesPanelEnabled() && isSitesVisitsEnabled() ? sitesVisitPath() : {}),
    ...(isWorkKeysEnabled() ? { ...workPaths(), ...hookPaths() } : {}),
    ...(isListsApiEnabled() ? listsPaths() : {}),
  };
}

function apiPaths(): Json {
  const errors = (...names: Array<[string, string]>) => Object.fromEntries(names.map(([code, name]) => [code, use(name)]));
  return {
    [V2_PATHS.user]: {
      parameters: [{ $ref: "#/components/parameters/UserId" }],
      patch: {
        operationId: "updateUser",
        tags: ["Users"],
        summary: "Send a user's state",
        description:
          "Merge a JSON Merge Patch (RFC 7396) into the user's state: fields you send replace ours, fields you leave out stay, `null` clears one, and `steps`, `facts` and `traits` merge key by key. The first write for an id creates the user. `signedUpAt` enrols them in sign-up journeys while they're inside the journey's window — checked on every write, so a retry or a late write still enrols, and when a journey goes live YouGrow enrols everyone still inside it. An invalid `email`, `firstName`, `lastName`, `timezone` or `locale` doesn't sink the write: it's left as it was and listed in `ignoredFields`. Sending the same state twice is harmless.",
        requestBody: {
          required: true,
          content: body("UserPatch", {
            signUp: {
              summary: "At sign-up",
              value: {
                signedUpAt: "2026-09-25T09:30:00Z",
                email: "alex@example.com",
                firstName: "Alex",
                timezone: "Europe/London",
                locale: "en-GB",
                consent: "soft_opt_in",
                traits: { plan: "pro" },
              },
            },
            progress: {
              summary: "Steps and facts, from a scheduled sync",
              value: { steps: { create_project: "2026-09-25T10:02:00Z" }, facts: { projects: 1 }, updatedAt: "2026-09-25T10:05:00Z" },
            },
            optOut: { summary: "Opted out in your product", value: { subscribed: false } },
            exclude: { summary: "Never email this person", value: { excluded: { reason: "staff" } } },
            clear: { summary: "Clear a field, a step and a trait", value: { lastName: null, steps: { invite_team: null }, traits: { role: null } } },
          }),
        },
        responses: {
          "200": {
            description: "Applied — or skipped because YouGrow holds something newer (`applied: false`). Neither needs a retry. A skipped write is a 200, not a 409.",
            content: body("PatchResponse", {
              applied: { summary: "Applied", value: { applied: true, user: ALEX } },
              fieldsIgnored: {
                summary: "Applied, with an invalid timezone left as it was",
                value: { applied: true, user: ALEX, ignoredFields: [{ path: "timezone", message: "not an IANA time zone, e.g. Europe/London" }] },
              },
              stale: {
                summary: "Skipped: older than the stored state",
                value: { applied: false, reason: "stale_write", storedUpdatedAt: "2026-09-25T10:05:00.000Z", user: ALEX },
              },
              deleted: { summary: "Skipped: older than a later DELETE", value: { applied: false, reason: "deleted_later", storedUpdatedAt: null } },
            }),
          },
          ...errors(["400", "Invalid"], ["401", "Unauthorized"], ["403", "BrandStopped"], ["413", "TooLarge"], ["429", "RateLimited"], ["5XX", "ServerError"]),
        },
      },
      get: {
        operationId: "getUser",
        tags: ["Users"],
        summary: "Read a user back",
        description: "The state YouGrow holds, plus the journeys they're in and any opt-outs made in YouGrow's emails. 404 when YouGrow doesn't hold them.",
        responses: {
          "200": {
            description: "The user.",
            content: body("UserView", {
              user: {
                summary: "A user in a journey",
                value: {
                  ...ALEX,
                  enrolments: [{ journeyId: "lcj_4f8a2c", status: "active", mode: "live", enrolledAt: "2026-09-25T09:30:05.000Z" }],
                  optOuts: [],
                },
              },
            }),
          },
          ...errors(["400", "Invalid"], ["401", "Unauthorized"], ["403", "BrandStopped"], ["404", "NotFound"], ["429", "RateLimited"], ["5XX", "ServerError"]),
        },
      },
      delete: {
        operationId: "deleteUser",
        tags: ["Users"],
        summary: "Erase a user",
        description:
          "Erases the profile, its events, journey progress, AI drafts and invite links. Opt-outs are kept with the email address removed — a one-way hash still matches it — so someone who unsubscribed stays unsubscribed. For 30 days a tombstone keeps only a one-way hash of your connection and user ids and the time of deletion: a later write starts a fresh person, unless its `updatedAt` is older than the deletion (`deleted_later`). Always 204, even for a user YouGrow never saw, so it's safe to repeat.",
        responses: {
          "204": { description: "Erased (or nothing to erase)." },
          ...errors(["400", "Invalid"], ["401", "Unauthorized"], ["429", "RateLimited"], ["5XX", "ServerError"]),
        },
      },
    },
    [V2_PATHS.batch]: {
      post: {
        operationId: "updateUsers",
        tags: ["Users"],
        summary: "Send many users' state",
        description: `1–${V2_LIMITS.maxBatch} users, each a \`userId\` plus the same fields as a PATCH. Each is checked and applied on its own — never all-or-nothing — so one bad item never fails the rest. A batch counts as one request against the rate limit.`,
        requestBody: {
          required: true,
          content: body("BatchRequest", {
            sync: {
              summary: "A scheduled sync",
              value: {
                users: [
                  { userId: "user_123", steps: { create_project: "2026-09-25T10:02:00Z" }, updatedAt: "2026-09-25T10:05:00Z" },
                  { userId: "user_456", facts: { projects: 0 }, updatedAt: "2026-09-25T10:00:00Z" },
                  { userId: "user_789", timezone: "Europe/Paris" },
                  { userId: "user_999", subscribed: false },
                ],
              },
            },
          }),
        },
        responses: {
          "200": {
            description: "Every item was tried. `results` lists the ones that weren't applied, and applied ones with `fields_ignored`.",
            content: body("BatchResponse", {
              mixed: {
                summary: "Two applied (one with a field ignored), one ignored, one failed",
                value: {
                  applied: 2,
                  ignored: 1,
                  failed: 1,
                  results: [
                    { index: 1, userId: "user_456", status: "ignored", reason: "stale_write" },
                    { index: 2, userId: "user_789", status: "applied", reason: "fields_ignored", fields: [{ path: "timezone", message: "not an IANA time zone, e.g. Europe/London" }] },
                    { index: 3, userId: "user_999", status: "failed", reason: "invalid", fields: [{ path: "subscribed", message: "Invalid input: expected boolean, received string" }] },
                  ],
                },
              },
            }),
          },
          "400": {
            description: `The body isn't \`{"users": [...]}\` with 1–${V2_LIMITS.maxBatch} items. (A bad item is reported in \`results\`, not here.)`,
            content: body("Error"),
          },
          ...errors(["401", "Unauthorized"], ["403", "BrandStopped"], ["413", "TooLarge"], ["429", "RateLimited"], ["5XX", "ServerError"]),
        },
      },
    },
    [V2_PATHS.me]: {
      get: {
        operationId: "getConnection",
        tags: ["Connection"],
        summary: "Check your key",
        description:
          "The connection behind the key: its name, environment and status. Call it to check your credentials, and that they're the right environment's, before you send anything. It counts against the rate limit like any request.",
        responses: {
          "200": {
            description: "The key works.",
            content: body("MeResponse", {
              production: {
                summary: "A production connection",
                value: { connection: { id: "pcn_7d2f19", name: "Acme", environment: "production", status: "active" }, keyId: "ygk_3f9a2b7c", rotating: false },
              },
            }),
          },
          ...errors(["401", "Unauthorized"], ["403", "BrandStopped"], ["404", "NotFound"], ["429", "RateLimited"], ["5XX", "ServerError"]),
        },
      },
    },
    [V2_PATHS.events]: {
      parameters: [{ $ref: "#/components/parameters/UserId" }],
      post: {
        operationId: "trackEvent",
        tags: ["Events"],
        summary: "Record a milestone",
        description:
          "Optional: journeys run on state. Record a moment that matters in itself, and a journey can start from it or branch on it. The user must exist — send their state first. Sign-ups, steps, opt-outs and deletion are state, so their v1 event names are refused.",
        requestBody: {
          required: true,
          content: body("EventRequest", {
            milestone: {
              summary: "A milestone",
              value: { event: "report.exported", properties: { format: "pdf" }, occurredAt: "2026-09-25T10:15:00Z", idempotencyKey: "export_8812" },
            },
            done: { summary: "Finished getting started (no step checklist)", value: { event: "onboarding.completed" } },
          }),
        },
        responses: {
          "200": {
            description: "Recorded — or already recorded with this `idempotencyKey`.",
            content: body("EventResponse", {
              recorded: { summary: "Recorded", value: { recorded: true, duplicate: false } },
              duplicate: { summary: "A repeat of the same idempotencyKey", value: { recorded: false, duplicate: true } },
            }),
          },
          ...errors(["400", "Invalid"], ["401", "Unauthorized"], ["403", "BrandStopped"], ["404", "NotFound"], ["413", "TooLarge"], ["429", "RateLimited"], ["5XX", "ServerError"]),
        },
      },
    },
  };
}

function webhooks(origin: string): Json {
  const keyIdHeader = {
    name: "X-YouGrow-Key-Id",
    in: "header",
    required: true,
    description: "Your connection's key id — the token's audience.",
    schema: { type: "string" },
  };
  const verify = `Verify the bearer token before trusting anything: ES256, a key from ${origin}/.well-known/jwks.json, \`iss\` = \`${origin}\`, \`aud\` = your key id, \`dir\`, \`exp\`, and \`body_sha256\` = the base64url SHA-256 of the raw body.`;
  return {
    contextRequest: {
      post: {
        operationId: "contextRequest",
        summary: "Context request",
        description: `Only while you've set a context endpoint: just before a journey acts for a user, YouGrow asks your server for their live state. Answer within your timeout (2 seconds by default, 5 at most). If it fails 3 times in a row, YouGrow uses the stored state for 15 minutes before asking again. ${verify} \`dir\` is \`context\`.`,
        security: [{ bearerAuth: [] }],
        parameters: [keyIdHeader],
        requestBody: {
          required: true,
          content: body("ContextRequest", {
            send: {
              summary: "Before an email",
              value: {
                userId: "user_123",
                purpose: "send",
                journeyId: "lcj_4f8a2c",
                nodeId: "email_2",
                entity: { id: "proj_42", kind: "project" },
                requestId: "b5c1e6d2-8a0f-4c1e-9d55-3f1a2b7c9e10",
              },
            },
          }),
        },
        responses: {
          "200": {
            description: "The user's live state.",
            content: body("ContextResponse", {
              live: {
                summary: "Steps, facts and an insight",
                value: {
                  asOf: "2026-09-25T10:00:00Z",
                  steps: [
                    { id: "create_project", label: "Create a project", done: true, doneAt: "2026-09-25T10:02:00Z" },
                    { id: "invite_team", label: "Invite your team", done: false, url: "https://app.example.com/team/invite" },
                  ],
                  nextStep: { id: "invite_team", label: "Invite your team", url: "https://app.example.com/team/invite" },
                  facts: [{ id: "projects", label: "Projects", value: 1 }],
                  insights: [{ id: "first_project", sentence: "Your first project is set up and ready for your team.", factIds: ["projects"], supportsStep: "invite_team" }],
                },
              },
              exit: { summary: "Stop email for this user", value: { asOf: "2026-09-25T10:00:00Z", exit: { reason: "staff account" } } },
            }),
          },
          "401": { description: "The token didn't verify." },
          "404": { description: "You don't know this user." },
        },
      },
    },
    webhook: {
      post: {
        operationId: "webhook",
        summary: "Webhook",
        description: `Changes your product should mirror: \`email_preferences.updated\` (an unsubscribe from one of YouGrow's emails), \`email.suppressed\` (YouGrow stopped emailing a user because their address hard-bounced or they reported an email as spam) and \`connection.test\` (the Test webhook button). API writes never trigger one. Reply 2xx within 5 seconds; anything else is retried with backoff for 24 hours, with the same \`id\`. More types may be added: reply 2xx to any you don't handle. ${verify} \`dir\` is \`webhook\`.`,
        security: [{ bearerAuth: [] }],
        parameters: [keyIdHeader],
        requestBody: {
          required: true,
          content: body("WebhookPayload", {
            unsubscribe: {
              summary: "An unsubscribe",
              value: {
                id: "wh_7c1d9e",
                type: "email_preferences.updated",
                createdAt: "2026-09-25T10:00:00Z",
                data: { userId: "user_123", category: "onboarding", subscribed: false, scope: "category", source: "list-unsubscribe" },
              },
            },
            suppressed: {
              summary: "A spam complaint",
              value: { id: "wh_2b8e4f", type: "email.suppressed", createdAt: "2026-09-25T10:00:00Z", data: { userId: "user_123", reason: "complaint" } },
            },
            test: { summary: "Test webhook", value: { id: "wh_test_1", type: "connection.test", createdAt: "2026-09-25T10:00:00Z", data: {} } },
          }),
        },
        responses: {
          "2XX": { description: "Received." },
          "401": { description: "The token didn't verify." },
        },
      },
    },
  };
}

/** The OpenAPI 3.1 document for this environment's origin. */
export function openApiSpec(origin: string): Json {
  const o = origin.replace(/\/+$/, "");
  const { $schema: _dialect, ...userId } = toJson(UserIdSchema, "input");
  return {
    openapi: "3.1.0",
    info: {
      title: "YouGrow API",
      version: "2.0.0",
      summary: "Send your users' state to YouGrow lifecycle journeys.",
      description: [
        "Your server sends YouGrow each user's **current state** — who they are, when they signed up, which onboarding steps they've done, facts about their account, and whether they've opted out. YouGrow keeps it and decides the rest: who enters which journey, what to send and when.",
        "",
        "- **Authentication:** HTTP Basic over HTTPS — your key id (`ygk_…`) as the username and your secret (`ygs_…`) as the password. After you rotate the secret, the previous one works for 24 hours.",
        "- **Writes are JSON Merge Patches** (RFC 7396): fields you send replace ours, fields you leave out stay, `null` clears one, and `steps`, `facts` and `traits` merge key by key. Sending the same state twice is harmless, so any write can be retried.",
        "- **Out-of-order writes:** send `updatedAt` (when you read the state), and a write older than the newest one applied is skipped: `200 {\"applied\": false, \"reason\": \"stale_write\"}` — a success, not a conflict.",
        `- **Limits:** 600 requests a minute and 20,000 an hour per key (a batch counts as one), ${kb(V2_LIMITS.maxBodyBytes)} per request, ${V2_LIMITS.maxBatch} users per batch.`,
        "- **Errors:** a `400` lists each problem in `fields` — fix it rather than retry. Retry a `429` after `Retry-After`, and a `5xx` or a network error with backoff. Where API v2 isn't switched on, every endpoint answers `404 api_disabled`. While a brand is stopped, every endpoint but deleting a user answers `403 brand_stopped`, and keeps nothing but a no to email.",
        "- **What YouGrow sends you** — the context request and webhooks — is under Webhooks. Each carries an ES256 JWT for you to verify.",
        "",
        `Guides and examples: ${o}/developers. API v1 (\`POST /api/v1/events\`, HMAC-signed) was removed on 2026-09-25.`,
      ].join("\n"),
    },
    externalDocs: { description: "Developer docs", url: `${o}/developers/users` },
    servers: [{ url: o }],
    security: [{ basicAuth: [] }],
    tags: [
      { name: "Users", description: "Send each user's current state, read it back, or erase it." },
      { name: "Events", description: "Optional milestones." },
      { name: "Connection", description: "Check the key you're using." },
      ...(isSiteSignupsEnabled() ? [{ name: "Sign-ups", description: "Add sign-ups from your own site to a launch, with its site key." }] : []),
      ...(isSitesPanelEnabled() ? [{ name: "Page components", description: "What the waitlist parts on a brand's own page read, with its page key." }] : []),
      ...(isWorkKeysEnabled()
        ? [
            {
              name: "Work",
              description:
                "Read a team's Work list with a person's Work key: the tasks they see, one task, its plans, the Log, decisions and coding sessions. Coding agents write back through Work's MCP server; the only writes here are the two routes the work-hook command sends a coding session's events and transcript to.",
            },
          ]
        : []),
      ...(isListsApiEnabled()
        ? [{ name: "Lists", description: "Read a brand's lists, their stages and their entries with a person's Work key. Reads only, and never a name or an address." }]
        : []),
    ],
    paths: paths(),
    webhooks: webhooks(o),
    components: {
      schemas: components(),
      parameters: {
        UserId: { name: "userId", in: "path", required: true, description: USER_ID_NOTES, schema: userId, example: "user_123" },
      },
      responses: responses(),
      securitySchemes: {
        basicAuth: {
          type: "http",
          scheme: "basic",
          description: "Username: your key id (`ygk_…`). Password: your secret (`ygs_…`). HTTPS only. After a rotation, the previous secret works for 24 hours.",
        },
        ...(isSiteSignupsEnabled()
          ? {
              siteKeyAuth: {
                type: "http",
                scheme: "basic",
                description: "For POST /api/v2/signups only. Username: a launch's site key id (`ygl_…`). Password: its secret (`ygls_…`). HTTPS only, from your server.",
              },
            }
          : {}),
        ...(isWorkKeysEnabled()
          ? {
              workKeyAuth: {
                type: "http",
                scheme: "bearer",
                description: `For /api/v2/work${isListsApiEnabled() ? " and /api/v2/lists" : ""} only: a person's Work key (\`ygw_…\`), made on Work keys in the app, as \`Authorization: Bearer\`. It reads what its person sees in Work. HTTPS only, from your own computer.`,
              },
            }
          : {}),
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: `On YouGrow's requests to you: an ES256 JWT. Verify it with the public keys at ${o}/.well-known/jwks.json — \`iss\` = \`${o}\`, \`aud\` = your key id, \`dir\` = \`context\` or \`webhook\`, \`exp\`, and \`body_sha256\` = the base64url SHA-256 of the raw body.`,
        },
      },
    },
  };
}
