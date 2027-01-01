import type { INodeProperties } from 'n8n-workflow';

const show = (resource: string, operation: string[]) => ({
	show: { resource: [resource], operation },
});

/** Every operation names its user the same way: by the product's own ID for them. */
const userId = (resource: string, operation: string[]): INodeProperties => ({
	displayName: 'User ID',
	name: 'userId',
	type: 'string',
	required: true,
	default: '',
	placeholder: 'e.g. 1042',
	description:
		"Your product's own ID for the user, the same one every time. Not their email, which can change.",
	displayOptions: show(resource, operation),
});

export const userOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['user'] } },
	options: [
		{
			name: 'Create or Update',
			value: 'upsert',
			action: 'Create or update a user',
			description: 'Create a new record, or update the current one if it already exists (upsert)',
		},
		{
			name: 'Create or Update Many',
			value: 'upsertMany',
			action: 'Create or update many users',
			description: 'Create or update every user that comes in, 100 in each call',
		},
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete a user',
			description: 'Delete a user permanently, with everything YouGrow keeps about them',
		},
	],
	default: 'upsert',
};

export const userFields: INodeProperties[] = [
	userId('user', ['upsert', 'upsertMany', 'delete']),
	{
		displayName: 'For someone new, add Signed Up At. Without it, YouGrow sends them no welcome.',
		name: 'signedUpAtNotice',
		type: 'notice',
		default: '',
		displayOptions: show('user', ['upsert']),
	},
	{
		displayName:
			"Add each user's real sign up date as Signed Up At, so that no one gets a late welcome",
		name: 'signedUpAtManyNotice',
		type: 'notice',
		default: '',
		displayOptions: show('user', ['upsertMany']),
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		description:
			'A field you leave out, or that comes out empty, stays as it is in YouGrow. Only Marketing Consent is different.',
		default: {},
		displayOptions: show('user', ['upsert', 'upsertMany']),
		options: [
			{
				displayName: 'Email',
				name: 'email',
				type: 'string',
				placeholder: 'e.g. nathan@example.com',
				default: '',
				description: 'Where their emails go',
			},
			{
				displayName: 'Facts',
				name: 'facts',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Fact',
				default: {},
				description: "The latest value of the facts in your product's catalog",
				options: [
					{
						displayName: 'Fact',
						name: 'fact',
						values: [
							{
								displayName: 'Fact ID',
								name: 'id',
								type: 'string',
								default: '',
								placeholder: 'e.g. plants_added',
								description: "The ID on your product's Catalog tab in YouGrow",
							},
							{
								displayName: 'Value',
								name: 'value',
								type: 'string',
								default: '',
								description: 'Text, a number, a date, true or false',
							},
						],
					},
				],
			},
			{
				displayName: 'First Name',
				name: 'firstName',
				type: 'string',
				default: '',
			},
			{
				displayName: 'Last Name',
				name: 'lastName',
				type: 'string',
				default: '',
			},
			{
				displayName: 'Marketing Consent',
				name: 'marketingConsent',
				type: 'boolean',
				default: false,
				description:
					"Whether they said yes to marketing email. Without a yes they get service emails, such as the welcome and the getting started emails, and no marketing. No answer counts as a no, so leave this field out when you didn't ask.",
			},
			{
				displayName: 'Signed Up At',
				name: 'signedUpAt',
				type: 'dateTime',
				default: '',
				description:
					'When they signed up. For someone who is signing up now, use an expression: <code>{{ $now }}</code>. YouGrow welcomes only people who signed up in the last few days.',
			},
			{
				displayName: 'Steps',
				name: 'steps',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Step',
				default: {},
				description: 'The getting started steps they finished',
				options: [
					{
						displayName: 'Step',
						name: 'step',
						values: [
							{
								displayName: 'Done At',
								name: 'doneAt',
								type: 'dateTime',
								default: '={{ $now }}',
								description:
									"When they finished it. Where this comes out empty, they haven't, and the step stays as it is.",
							},
							{
								displayName: 'Step ID',
								name: 'id',
								type: 'string',
								default: '',
								placeholder: 'e.g. first_plant',
								description: "The ID on your product's Catalog tab in YouGrow",
							},
						],
					},
				],
			},
			{
				displayName: 'Time Zone',
				name: 'timezone',
				type: 'string',
				default: '',
				placeholder: 'e.g. Europe/London',
			},
		],
	},
];

export const eventOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['event'] } },
	options: [
		{
			name: 'Create',
			value: 'create',
			action: 'Create an event',
			description: 'Create an event for something a user did, such as exporting a report',
		},
	],
	default: 'create',
};

export const eventFields: INodeProperties[] = [
	userId('event', ['create']),
	{
		displayName: 'Event',
		name: 'event',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. report.exported',
		description: 'What happened, in small letters with dots between the words',
		displayOptions: show('event', ['create']),
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show('event', ['create']),
		options: [
			{
				displayName: 'Happened At',
				name: 'happenedAt',
				type: 'dateTime',
				default: '',
				description: 'When it happened. Empty means now.',
			},
			{
				displayName: 'Properties',
				name: 'properties',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Property',
				default: {},
				description: 'Anything else worth keeping about it',
				options: [
					{
						displayName: 'Property',
						name: 'property',
						values: [
							{
								displayName: 'Name',
								name: 'name',
								type: 'string',
								default: '',
							},
							{
								displayName: 'Value',
								name: 'value',
								type: 'string',
								default: '',
							},
						],
					},
				],
			},
		],
	},
];
