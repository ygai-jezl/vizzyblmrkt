import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

/**
 * One product's key: its key ID and secret, as YouGrow shows them in Products. The API takes them as HTTP
 * Basic auth, and `GET /api/v2/me` says whether they work without changing anything.
 */
export class YouGrowApi implements ICredentialType {
	name = 'youGrowApi';

	displayName = 'YouGrow API';

	icon: Icon = { light: 'file:../icons/yougrow.svg', dark: 'file:../icons/yougrow.dark.svg' };

	documentationUrl =
		'https://github.com/ygai-jezl/vizzyblmrkt/blob/main/sdk/n8n/README.md#the-credential';

	properties: INodeProperties[] = [
		{
			displayName: 'Key ID',
			name: 'keyId',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'ygk_...',
			description: "Your product's key ID, from Products in YouGrow",
		},
		{
			displayName: 'Secret',
			name: 'secret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			placeholder: 'ygs_...',
			description: 'YouGrow shows it once. You can make a new one on the product at any time.',
		},
		{
			displayName: 'YouGrow Address',
			name: 'address',
			type: 'string',
			default: 'https://yougrow.ai',
			required: true,
			description:
				'Change this only if you use another copy of YouGrow, such as one you host yourself',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			auth: {
				username: '={{$credentials.keyId.trim()}}',
				password: '={{$credentials.secret.trim()}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			// Always https, bar a copy on this computer: the node refuses anything else, and the secret goes with this.
			baseURL:
				'={{$credentials.address.trim().replace(/^http:(?!\\/\\/(localhost|127\\.0\\.0\\.1)(:|\\/|$))/i, "https:").replace(/\\/+$/, "")}}',
			url: '/api/v2/me',
		},
		// As the node says it (refusalWords in nodes/YouGrow/calls.ts), in place of n8n's "Unauthorized".
		rules: [
			{
				type: 'responseCode',
				properties: { value: 401, message: "The Key ID or the Secret isn't right" },
			},
			// Only the status can be read here, and a copy's own front door may say 403 too. So this one says "may".
			{
				type: 'responseCode',
				properties: {
					value: 403,
					message: "YouGrow isn't letting this product in. Its brand may be stopped there",
				},
			},
			{
				type: 'responseCode',
				properties: { value: 404, message: "There's no YouGrow at that address" },
			},
			// A site that says yes to any address answers without the key ID.
			{
				type: 'responseSuccessBody',
				properties: {
					key: 'keyId',
					value: undefined,
					message: "There's no YouGrow at that address",
				},
			},
		] as ICredentialTestRequest['rules'],
	};
}
