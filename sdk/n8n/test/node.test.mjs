// The built node, run as n8n runs it, with YouGrow's answers made up. Every person here is made up too.
// What YouGrow's real API says to these calls is tested in the app: src/lib/connect/n8nPackage.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { DateTime } = require('luxon');
const { NodeApiError } = require('n8n-workflow');
const { YouGrowApi } = require('../dist/credentials/YouGrowApi.credentials.js');
const { refusalWords } = require('../dist/nodes/YouGrow/calls.js');
const {
	eventFields,
	eventOperations,
	userFields,
	userOperations,
} = require('../dist/nodes/YouGrow/descriptions.js');
const { YouGrow } = require('../dist/nodes/YouGrow/YouGrow.node.js');

const NODE = {
	id: 'node-1',
	name: 'YouGrow',
	type: '@yougrowai/n8n-nodes-yougrow.youGrow',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

/** One of the fields under Additional Fields. */
const option = (fields, name) =>
	fields.find((one) => one.name === 'additionalFields').options.find((one) => one.name === name);

class AxiosError extends Error {}

/** An answer that isn't a yes, as n8n's own helper hands it to a node. */
function refused(status, data) {
	const error = new AxiosError(`Request failed with status code ${status}`);
	error.response = { status, data };
	return new NodeApiError(NODE, error);
}

/** YouGrow's answer when all is well. It gives back all it has of someone, which the node keeps to itself. */
function fine({ body, method, url }) {
	if (method === 'DELETE') return '';
	if (url.endsWith('/events')) return { duplicate: false, recorded: true };
	if (url.endsWith('/batch'))
		return { applied: body.users.length, failed: 0, ignored: 0, results: [] };
	return {
		applied: true,
		user: { email: 'kept@example.com', facts: { plan: 'pro' }, userId: '41' },
	};
}

/** Runs the node once. `items` holds the parameters of each item, as n8n has worked them out. */
async function run(items, options = {}) {
	const { address = 'https://yougrow.example', answer = fine, kept = {} } = options;
	const calls = [];
	const context = {
		continueOnFail: () => options.continueOnFail ?? false,
		// n8n keeps this from one try to the next.
		getContext: () => kept,
		getCredentials: async () => ({ address, keyId: 'ygk_made_up', secret: 'ygs_made_up' }),
		getExecutionId: () => ('executionId' in options ? options.executionId : '77'),
		getInputData: () => items.map(() => ({ json: {} })),
		getNode: () => ({ ...NODE }),
		getNodeParameter: (name, item, fallback) => items[item][name] ?? fallback,
		getWorkflow: () => ({ id: options.workflowId ?? 'workflow-1' }),
		getWorkflowDataProxy: () => ({ $thisRunIndex: options.runIndex ?? 0 }),
		helpers: {
			async httpRequestWithAuthentication(credential, request) {
				assert.equal(credential, 'youGrowApi');
				calls.push(request);
				return answer(request, calls.length);
			},
		},
	};
	const [out] = await new YouGrow().execute.call(context);
	return { calls, out };
}

const user = (userId, additionalFields = {}, operation = 'upsert') => ({
	additionalFields,
	operation,
	resource: 'user',
	userId,
});
const event = (userId, name, additionalFields = {}) => ({
	additionalFields,
	event: name,
	operation: 'create',
	resource: 'event',
	userId,
});
const never = { answer: () => assert.fail('nothing should be sent') };

/** Someone with every field filled in, and what YouGrow gets of them. */
const FULL = {
	email: ' sam@example.com ',
	facts: {
		fact: [
			{ id: 'plants_added', value: '3' },
			{ id: 'plan', value: 'pro' },
		],
	},
	firstName: 'Sam',
	lastName: 'Fern',
	marketingConsent: true,
	signedUpAt: '2026-06-05T10:00:00+01:00',
	steps: { step: [{ id: 'first_plant', doneAt: '2026-06-06' }] },
	timezone: 'Europe/London',
};
const FULL_SENT = {
	consent: 'consent',
	email: 'sam@example.com',
	facts: { plan: 'pro', plants_added: 3 },
	firstName: 'Sam',
	lastName: 'Fern',
	signedUpAt: '2026-06-05T09:00:00.000Z',
	steps: { first_plant: '2026-06-06T00:00:00.000Z' },
	timezone: 'Europe/London',
};

test('a user goes out as one call, with what was filled in', async () => {
	const before = Date.now();
	const { calls, out } = await run([user(41, FULL)]);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].method, 'PATCH');
	assert.equal(calls[0].url, 'https://yougrow.example/api/v2/users/41');
	assert.deepEqual([calls[0].json, calls[0].timeout], [true, 10_000]);
	const { updatedAt, ...body } = calls[0].body;
	assert.deepEqual(body, FULL_SENT);
	assert.ok(Date.parse(updatedAt) >= before && Date.parse(updatedAt) <= Date.now());
	// What YouGrow has of them stays there: the next step, or an AI agent, gets only what became of it.
	assert.deepEqual(out, [{ json: { status: 'applied', userId: '41' }, pairedItem: { item: 0 } }]);
});

test('an empty field is left out, so YouGrow keeps what it has', async () => {
	const empty = {
		facts: {
			fact: [
				{ id: 'plan', value: '' },
				{ id: '', value: 'pro' },
			],
		},
		firstName: '',
		lastName: undefined,
		signedUpAt: '',
		steps: {
			step: [
				{ id: '', doneAt: '2026-06-06' },
				// No date in the product's own database: not finished yet.
				{ id: 'first_plant', doneAt: '' },
				{ id: 'invite', doneAt: null },
				{ id: 'share', doneAt: undefined },
			],
		},
		timezone: null,
	};
	const { calls } = await run([user('41', { ...empty, email: 'sam@example.com' })]);
	assert.deepEqual(calls[0].body, { email: 'sam@example.com' });
	// With nothing left to send nobody is called, and the run goes on.
	const said = { reason: 'every field came out empty', status: 'ignored', userId: '41' };
	for (const operation of ['upsert', 'upsertMany']) {
		const { out } = await run([user('41', empty, operation)], never);
		assert.deepEqual(out, [{ json: said, pairedItem: { item: 0 } }]);
	}
});

test('a clear yes to marketing is a yes, a clear no is a no, and anything else is refused', async () => {
	const said = async (marketingConsent) =>
		(await run([user('41', { email: 'sam@example.com', marketingConsent })])).calls[0].body.consent;
	for (const yes of [true, 'true', 'Yes', 'on', 1]) assert.equal(await said(yes), 'consent');
	// No answer: a form leaves out a box nobody ticked, a database keeps null, a sheet has an empty cell.
	for (const no of [false, 'false', 'no', 'Off', 0, undefined, null, ''])
		assert.equal(await said(no), 'none');
	const { calls } = await run([user('41', { email: 'sam@example.com' })]);
	assert.deepEqual(calls[0].body, { email: 'sam@example.com' });
	// n8n's own form gives a ticked box as a list of what was ticked, which could be "Never email me".
	const whole = 'a list or an object';
	for (const [unclear, shown] of [
		[['Yes, email me'], whole],
		[[], whole],
		[['yes'], whole],
		[{ yes: true, phone: '01632 960001' }, whole],
		['I agree', '"I agree"'],
		// "none" has "on" in it.
		['None', '"None"'],
		['x'.repeat(41), `"${'x'.repeat(40)}..."`],
	]) {
		await assert.rejects(said(unclear), {
			message: `Marketing Consent of user 41 is ${shown}, not a clear yes or no. Give it true or false. For a field in n8n's own form, use {{ $json['Your field']?.includes('Yes, email me') }}, with the words of the answer that is a yes.`,
		});
	}
});

test("the line the README gives for n8n's own form is a yes only for a yes", async () => {
	const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
	const line = /`\{\{ (\$json\['Tips by email'\].+?) \}\}`/.exec(readme)[1];
	const answer = (value) => new Function('$json', `return ${line}`)({ 'Tips by email': value });
	const said = async (value) =>
		(await run([user('41', { marketingConsent: answer(value) })])).calls[0].body.consent;
	// A box gives a list, one choice of several gives its words, and a field that never showed gives null.
	for (const yes of [['Yes, email me'], 'Yes, email me']) assert.equal(await said(yes), 'consent');
	for (const no of [[], ['No thanks'], 'No thanks', 'No', '', null, undefined])
		assert.equal(await said(no), 'none');
});

test('a whole list or object is refused, so it never becomes a person or a fact', async () => {
	const inside = /is a list or an object. Give it one value from inside it\./;
	for (const whole of [{ id: 41 }, ['41']]) {
		await assert.rejects(run([user(whole, { firstName: 'Sam' })], never), inside);
		await assert.rejects(run([user('41', { email: whole })], never), inside);
		await assert.rejects(
			run([user('41', { facts: { fact: [{ id: 'plan', value: whole }] } })], never),
			/The value of plan is a list/,
		);
		await assert.rejects(run([event(whole, 'report.exported')], never), inside);
	}
});

test('a fact keeps its kind: a number, true or false, a date or text', async () => {
	const kept = async (value) =>
		(await run([user('41', { facts: { fact: [{ id: 'it', value }] } })])).calls[0].body.facts.it;
	assert.equal(await kept('12'), 12);
	assert.equal(await kept(12.5), 12.5);
	assert.equal(await kept('-3'), -3);
	// A database keeps a price as text, and every price is the same kind.
	assert.equal(await kept('12.50'), 12.5);
	assert.equal(await kept('12.55'), 12.55);
	assert.equal(await kept('0'), 0);
	assert.equal(await kept('true'), true);
	assert.equal(await kept(false), false);
	// YouGrow reads a time only with its zone. A day stays a day.
	assert.equal(await kept(new Date('2026-06-05T10:00:00Z')), '2026-06-05T10:00:00.000Z');
	assert.equal(
		await kept(DateTime.fromISO('2026-06-05T10:00:00Z', { zone: 'utc' })),
		'2026-06-05T10:00:00.000Z',
	);
	assert.equal(await kept('2026-06-05 10:00:00'), '2026-06-05T10:00:00.000Z');
	assert.equal(await kept('2026-06-05T12:00:00+02:00'), '2026-06-05T10:00:00.000Z');
	for (const words of [
		'2026-06-05',
		'2026-06-05 99:00',
		'012',
		'1e3',
		'+44',
		'Infinity',
		'NaN',
		'12345678901234567890',
		'1.2.3',
	])
		assert.equal(await kept(words), words);
	// Sent on, these would clear what YouGrow has.
	for (const broken of [NaN, Infinity])
		await assert.rejects(kept(broken), {
			message: `The value of it came out as ${broken}, not a number. Check its expression.`,
		});
});

test('a step is finished when its date says, which is now unless someone changes it', async () => {
	const done = async (doneAt) =>
		(await run([user('41', { steps: { step: [{ id: 'first_plant', doneAt }] } })])).calls[0].body
			.steps;
	const at = { first_plant: '2026-06-06T09:00:00.000Z' };
	assert.deepEqual(await done(DateTime.fromISO('2026-06-06T09:00:00Z', { zone: 'utc' })), at);
	assert.deepEqual(await done('2026-06-06 09:00:00'), at);
	const steps = option(userFields, 'steps').options[0].values;
	assert.equal(steps.find((one) => one.name === 'doneAt').default, '={{ $now }}');
	await assert.rejects(done('soon'), /Done At for first_plant of user 41 is "soon"/);
});

test('it reads the dates people have, and refuses the ones that could be two', async () => {
	const read = async (signedUpAt) =>
		(await run([user('41', { signedUpAt })])).calls[0].body.signedUpAt;
	const same = (iso) => assert.equal(new Date(iso).toISOString(), '2026-06-05T10:00:00.000Z');
	same(await read('2026-06-05T10:00:00Z'));
	same(await read('2026-06-05 10:00:00+00'));
	same(await read('2026-06-05T12:00:00+02:00'));
	// Databases keep times in UTC, and often leave the zone out.
	same(await read(' 2026-06-05 10:00:00 '));
	same(await read(DateTime.fromISO('2026-06-05T10:00:00Z')));
	same(await read(new Date('2026-06-05T10:00:00Z')));
	assert.equal(await read('2026-06-05'), '2026-06-05T00:00:00.000Z');
	// The last three would each be a date to Luxon: today, a year and a month.
	for (const unclear of ['05/06/2026', 'yesterday', 1780653600, '10:30', '2026', '202606']) {
		await assert.rejects(read(unclear), {
			message: `Signed Up At of user 41 is "${unclear}", which YouGrow can't read. It takes dates like 2026-01-05 or 2026-01-05T10:00:00Z.`,
		});
	}
});

test('it says what is missing before it calls anyone', async () => {
	await assert.rejects(run([user('  ', { email: 'sam@example.com' })], never), /User ID is empty/);
	// What an expression gives when it finds nothing: everyone would be the same person.
	for (const id of ['batch', '..', 'undefined', 'null', NaN, true]) {
		await assert.rejects(
			run([user(id, { email: 'sam@example.com' })], never),
			new RegExp(`can't be "${id}"`),
		);
		await assert.rejects(run([user(id, undefined, 'delete')], never), /User ID can't be/);
	}
	for (const operation of ['upsert', 'upsertMany'])
		await assert.rejects(run([user('41', {}, operation)], never), /nothing to send for this user/);
	await assert.rejects(run([event('41', '')], never), /Event is empty/);
	for (const address of ['yougrow.example', 'http://yougrow.example', 'http://localhost.example'])
		await assert.rejects(
			run([user('41', { email: 'a@example.com' })], { ...never, address }),
			/needs to start with https/,
		);
});

test('the address can end with a slash, and can be this computer', async () => {
	const url = async (address) =>
		(await run([user('a b/c', { firstName: 'Sam' })], { address })).calls[0].url;
	assert.equal(
		await url('https://yougrow.example/ '),
		'https://yougrow.example/api/v2/users/a%20b%2Fc',
	);
	assert.equal(await url('http://localhost:3002'), 'http://localhost:3002/api/v2/users/a%20b%2Fc');
});

test('many users carry everything one user does, and when the run began', async () => {
	const before = Date.now();
	const { calls } = await run([
		user(41, FULL, 'upsertMany'),
		user(42, { email: 'ana@example.com', marketingConsent: false }, 'upsertMany'),
	]);
	// A full group takes YouGrow longer than one user.
	assert.deepEqual([calls.length, calls[0].json, calls[0].timeout], [1, true, 60_000]);
	const [{ updatedAt }] = calls[0].body.users;
	assert.ok(Date.parse(updatedAt) >= before && Date.parse(updatedAt) <= Date.now());
	assert.deepEqual(calls[0].body, {
		users: [
			{ ...FULL_SENT, updatedAt, userId: '41' },
			{ consent: 'none', email: 'ana@example.com', updatedAt, userId: '42' },
		],
	});
});

test('many users go out 100 in a call, and come back in order', async () => {
	const items = Array.from({ length: 250 }, (_, i) =>
		user(i + 1, { email: `person${i + 1}@example.com` }, 'upsertMany'),
	);
	const { calls, out } = await run(items, {
		answer: (_request, call) =>
			call === 2
				? { results: [{ index: 1, userId: '102', status: 'ignored', reason: 'stale_write' }] }
				: { results: [] },
	});
	assert.deepEqual(
		calls.map((c) => [c.method, c.url, c.body.users.length]),
		[
			['POST', 'https://yougrow.example/api/v2/users/batch', 100],
			['POST', 'https://yougrow.example/api/v2/users/batch', 100],
			['POST', 'https://yougrow.example/api/v2/users/batch', 50],
		],
	);
	const { updatedAt, ...first } = calls[0].body.users[0];
	assert.deepEqual(first, { email: 'person1@example.com', userId: '1' });
	assert.ok(Date.parse(updatedAt));
	assert.deepEqual(
		out.map((o) => o.pairedItem.item),
		items.map((_, i) => i),
	);
	assert.deepEqual(out[0].json, { status: 'applied', userId: '1' });
	assert.deepEqual(out[101].json, { reason: 'stale_write', status: 'ignored', userId: '102' });
});

test('many users: one that YouGrow refuses stops the run, and says who and why', async () => {
	const items = ['1', '2'].map((id) =>
		user(id, { email: `person${id}@example.com` }, 'upsertMany'),
	);
	const answer = () => ({
		results: [
			{
				index: 1,
				userId: '2',
				status: 'failed',
				reason: 'invalid',
				fields: [{ path: 'facts', message: 'at most 50' }],
			},
		],
	});
	await assert.rejects(run(items, { answer }), {
		description: '2: facts: at most 50',
		message: "YouGrow couldn't read 1 of 2 users. The others are in.",
	});
	// Told to carry on, it gives n8n an item its error output knows.
	const { out } = await run(items, { answer, continueOnFail: true });
	assert.deepEqual(out, [
		{ json: { status: 'applied', userId: '1' }, pairedItem: { item: 0 } },
		{ json: { error: '2: facts: at most 50' }, pairedItem: { item: 1 } },
	]);
});

test('many users: a date it cannot read stops the run before anyone is sent', async () => {
	const items = [
		user('1', { signedUpAt: '05/06/2026' }, 'upsertMany'),
		user('2', { signedUpAt: '2026-06-05' }, 'upsertMany'),
		user('3', { signedUpAt: '' }, 'upsertMany'),
		user('4', { signedUpAt: '2026-06-05' }, 'upsertMany'),
	];
	await assert.rejects(run(items, never), /Signed Up At of user 1 is "05\/06\/2026"/);
	// Told to carry on, everyone else goes, and each still belongs to the item they came in as.
	const { calls, out } = await run(items, {
		answer: () => ({
			results: [{ index: 1, userId: '4', status: 'ignored', reason: 'stale_write' }],
		}),
		continueOnFail: true,
	});
	assert.deepEqual(
		calls[0].body.users.map((one) => one.userId),
		['2', '4'],
	);
	assert.match(out[0].json.error, /Signed Up At of user 1/);
	assert.deepEqual(
		out.map(({ json, pairedItem }) => [pairedItem.item, json.userId, json.status, json.reason]),
		[
			[0, undefined, undefined, undefined],
			[1, '2', 'applied', undefined],
			[2, '3', 'ignored', 'every field came out empty'],
			[3, '4', 'ignored', 'stale_write'],
		],
	);
});

test('many users: a call that fails stops the run, or is told to each of its users', async () => {
	const items = Array.from({ length: 250 }, (_, i) =>
		user(i + 1, { firstName: 'Sam' }, 'upsertMany'),
	);
	const sent = [];
	const answer = (request, call) => {
		sent.push(request.body.users.length);
		if (call === 2) throw refused(503, { error: 'unavailable' });
		return fine(request);
	};
	await assert.rejects(run(items, { answer }), (error) => {
		assert.equal(error.httpCode, '503');
		assert.equal(error.context.itemIndex, 100);
		return true;
	});
	assert.deepEqual(sent.splice(0), [100, 100]);
	const { out } = await run(items, { answer, continueOnFail: true });
	assert.deepEqual(sent, [100, 100, 50]);
	assert.deepEqual(
		out.map((o) => o.pairedItem.item),
		items.map((_, i) => i),
	);
	const failed = out.filter((o) => o.json.error);
	assert.deepEqual(
		[failed.length, failed[0].pairedItem.item, failed.at(-1).pairedItem.item],
		[100, 100, 199],
	);
	assert.match(failed[0].json.error, /Service unavailable/);
	assert.ok(out.every((o) => o.json.error || o.json.status === 'applied'));
});

test('many users: one User ID for two people stops the run before anyone is sent', async () => {
	const all = (...rows) => rows.map(([id, email]) => user(id, { email }, 'upsertMany'));
	await assert.rejects(run(all(['app-', 'sam@example.com'], ['app-', 'ana@example.com']), never), {
		message: 'Two people came in with the User ID "app-". Give each user their own.',
	});
	// The same person twice is fine, such as a list with a row for each of their orders.
	const twice = all(['41', 'sam@example.com'], ['41', 'Sam@example.com'], ['41', '']);
	assert.equal((await run(twice)).out.length, 3);
});

test("an email YouGrow can't read is an error, and any other field it leaves out is a reason", async () => {
	const field = (path, message) => ({ path, message });
	const single = (ignoredFields) =>
		run([user('41', { firstName: 'Sam' })], { answer: () => ({ applied: true, ignoredFields }) });
	const zone = field('timezone', 'not an IANA time zone');
	const email = field('email', 'Invalid email address');
	assert.deepEqual((await single([zone])).out[0].json, {
		reason: 'timezone: not an IANA time zone',
		status: 'applied',
		userId: '41',
	});
	await assert.rejects(single([zone, email]), {
		description:
			'timezone: not an IANA time zone, email: Invalid email address. The rest of what you sent is in.',
		message: "YouGrow can't read this user's email",
	});
	const people = ['1', '2'].map((id) => user(id, { firstName: 'Sam' }, 'upsertMany'));
	const many = (fields) => ({
		answer: () => ({
			results: [{ index: 0, status: 'applied', reason: 'fields_ignored', fields }],
		}),
	});
	assert.deepEqual((await run(people, many([zone]))).out[0].json, {
		reason: 'timezone: not an IANA time zone',
		status: 'applied',
		userId: '1',
	});
	await assert.rejects(run(people, many([email])), {
		description: '1: email: Invalid email address',
		message: "YouGrow couldn't read 1 of 2 users. The others are in.",
	});
});

test('it says when YouGrow already has something newer', async () => {
	const { out } = await run([user('41', { marketingConsent: true })], {
		answer: () => ({ applied: false, reason: 'stale_write', user: { email: 'sam@example.com' } }),
	});
	assert.deepEqual(out[0].json, { reason: 'stale_write', status: 'ignored', userId: '41' });
});

test("an answer that isn't YouGrow's is never taken for a yes", async () => {
	const page = '<!doctype html><title>Fernhill Plants</title>';
	for (const [item, answers] of [
		[user('41', { firstName: 'Sam' }), [page, '', {}, [], { ok: true }]],
		[user('41', { firstName: 'Sam' }, 'upsertMany'), [page, '', {}, { applied: 1 }]],
		[event('41', 'report.exported'), [page, '', {}, { ok: true }]],
		[user('41', undefined, 'delete'), [page, { ok: true }]],
	]) {
		for (const answer of answers) {
			await assert.rejects(run([item], { answer: () => answer }), {
				description:
					'Check YouGrow Address in the credential. It is https://yougrow.ai for most people.',
				message: "There's no YouGrow at that address",
			});
		}
	}
});

test('a second try sends what the first one would have, at the same time and with the same keys', async () => {
	const kept = {};
	const items = [user('41', { marketingConsent: true })];
	const at = async (options) => (await run(items, options)).calls[0].body.updatedAt;
	const first = await at({ kept });
	const key = async (options) =>
		(await run([event('41', 'report.exported')], options)).calls[0].body.idempotencyKey;
	const firstKey = await key({ kept });
	await new Promise((resolve) => setTimeout(resolve, 5));
	assert.equal(await at({ kept }), first);
	assert.equal(await key({ kept }), firstKey);
	// The next time round a loop, and the next run, are new.
	assert.notEqual(await at({ kept, runIndex: 1 }), first);
	assert.notEqual(await at({}), first);
	// Run 77 of an n8n that was set up again is not the run 77 of before.
	assert.notEqual(await key({}), firstKey);
});

test('deleting a user', async () => {
	const { calls, out } = await run([user('41', undefined, 'delete')], { answer: () => '' });
	assert.equal(calls[0].method, 'DELETE');
	// YouGrow clears them out of everywhere before it answers: 8 seconds, in a real app's test.
	assert.equal(calls[0].timeout, 30_000);
	assert.equal(calls[0].url, 'https://yougrow.example/api/v2/users/41');
	assert.equal('body' in calls[0], false);
	assert.deepEqual(out[0].json, { deleted: true });
	// One that fails is never said to be gone.
	const answer = () => {
		throw refused(503, { error: 'unavailable' });
	};
	await assert.rejects(run([user('41', undefined, 'delete')], { answer }), { httpCode: '503' });
	const carried = await run([user('41', undefined, 'delete')], { answer, continueOnFail: true });
	assert.deepEqual(Object.keys(carried.out[0].json), ['error']);
});

test('an event, with a key that only a second try of the same run repeats', async () => {
	const items = [
		event('41', 'report.exported', {
			happenedAt: '2026-06-05T10:00:00Z',
			properties: {
				property: [
					{ name: 'pages', value: '12' },
					{ name: 'draft', value: 'false' },
				],
			},
		}),
		event('42', 'plant.added'),
	];
	const keys = async (options) =>
		(await run(items, options)).calls.map((c) => c.body.idempotencyKey);
	const { calls } = await run(items);
	assert.equal(calls[0].method, 'POST');
	assert.equal(calls[0].url, 'https://yougrow.example/api/v2/users/41/events');
	const { idempotencyKey, ...body } = calls[0].body;
	assert.deepEqual(body, {
		event: 'report.exported',
		occurredAt: '2026-06-05T10:00:00.000Z',
		properties: { draft: false, pages: 12 },
	});
	assert.equal(calls[1].url, 'https://yougrow.example/api/v2/users/42/events');
	assert.deepEqual(Object.keys(calls[1].body), ['event', 'idempotencyKey']);
	assert.equal(calls[1].body.event, 'plant.added');
	assert.notEqual(calls[1].body.idempotencyKey, idempotencyKey);
	const kept = { 0: '2026-06-05T10:00:00.000Z', 1: '2026-06-05T10:00:00.000Z' };
	const all = [
		...(await keys({ kept })),
		...(await keys({ executionId: '78', kept })),
		...(await keys({ kept, runIndex: 1 })),
	];
	assert.equal(new Set(all).size, 6);
	// Long IDs never cut off what tells two events apart.
	const long = await keys({ kept, workflowId: 'w'.repeat(200) });
	assert.equal(new Set(long).size, 2);
	assert.ok(long.every((key) => key.length === 128));
	// With no run to name, one key for every run would lose all but the first event.
	assert.deepEqual(await keys({ executionId: undefined }), [undefined, undefined]);
});

test('it says in plain words why YouGrow turned a call down', async () => {
	const why = (item, status, data) =>
		run([item], {
			answer: () => {
				throw refused(status, data);
			},
		}).then(
			() => assert.fail('it went through'),
			(error) => ({
				code: error.httpCode,
				description: error.description,
				item: error.context.itemIndex,
				message: error.message,
			}),
		);
	const sam = user('41', { email: 'sam@example.com' });
	assert.deepEqual(await why(sam, 401, { error: 'unauthorized' }), {
		code: '401',
		description:
			'Copy both again from the product in YouGrow. You can make a new secret there at any time.',
		item: 0,
		message: "The Key ID or the Secret isn't right",
	});
	assert.equal(
		(await why(sam, 403, { error: 'brand_stopped' })).message,
		'This brand is stopped in YouGrow',
	);
	assert.deepEqual(
		await why(sam, 400, { error: 'invalid', fields: [{ path: 'steps', message: 'at most 50' }] }),
		{ code: '400', description: 'steps: at most 50', item: 0, message: "YouGrow can't take steps" },
	);
	assert.equal(
		(await why(event('41', 'report.exported'), 404, { error: 'not_found' })).message,
		"YouGrow doesn't know this user yet",
	);
	assert.equal(
		(await why(sam, 404, '<html></html>')).message,
		"There's no YouGrow at that address",
	);
	assert.equal(
		(await why(sam, 429, { error: 'rate_limited' })).message,
		'YouGrow takes 600 calls a minute',
	);
	// Anything else keeps n8n's own words.
	const broken = await why(sam, 503, { error: 'unavailable' });
	assert.equal(broken.code, '503');
	assert.match(broken.message, /Service unavailable/);
	assert.equal(broken.item, 0);
});

test('told to carry on, one that fails leaves the others alone', async () => {
	const { out } = await run([user('1', { firstName: 'Ana' }), user('2', { firstName: 'Ben' })], {
		answer: (request) => {
			if (request.url.endsWith('/1')) throw refused(401, { error: 'unauthorized' });
			return fine(request);
		},
		continueOnFail: true,
	});
	assert.deepEqual(out, [
		{ json: { error: "The Key ID or the Secret isn't right" }, pairedItem: { item: 0 } },
		{ json: { status: 'applied', userId: '2' }, pairedItem: { item: 1 } },
	]);
});

/** A value of each kind, as someone would fill it in. */
const sample = (property) => {
	if (property.type === 'fixedCollection') {
		const [{ name, values }] = property.options;
		return { [name]: [Object.fromEntries(values.map((one) => [one.name, sample(one)]))] };
	}
	return { boolean: true, dateTime: '2026-06-05', string: 'x' }[property.type];
};

test('every field the node shows is one it sends', async () => {
	for (const [fields, item] of [
		[userFields, (extra) => user('41', extra)],
		[eventFields, (extra) => event('41', 'report.exported', extra)],
	]) {
		const options = fields.find((one) => one.name === 'additionalFields').options;
		const { calls } = await run([item({})], { continueOnFail: true });
		const bare = Object.keys(calls[0]?.body ?? {}).length;
		for (const one of options) {
			const sent = (await run([item({ [one.name]: sample(one) })])).calls[0];
			assert.ok(Object.keys(sent?.body ?? {}).length > bare, `${one.displayName} is never sent`);
		}
	}
	// Nobody has said yes until they do.
	assert.equal(option(userFields, 'marketingConsent').default, false);
	// Each operation works, and shows the User ID.
	const shownFor = (fields, name) => fields.find((one) => one.name === name).displayOptions.show;
	const operations = (one) => one.options.map((each) => each.value);
	assert.deepEqual(operations(userOperations), shownFor(userFields, 'userId').operation);
	assert.deepEqual(operations(eventOperations), shownFor(eventFields, 'userId').operation);
	assert.deepEqual(shownFor(userFields, 'additionalFields').operation, ['upsert', 'upsertMany']);
});

test('the credential signs in with the key ID and the secret, and tries them on /me', () => {
	const credential = new YouGrowApi();
	const work = (expression, $credentials) =>
		new Function('$credentials', `return ${/^=\{\{([\s\S]*)\}\}$/.exec(expression)[1]}`)(
			$credentials,
		);
	const { password, username } = credential.authenticate.properties.auth;
	// A copied key often brings a space or a new line with it.
	const pasted = { keyId: ' ygk_made_up\n', secret: 'ygs_made_up ' };
	assert.deepEqual(
		[work(username, pasted), work(password, pasted)],
		['ygk_made_up', 'ygs_made_up'],
	);
	assert.equal(credential.test.request.url, '/api/v2/me');
	const [wrongKey, stopped, wrongPlace, notYouGrow] = credential.test.rules;
	assert.deepEqual(
		[wrongKey, wrongPlace].map((rule) => [rule.type, rule.properties]),
		[
			['responseCode', { message: refusalWords('401', null).message, value: 401 }],
			['responseCode', { message: refusalWords('404', null).message, value: 404 }],
		],
	);
	assert.equal(stopped.properties.value, 403);
	assert.match(stopped.properties.message, /brand may be stopped/);
	// `/me` always answers with the key ID, so an answer without one isn't YouGrow's.
	assert.deepEqual(notYouGrow, {
		properties: { key: 'keyId', message: refusalWords('404', null).message, value: undefined },
		type: 'responseSuccessBody',
	});
	const tried = (address) => work(credential.test.request.baseURL, { address });
	assert.equal(tried(' https://yougrow.example// '), 'https://yougrow.example');
	assert.equal(tried('http://localhost:3002/'), 'http://localhost:3002');
	assert.equal(tried('http://127.0.0.1'), 'http://127.0.0.1');
	// Over plain http, anyone on the way could read the secret.
	assert.equal(tried('http://yougrow.example'), 'https://yougrow.example');
	assert.equal(tried('HTTP://localhost.example'), 'https://localhost.example');
	// The secret is hidden, and none of the fields comes filled in with a key.
	const { keyId, secret } = Object.fromEntries(credential.properties.map((p) => [p.name, p]));
	assert.equal(secret.typeOptions.password, true);
	assert.deepEqual([keyId.default, secret.default], ['', '']);
});
