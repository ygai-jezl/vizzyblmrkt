/**
 * What each operation sends to YouGrow's API v2. Nothing here needs n8n, so YouGrow's own tests read this
 * file too and answer every call with the real API (src/lib/connect/n8nPackage.test.ts in the same repo).
 */

/** The most users YouGrow takes in one call. */
export const GROUP_SIZE = 100;

export interface Call {
	/** What YouGrow's answer always holds. A deletion is answered with nothing at all. */
	answers?: 'applied' | 'recorded' | 'results';
	method: 'PATCH' | 'POST' | 'DELETE';
	/** Under `/api/v2/`. */
	path: string;
	body?: Record<string, unknown>;
}

/** What someone filled in for one user, as the node's fields hold it. A field they didn't add isn't there. */
export interface UserFields {
	email?: unknown;
	facts?: { fact?: Array<{ id?: unknown; value?: unknown }> };
	firstName?: unknown;
	lastName?: unknown;
	marketingConsent?: unknown;
	signedUpAt?: unknown;
	steps?: { step?: Array<{ doneAt?: unknown; id?: unknown }> };
	timezone?: unknown;
}

export interface EventFields {
	happenedAt?: unknown;
	properties?: { property?: Array<{ name?: unknown; value?: unknown }> };
}

/** Reads a date as ISO 8601 with its offset, or gives null when it can't. */
export type ReadDate = (value: unknown) => string | null;

/** Something to change in the node before YouGrow can take it. The node shows the words as they are. */
export class FieldProblem extends Error {
	constructor(
		message: string,
		readonly description?: string,
	) {
		super(message);
	}
}

/** A value as an error shows it. Errors stay in saved runs and go out in people's alerts, so a long one is cut. */
function shown(value: unknown): string {
	const words = String(value);
	return `"${words.length > 40 ? `${words.slice(0, 40)}...` : words}"`;
}

/**
 * Text with something in it. An empty field, or one whose expression came to nothing, says nothing. A whole list
 * or object is refused: as a User ID, "[object Object]" would make everyone the same person.
 */
function text(value: unknown, field: string): string | undefined {
	if (value === null || value === undefined) return undefined;
	const isDate = value instanceof Date && !Number.isNaN(value.getTime());
	const words = isDate ? value.toISOString() : String(value).trim();
	if (Array.isArray(value) || words === '[object Object]') {
		throw new FieldProblem(`${field} is a list or an object. Give it one value from inside it.`);
	}
	return words || undefined;
}

/**
 * A fact or property as YouGrow keeps it. n8n's fields hold text, so 12, 12.50 and true are read as what they are,
 * and a time gets the zone YouGrow needs.
 */
function plain(
	value: unknown,
	field: string,
	read: ReadDate,
): string | number | boolean | undefined {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'number') {
		if (Number.isFinite(value)) return value;
		// Sent on, it would arrive as nothing at all, and clear what YouGrow has.
		throw new FieldProblem(`${field} came out as ${value}, not a number. Check its expression.`);
	}
	const words = text(value, field);
	if (words === undefined) return undefined;
	if (words === 'true' || words === 'false') return words === 'true';
	if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(words)) return Number(words);
	return /^\d{4}-\d{2}-\d{2}[T ]\d/.test(words) ? (read(words) ?? words) : words;
}

/**
 * Whether they said yes to marketing. No answer is a no: a form leaves out a box nobody ticked, and a sheet leaves
 * its cell empty. An answer that is neither is refused: read as a yes it could email people who never agreed, and as
 * a no it would hide a mistake.
 */
function consent(value: unknown, userId: string): 'consent' | 'none' {
	const whole = typeof value === 'object' && value !== null;
	const said = whole ? undefined : String(value ?? '').trim();
	if (said !== undefined && /^(true|yes|on|1)$/i.test(said)) return 'consent';
	if (said !== undefined && /^(false|no|off|0)?$/i.test(said)) return 'none';
	throw new FieldProblem(
		`Marketing Consent of user ${userId} is ${whole ? 'a list or an object' : shown(value)}, not a clear yes or no. Give it true or false. For a field in n8n's own form, use {{ $json['Your field']?.includes('Yes, email me') }}, with the words of the answer that is a yes.`,
	);
}

function date(value: unknown, field: string, userId: string, read: ReadDate): string {
	const iso = read(value);
	if (iso) return iso;
	throw new FieldProblem(
		`${field} of user ${userId} is ${shown(value)}, which YouGrow can't read. It takes dates like 2026-01-05 or 2026-01-05T10:00:00Z.`,
	);
}

/** `batch`, `.` and `..` mean something else in an address. The rest is what an expression with nothing in it gives. */
const NOT_AN_ID = new Set(['batch', '.', '..', 'undefined', 'null', 'NaN', 'true', 'false']);

/** The user's id, and as part of an address. */
export function userPath(value: unknown): { id: string; path: string } {
	const id = text(value, 'User ID');
	if (!id)
		throw new FieldProblem('User ID is empty. Use your own ID for the user, which never changes.');
	if (NOT_AN_ID.has(id))
		throw new FieldProblem(
			`User ID can't be "${id}". Use your own ID for the user, which never changes.`,
		);
	return { id, path: `users/${encodeURIComponent(id)}` };
}

/**
 * One user's state, or nothing when every field came out empty. An empty field is left out, so YouGrow keeps what it
 * has. An empty date for a step means they haven't finished it.
 */
export function userPatch(
	id: string,
	fields: UserFields,
	read: ReadDate,
): Record<string, unknown> | undefined {
	if (!Object.keys(fields).length)
		throw new FieldProblem('There is nothing to send for this user. Add a field, such as Email.');
	const patch: Record<string, unknown> = {};
	const set = (key: string, value: unknown) => {
		if (value !== undefined) patch[key] = value;
	};
	set('email', text(fields.email, 'Email'));
	set('firstName', text(fields.firstName, 'First Name'));
	set('lastName', text(fields.lastName, 'Last Name'));
	set('timezone', text(fields.timezone, 'Time Zone'));
	if (text(fields.signedUpAt, 'Signed Up At'))
		set('signedUpAt', date(fields.signedUpAt, 'Signed Up At', id, read));
	if ('marketingConsent' in fields) set('consent', consent(fields.marketingConsent, id));
	const steps = (fields.steps?.step ?? []).flatMap(({ id: step, doneAt }) => {
		const name = text(step, 'Step ID');
		const field = `Done At for ${name}`;
		return name && text(doneAt, field) ? [[name, date(doneAt, field, id, read)]] : [];
	});
	if (steps.length) set('steps', Object.fromEntries(steps));
	const facts = named(fields.facts?.fact, 'Fact ID', (one) => one.id, read);
	if (facts) set('facts', facts);
	return Object.keys(patch).length ? patch : undefined;
}

/** Facts and properties by name. One with no name, or no value, is left out. */
function named<T extends { value?: unknown }>(
	list: T[] | undefined,
	field: string,
	nameOf: (one: T) => unknown,
	read: ReadDate,
): Record<string, unknown> | undefined {
	const kept = (list ?? []).flatMap((one) => {
		const name = text(nameOf(one), field);
		const value = name ? plain(one.value, `The value of ${name}`, read) : undefined;
		return value === undefined ? [] : [[name, value]];
	});
	return kept.length ? Object.fromEntries(kept) : undefined;
}

/**
 * One user, or nothing when every field came out empty. An answer about marketing goes with its time, so an older yes
 * that arrives late never writes over a newer no. Anything else goes without: YouGrow leaves a late write out whole,
 * and a sign up that lands just after a finished step would be lost.
 */
export function updateCall(
	userId: unknown,
	fields: UserFields,
	now: string,
	read: ReadDate,
): Call | undefined {
	const { id, path } = userPath(userId);
	const patch = userPatch(id, fields, read);
	if (!patch) return undefined;
	const body = patch.consent ? { ...patch, updatedAt: now } : patch;
	return { answers: 'applied', method: 'PATCH', path, body };
}

/** One user in a group. `updatedAt` keeps a long list from writing over something newer. */
export function groupUser(
	userId: unknown,
	fields: UserFields,
	now: string,
	read: ReadDate,
): Record<string, unknown> | undefined {
	const { id } = userPath(userId);
	const patch = userPatch(id, fields, read);
	return patch && { userId: id, ...patch, updatedAt: now };
}

/**
 * Refuses one User ID for two people, such as "app-" from an expression that came out empty: YouGrow would keep only
 * the last of them. The email tells them apart.
 */
export function onePersonEach(): (user: Record<string, unknown>) => void {
	const emails = new Map<unknown, string>();
	return ({ email, userId }) => {
		if (typeof email !== 'string') return;
		const theirs = email.toLowerCase();
		if ((emails.get(userId) ?? theirs) !== theirs)
			throw new FieldProblem(
				`Two people came in with the User ID ${shown(userId)}. Give each user their own.`,
			);
		emails.set(userId, theirs);
	};
}

export const groupCall = (users: Array<Record<string, unknown>>): Call => ({
	answers: 'results',
	method: 'POST',
	path: 'users/batch',
	body: { users },
});

interface FieldRefusal {
	path: string;
	message: string;
}

/** What YouGrow says of one user. */
export interface UserAnswer {
	applied?: boolean;
	/** Fields it couldn't read. It left those as they were, and took the rest. */
	ignoredFields?: FieldRefusal[];
	reason?: string;
}

/** What YouGrow says of a group. It names only the users it didn't simply add or update. */
export interface GroupAnswer {
	results?: Array<{
		index: number;
		status: 'applied' | 'failed' | 'ignored';
		reason?: string;
		fields?: FieldRefusal[];
	}>;
}

/** What became of one user. Not what YouGrow has of them, which would go on to every step and AI agent after this. */
export type Outcome = {
	userId: string;
	status: 'applied' | 'failed' | 'ignored';
	reason?: string;
};

const listed = (fields: FieldRefusal[]) => fields.map((f) => `${f.path}: ${f.message}`).join(', ');

function outcome(
	userId: string,
	status: Outcome['status'],
	reason?: string,
	fields: FieldRefusal[] = [],
): Outcome {
	const why = fields.length ? listed(fields) : reason;
	return {
		userId,
		// Without their email they'd never hear from YouGrow, so one it couldn't read is no success.
		status: fields.some((f) => f.path === 'email') ? 'failed' : status,
		...(why ? { reason: why } : {}),
	};
}

/** What became of a user sent on their own. */
export function userResult(userId: string, answer: UserAnswer): Outcome {
	const status = answer.applied ? 'applied' : 'ignored';
	const result = outcome(userId, status, answer.reason, answer.ignoredFields);
	if (result.status !== 'failed') return result;
	throw new FieldProblem(
		"YouGrow can't read this user's email",
		`${result.reason}. The rest of what you sent is in.`,
	);
}

/** A user whose every field came out empty. Nothing is sent, and nothing changes. */
export const nothingNew = (userId: string): Outcome =>
	outcome(userId, 'ignored', 'every field came out empty');

/** What became of each user in a group, in the order they were sent. */
export function groupResults(
	users: Array<Record<string, unknown>>,
	answer: GroupAnswer,
): Outcome[] {
	const said = new Map((answer.results ?? []).map((result) => [result.index, result]));
	return users.map((user, index) => {
		const { status = 'applied', reason, fields } = said.get(index) ?? {};
		return outcome(String(user.userId), status, reason, fields);
	});
}

/** Our own words for a call YouGrow turned down, where they say more than n8n's words for the status. */
export function refusalWords(
	code: string,
	answer: unknown,
): { message: string; description: string } | undefined {
	const { error, fields } = (answer ?? {}) as { error?: string; fields?: FieldRefusal[] };
	if (code === '400' && fields?.length) {
		return {
			message: `YouGrow can't take ${fields.map((f) => f.path).join(', ')}`,
			description: fields.map((f) => `${f.path}: ${f.message}`).join('\n'),
		};
	}
	if (code === '401') {
		return {
			message: "The Key ID or the Secret isn't right",
			description:
				'Copy both again from the product in YouGrow. You can make a new secret there at any time.',
		};
	}
	if (code === '403' && error === 'brand_stopped') {
		return {
			message: 'This brand is stopped in YouGrow',
			description:
				'Ask whoever runs YouGrow to start it again. Until then it still deletes users and keeps a no to marketing, and nothing else you send. Once it runs again, send every user with Create or Update Many.',
		};
	}
	if (code === '404' && error === 'not_found') {
		return {
			message: "YouGrow doesn't know this user yet",
			description: 'Send them first, with Create or Update on User.',
		};
	}
	if (code === '404' && error === 'api_disabled') {
		return {
			message: "This copy of YouGrow doesn't take users from products yet",
			description: 'Ask whoever runs it to turn on its API.',
		};
	}
	if (code === '404') return NOT_YOUGROW;
	if (code === '429') {
		return {
			message: 'YouGrow takes 600 calls a minute',
			description:
				'For a list of users, use Create or Update Many, which sends 100 in each call. For many events, put Loop Over Items and a Wait before this node. A new run would record the events that went in already once more.',
		};
	}
	return undefined;
}

const NOT_YOUGROW = {
	message: "There's no YouGrow at that address",
	description: 'Check YouGrow Address in the credential. It is https://yougrow.ai for most people.',
};

/** Refuses an answer that isn't YouGrow's: some sites say yes to any address, and it would look as if it worked. */
export function checkAnswer({ answers }: Call, answer: unknown): void {
	const whole = typeof answer === 'object' && answer !== null;
	if (answers ? !(whole && answers in answer) : answer)
		throw new FieldProblem(NOT_YOUGROW.message, NOT_YOUGROW.description);
}

export function deleteCall(userId: unknown): Call {
	return { method: 'DELETE', path: userPath(userId).path };
}

/** Where in n8n an event came from. */
export interface Run {
	/** When the node began, which a second try keeps. */
	began: string;
	executionId?: string;
	item: number;
	nodeId: string;
	runIndex: number;
	workflowId?: string;
}

/**
 * The same for a second try of one run, and for no other, so YouGrow records the event once. The time is there because
 * an n8n that is set up again counts its runs from 1 again. What differs most comes first, since YouGrow keeps 128
 * characters. With no run to name there's no key: two runs at one moment would be taken for one.
 */
export function eventKey({
	began,
	executionId,
	item,
	nodeId,
	runIndex,
	workflowId,
}: Run): string | undefined {
	if (!executionId) return undefined;
	const parts = ['n8n', item, runIndex, executionId, Date.parse(began), nodeId, workflowId ?? ''];
	return parts.join(':').slice(0, 128);
}

export function eventCall(
	userId: unknown,
	event: unknown,
	fields: EventFields,
	run: Run,
	read: ReadDate,
): Call {
	const { id, path } = userPath(userId);
	const name = text(event, 'Event');
	if (!name) throw new FieldProblem('Event is empty. Name what happened, such as report.exported.');
	const properties = named(fields.properties?.property, 'Name', (one) => one.name, read);
	const idempotencyKey = eventKey(run);
	return {
		answers: 'recorded',
		method: 'POST',
		path: `${path}/events`,
		body: {
			event: name,
			...(properties ? { properties } : {}),
			...(text(fields.happenedAt, 'Happened At')
				? { occurredAt: date(fields.happenedAt, 'Happened At', id, read) }
				: {}),
			...(idempotencyKey ? { idempotencyKey } : {}),
		},
	};
}

/** `https://`, or plain `http://` for a copy on this computer: the secret goes with every call. */
export function apiAddress(value: unknown): string {
	const address = (text(value, 'YouGrow Address') ?? '').replace(/\/+$/, '');
	if (/^https:\/\/[^/]/.test(address) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(address))
		return `${address}/api/v2/`;
	throw new FieldProblem('YouGrow Address in the credential needs to start with https://');
}
