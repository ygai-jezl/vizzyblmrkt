import { N8N_NAMES } from "./n8nNames";
import { V2_LIMITS, V2_PATHS } from "./v2/contract";

/**
 * Built with n8n (N8N_CONNECT_ENABLED, Work task 85): the nodes a person pastes onto their n8n canvas to
 * send their product's users to YouGrow. One place, so Connect a product, the /developers/n8n guide and
 * the help page always give the same ones.
 *
 * They are n8n's own nodes, nothing to install: Edit Fields, where a person drags their own fields, and
 * HTTP Request, which calls API v2. None holds the secret or a credential: a person makes one Basic Auth
 * credential in n8n and picks it. Fixed versions, so a paste means the same on every n8n that has them.
 */
export const N8N_NODE_TYPES = {
  fields: { type: "n8n-nodes-base.set", typeVersion: 3.4 },
  http: { type: "n8n-nodes-base.httpRequest", typeVersion: 4.2 },
  code: { type: "n8n-nodes-base.code", typeVersion: 2 },
} as const;

/** A node as n8n copies one: what it does, and where it sits. */
export interface N8nNode {
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  parameters: Record<string, unknown>;
  onError?: "continueRegularOutput";
  retryOnFail?: true;
  maxTries?: number;
  waitBetweenTries?: number;
  notes?: string;
  notesInFlow?: true;
}

/** What n8n puts on the clipboard when someone copies nodes, and takes back on a paste. */
export interface N8nPaste {
  nodes: N8nNode[];
  connections: Record<string, { main: Array<Array<{ node: string; type: "main"; index: 0 }>> }>;
}

/** The space n8n leaves between two nodes in a row. */
const GAP = 220;

/** Nodes in a row, each joined to the next. */
function row(nodes: Array<Omit<N8nNode, "position">>): N8nPaste {
  return {
    nodes: nodes.map((n, i) => ({ ...n, position: [i * GAP, 0] })),
    connections: Object.fromEntries(nodes.slice(1).map((n, i) => [nodes[i]!.name, { main: [[{ node: n.name, type: "main", index: 0 }]] }])),
  };
}

/** The line that is filled in already: when the first node ran. A second try keeps it, as only the call is tried again. */
const SENT_AT = "sentAt";
/** That time, or now where someone took the line out. */
const sentAt = `($json.${SENT_AT} || $now.toISO())`;

/**
 * Edit Fields, with one line for each value, for a person to drag their own field onto. Those lines start empty:
 * n8n adds a dropped field to what a line already holds. All text, the date too: a date field hands the next node
 * a live date, which n8n's expressions can't read once the workflow is published, though they can while it's being
 * tested. n8n gives a line the kind of what is dropped on it, so a number stays a number.
 */
function fieldsNode(name: string, fields: readonly string[], notes: string): Omit<N8nNode, "position"> {
  return {
    name,
    ...N8N_NODE_TYPES.fields,
    parameters: {
      assignments: {
        assignments: fields.map((field) => ({ id: `yougrow-${field}`, name: field, type: "string", value: field === SENT_AT ? "={{ $now.toISO() }}" : "" })),
      },
      options: { ignoreConversionErrors: true },
    },
    notes,
    notesInFlow: true,
  };
}

/** HTTP Request with the person's own Basic Auth credential, which they pick in n8n. */
const signedIn = { authentication: "genericCredentialType", genericAuthType: "httpBasicAuth" };

/** Whether there is an id to write to. A whole group of fields isn't one: as text, everyone's would be the same. */
const hasId = (item: string) => `${item}.id && typeof ${item}.id !== 'object'`;

/** The first word of a name, or nothing when it isn't text: a group of fields would greet them as "[object". */
const firstNameOf = (value: string) => `(typeof ${value} === 'string' && ${value}.trim().split(' ')[0]) || undefined`;

/**
 * One person's address in API v2, or words in its place: n8n shows them and calls nothing. They say what to do, or
 * are n8n's own when it couldn't work out something on the first node.
 */
const personUrl = (origin: string, needs: string, missing: string) =>
  `={{ ${needs} ? '${origin}${V2_PATHS.user.replace("{userId}", "")}' + encodeURIComponent($json.id) : ($json.error || '${missing}') }}`;

/**
 * A date as our API takes it, from what a person dragged: 2026-01-05, with or without a time, which is UTC when it
 * names no zone. The quote marks are n8n's, around a live date from a database step. Anything else becomes null,
 * which our API refuses by name, so a date like 05/01/2026 is never read as the wrong month.
 */
const dateOf = (value: string) =>
  `(/^"?\\d{4}-\\d{2}-\\d{2}/.test(${value}) ? DateTime.fromISO(String(${value}).replaceAll('"', '').replace(' ', 'T'), { zone: 'utc' }).toISO() : null)`;

/**
 * What a person put on a line of the first node, before n8n works it out: '' or '=' when they left it empty, undefined
 * when they deleted it. What it comes to can't say so, as a field of theirs with no value may be empty text too.
 */
const lineOf = (node: string, field: string) => `$('${node}').params.assignments.assignments.find((line) => line.name === '${field}')?.value`;

/** Whether the product asks about marketing email: someone's answer was dragged on. */
const asks = (node: string) => `!['', '=', undefined].includes(${lineOf(node, "marketing")})`;

/** Only a clear yes is a yes. No value at all is a no: forms and tables such as Airtable's leave out a box nobody ticked. */
const answerOf = (value: string) => `/^(true|yes|on|1)$/i.test(${value}) ? 'consent' : 'none'`;

/** Never stops the person's own workflow: what went wrong is in the output, and the workflow carries on. */
const carriesOn = { onError: "continueRegularOutput" } as const;
/** A call that doesn't either, and takes twelve seconds at most. */
const callCarriesOn = { ...carriesOn, retryOnFail: true, maxTries: 2, waitBetweenTries: 1000 } as const;

/**
 * Two nodes for the step where someone signs up. When YouGrow can't be reached or refuses, the second tries once more
 * and lets the sign up carry on. With no date dragged on, they signed up now. The call says when it was first made,
 * so YouGrow drops a late one, and never puts an old answer about marketing email over a newer one.
 */
export function n8nSignUpNodes(origin: string): N8nPaste {
  return row([
    { ...fieldsNode(N8N_NAMES.person, ["id", "email", "name", "signedUpAt", "marketing", SENT_AT], "Drag your own id, email, name and sign up date here"), ...carriesOn },
    {
      name: N8N_NAMES.send,
      ...N8N_NODE_TYPES.http,
      parameters: {
        method: "PATCH",
        url: personUrl(origin, `${hasId("$json")} && $json.email`, `Drag your own id and email onto ${N8N_NAMES.person}`),
        ...signedIn,
        sendBody: true,
        specifyBody: "json",
        jsonBody: `={{ JSON.stringify({
  email: $json.email,
  firstName: ${firstNameOf("$json.name")},
  signedUpAt: ['', '='].includes(${lineOf(N8N_NAMES.person, "signedUpAt")}) ? ${sentAt} : $json.signedUpAt ? ${dateOf("$json.signedUpAt")} : undefined,
  consent: ${asks(N8N_NAMES.person)} ? (${answerOf("$json.marketing")}) : undefined,
  updatedAt: ${sentAt}
}) }}`,
        options: { timeout: 5000 },
      },
      ...callCarriesOn,
    },
  ]);
}

/**
 * Two nodes for what someone does later: a step they finished, or a new answer about marketing email. They carry no
 * sign up date, so no one is dated again and gets a late welcome. A step that comes with no answer says nothing about
 * marketing email, so finishing one never takes back a yes. An answer says when it was given, so an older one never
 * takes its place. A step alone doesn't: YouGrow drops a sign up older than what it holds, and that one may land second.
 */
export function n8nChangeNodes(origin: string): N8nPaste {
  return row([
    { ...fieldsNode(N8N_NAMES.changed, ["id", "step", "marketing", SENT_AT], "Drag the same id you send for a sign up here, then what changed"), ...carriesOn },
    {
      name: N8N_NAMES.update,
      ...N8N_NODE_TYPES.http,
      parameters: {
        method: "PATCH",
        url: personUrl(origin, `${hasId("$json")} && ($json.step || ${asks(N8N_NAMES.changed)})`, `Drag your own id and what changed onto ${N8N_NAMES.changed}`),
        ...signedIn,
        sendBody: true,
        specifyBody: "json",
        jsonBody: `={{ JSON.stringify({
  steps: $json.step ? { [$json.step]: ${sentAt} } : undefined,
  ...(${asks(N8N_NAMES.changed)} && !($json.step && [null, ''].includes($json.marketing))
    ? { consent: ${answerOf("$json.marketing")}, updatedAt: ${sentAt} }
    : {})
}) }}`,
        options: { timeout: 5000 },
      },
      ...callCarriesOn,
    },
  ]);
}

/**
 * Makes the groups the batch call takes. It stops with plain words when nothing was dragged, no one has a sign up
 * date or one can't be read, so no one is missed without a word and no one gets a late welcome.
 */
const GROUPS_CODE = `// Makes groups of ${V2_LIMITS.maxBatch} people, the most YouGrow takes in one call.
const readAt = $now.toISO();
// No id or no email: no one YouGrow could write to.
const people = $input.all().map((item) => item.json).filter((p) => ${hasId("p")} && p.email);
if (!people.length) throw new Error('No one here has an id and an email. Drag your own fields onto ${N8N_NAMES.everyone}.');
if (${lineOf(N8N_NAMES.everyone, "signedUpAt")} !== undefined && !people.some((p) => p.signedUpAt)) {
  throw new Error("Drag your real sign up date onto signedUpAt in ${N8N_NAMES.everyone}. If you don't keep one, delete that line there.");
}
const asks = ${asks(N8N_NAMES.everyone)};
const users = people.map((p) => {
  const signedUpAt = p.signedUpAt ? ${dateOf("p.signedUpAt")} : undefined;
  if (signedUpAt === null) {
    throw new Error(\`YouGrow can't read "\${p.signedUpAt}", the sign up date of \${p.id}. It takes dates like 2026-01-05.\`);
  }
  const firstName = ${firstNameOf("p.name")};
  const consent = asks ? (${answerOf("p.marketing")}) : undefined;
  return { userId: String(p.id), email: p.email, firstName, signedUpAt, consent, updatedAt: readAt };
});
const groups = [];
for (let i = 0; i < users.length; i += ${V2_LIMITS.maxBatch}) groups.push({ json: { users: users.slice(i, i + ${V2_LIMITS.maxBatch}) } });
return groups;`;

/** Three nodes for the people a product already has, run by hand after the step that reads them all. Safe to run again. */
export function n8nEveryoneNodes(origin: string): N8nPaste {
  return row([
    fieldsNode(N8N_NAMES.everyone, ["id", "email", "name", "signedUpAt", "marketing"], "Drag your own id, email, name and real sign up date here"),
    { name: N8N_NAMES.groups, ...N8N_NODE_TYPES.code, parameters: { jsCode: GROUPS_CODE } },
    {
      name: N8N_NAMES.sendEveryone,
      ...N8N_NODE_TYPES.http,
      parameters: {
        method: "POST",
        url: `${origin}${V2_PATHS.batch}`,
        ...signedIn,
        sendBody: true,
        specifyBody: "json",
        jsonBody: "={{ JSON.stringify({ users: $json.users }) }}",
        // One call a second keeps well under the limit for one key.
        options: { batching: { batch: { batchSize: 1, batchInterval: 1000 } }, timeout: 60000 },
      },
      retryOnFail: true,
      maxTries: 3,
      waitBetweenTries: 5000,
    },
  ]);
}

/**
 * Two nodes for the step that deletes someone's account. Unlike a sign up this one stops with an error, after
 * five tries, so n8n lists the run as failed and a person can run it again: no one stays here by mistake.
 */
export function n8nRemoveNodes(origin: string): N8nPaste {
  return row([
    fieldsNode(N8N_NAMES.deleted, ["id"], "Drag the same id you send for a sign up here"),
    {
      name: N8N_NAMES.remove,
      ...N8N_NODE_TYPES.http,
      parameters: {
        method: "DELETE",
        url: personUrl(origin, hasId("$json"), `Drag your own id onto ${N8N_NAMES.deleted}`),
        ...signedIn,
        options: { timeout: 10000 },
      },
      retryOnFail: true,
      maxTries: 5,
      waitBetweenTries: 5000,
    },
  ]);
}

/** Nodes as the text a person copies and pastes onto their canvas. */
export const n8nPasteText = (paste: N8nPaste): string => JSON.stringify(paste, null, 2);
