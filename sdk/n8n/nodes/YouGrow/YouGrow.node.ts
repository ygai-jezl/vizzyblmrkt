import { DateTime } from 'luxon';
import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import {
	apiAddress,
	checkAnswer,
	deleteCall,
	eventCall,
	FieldProblem,
	GROUP_SIZE,
	groupCall,
	groupResults,
	groupUser,
	nothingNew,
	onePersonEach,
	refusalWords,
	updateCall,
	userPath,
	userResult,
	type Call,
	type EventFields,
	type GroupAnswer,
	type Outcome,
	type UserFields,
} from './calls';
import { eventFields, eventOperations, userFields, userOperations } from './descriptions';

const CREDENTIAL = 'youGrowApi';

/**
 * A date as our API takes it. One with no zone of its own is UTC, as databases keep them. Anything that doesn't start
 * like 2026-01-05, such as 05/01/2026 or 10:30, is refused by name rather than read as the wrong day.
 */
function readDate(value: unknown): string | null {
	if (value instanceof Date) return DateTime.fromJSDate(value).toISO();
	// A live date, as `{{ $now }}` gives. n8n's Luxon may be another copy than ours.
	if (DateTime.isDateTime(value)) return value.toISO();
	if (typeof value !== 'string' || !/^\s*\d{4}-\d{2}-\d{2}/.test(value)) return null;
	return DateTime.fromISO(value.trim().replace(' ', 'T'), { zone: 'utc' }).toISO();
}

/**
 * When this run of the node began. n8n keeps it for a second try, which sends what was read before the first: so it
 * never writes over something newer, and an event keeps its key.
 */
function beganAt(this: IExecuteFunctions): string {
	const run = String(this.getWorkflowDataProxy(0).$thisRunIndex);
	const kept = this.getContext('node') as Record<string, string>;
	return (kept[run] ??= DateTime.utc().toISO());
}

async function send(this: IExecuteFunctions, call: Call): Promise<IDataObject> {
	const { address } = await this.getCredentials(CREDENTIAL);
	const answer: unknown = await this.helpers.httpRequestWithAuthentication.call(this, CREDENTIAL, {
		method: call.method,
		url: `${apiAddress(address)}${call.path}`,
		...(call.body ? { body: call.body as IDataObject } : {}),
		json: true,
		// A full group takes longer than one user, and so does clearing someone out of everywhere YouGrow keeps them.
		timeout: call.path === 'users/batch' ? 60_000 : call.method === 'DELETE' ? 30_000 : 10_000,
	});
	checkAnswer(call, answer);
	return (answer || {}) as IDataObject;
}

/** What went wrong, for the person who runs the workflow. */
function refusal(
	this: IExecuteFunctions,
	error: unknown,
	itemIndex: number,
): NodeApiError | NodeOperationError {
	if (error instanceof FieldProblem) {
		const { description, message } = error;
		return new NodeOperationError(this.getNode(), message, { description, itemIndex });
	}
	const { context, httpCode } = error as Partial<NodeApiError>;
	const words = refusalWords(String(httpCode ?? ''), context?.data);
	// n8n's helper has made a NodeApiError of the answer already, and wrapping that again gives the same one
	// back, without our words. So they go on a new one.
	if (words) {
		return new NodeApiError(this.getNode(), words, {
			...words,
			httpCode: String(httpCode),
			itemIndex,
		});
	}
	const reason = new NodeApiError(this.getNode(), error as JsonObject, { itemIndex });
	reason.context.itemIndex = itemIndex;
	return reason;
}

/** One user, and what became of them. */
async function sendOne(
	this: IExecuteFunctions,
	userId: unknown,
	fields: UserFields,
	now: string,
): Promise<Outcome> {
	const { id } = userPath(userId);
	const call = updateCall(userId, fields, now, readDate);
	return call ? userResult(id, await send.call(this, call)) : nothingNew(id);
}

/** Every user that comes in, in groups. Each comes back with what became of them. */
async function sendMany(
	this: IExecuteFunctions,
	count: number,
	now: string,
): Promise<INodeExecutionData[]> {
	const out: INodeExecutionData[] = [];
	const ready: Array<{ item: number; user: Record<string, unknown> }> = [];
	const check = onePersonEach();
	for (let item = 0; item < count; item++) {
		try {
			const id = this.getNodeParameter('userId', item);
			const fields = this.getNodeParameter('additionalFields', item, {}) as UserFields;
			const user = groupUser(id, fields, now, readDate);
			if (!user) {
				out.push({ json: nothingNew(userPath(id).id), pairedItem: { item } });
				continue;
			}
			check(user);
			ready.push({ item, user });
		} catch (error) {
			// Before anyone is sent, so a date that can't be read never leaves half of them behind.
			const reason = refusal.call(this, error, item);
			if (!this.continueOnFail()) throw reason;
			out.push({ json: { error: reason.message }, pairedItem: { item } });
		}
	}
	const refused: string[] = [];
	for (let start = 0; start < ready.length; start += GROUP_SIZE) {
		const group = ready.slice(start, start + GROUP_SIZE);
		const users = group.map(({ user }) => user);
		try {
			const answer = (await send.call(this, groupCall(users))) as GroupAnswer;
			groupResults(users, answer).forEach((result, index) => {
				const pairedItem = { item: group[index].item };
				if (result.status !== 'failed') {
					out.push({ json: result, pairedItem });
					return;
				}
				const error = `${result.userId}: ${result.reason}`;
				refused.push(error);
				out.push({ json: { error }, pairedItem });
			});
		} catch (error) {
			const reason = refusal.call(this, error, group[0].item);
			if (!this.continueOnFail()) throw reason;
			for (const { item } of group)
				out.push({ json: { error: reason.message }, pairedItem: { item } });
		}
	}
	if (refused.length && !this.continueOnFail()) {
		throw new NodeOperationError(
			this.getNode(),
			`YouGrow couldn't read ${refused.length} of ${count} users. The others are in.`,
			{ description: refused.slice(0, 10).join('\n') },
		);
	}
	const place = (one: INodeExecutionData) => (one.pairedItem as { item: number }).item;
	return out.sort((a, b) => place(a) - place(b));
}

export class YouGrow implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'YouGrow',
		name: 'youGrow',
		icon: { light: 'file:../../icons/yougrow.svg', dark: 'file:../../icons/yougrow.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			"Send your product's users to YouGrow, for their welcome and getting started emails",
		defaults: { name: 'YouGrow' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL, required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Event', value: 'event' },
					{ name: 'User', value: 'user' },
				],
				default: 'user',
			},
			userOperations,
			...userFields,
			eventOperations,
			...eventFields,
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;
		const now = beganAt.call(this);
		if (resource === 'user' && operation === 'upsertMany')
			return [await sendMany.call(this, items.length, now)];

		const out: INodeExecutionData[] = [];
		for (let i = 0; i < items.length; i++) {
			try {
				const userId = this.getNodeParameter('userId', i);
				if (resource === 'user' && operation === 'delete') {
					await send.call(this, deleteCall(userId));
					out.push({ json: { deleted: true }, pairedItem: { item: i } });
					continue;
				}
				const fields = this.getNodeParameter('additionalFields', i, {});
				if (resource === 'user') {
					const json = await sendOne.call(this, userId, fields as UserFields, now);
					out.push({ json, pairedItem: { item: i } });
					continue;
				}
				const run = {
					began: now,
					executionId: this.getExecutionId(),
					item: i,
					nodeId: this.getNode().id,
					runIndex: this.getWorkflowDataProxy(i).$thisRunIndex,
					workflowId: this.getWorkflow().id,
				};
				const event = this.getNodeParameter('event', i);
				const call = eventCall(userId, event, fields as EventFields, run, readDate);
				out.push({ json: await send.call(this, call), pairedItem: { item: i } });
			} catch (error) {
				const reason = refusal.call(this, error, i);
				if (!this.continueOnFail()) throw reason;
				out.push({ json: { error: reason.message }, pairedItem: { item: i } });
			}
		}
		return [out];
	}
}
