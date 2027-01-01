# YouGrow node for n8n

Send your product's users to [YouGrow](https://yougrow.ai) from an n8n workflow. YouGrow then sends them
the emails you set up there: a welcome, help getting started, and a nudge when they go quiet.

## Install

In n8n, open **Settings**, then **Community nodes**, choose **Install**, and give the name
`@yougrowai/n8n-nodes-yougrow`. [n8n's own guide](https://docs.n8n.io/integrations/community-nodes/installation/)
has the other ways.

This needs a copy of n8n that you host yourself. n8n Cloud takes only nodes n8n has checked.

## The credential

1. In YouGrow, open **Products** and add your product, or open the one you have.
2. Copy its **Key id** and its secret. YouGrow shows a secret once, when it's made. You can make a new one in
   the product's settings at any time, and the old one works for 24 more hours.
3. In n8n, make a **YouGrow API** credential and paste both. n8n tries them and says if they work.

Leave **YouGrow Address** as it is, unless you use another copy of YouGrow, such as one you host yourself.

Keep the secret in the credential, never in a node's field.

## What it does

| Resource | Operation | What happens |
| --- | --- | --- |
| User | Create or Update | One user goes to YouGrow: their details, when they signed up, the steps they finished, your facts about them. A field you leave out stays as it is |
| User | Create or Update Many | The same for every user that comes in, 100 in each call |
| User | Delete | They're deleted, with everything YouGrow keeps about them |
| Event | Create | YouGrow records something they did, such as `report.exported` |

**User ID** is your product's own ID for someone. Use the same one every time, or one person becomes two. Don't
use their email, which can change. If it's all you have, use `{{ $json.email?.trim().toLowerCase() }}` in every
YouGrow node, with your field's name: an email typed two ways is then still one person.

**Step ID** and **Fact ID** are the ones on your product's **Catalog** tab in YouGrow. Add yours there first.

### When someone signs up

After the step that has their details, add **Create or update a user**. Give it their **Email** and these:

- **Signed Up At**: the expression `{{ $now }}`. Without it, they get no welcome.
- **Marketing Consent**: true if they said yes. Without a yes they get service emails, such as the
  welcome and the getting started emails, and no marketing. For a field in n8n's own form, use
  `{{ $json['Tips by email']?.includes('Yes, email me') }}`, with your field's name and the words of the answer
  that is a yes.

### When something changes

Use **Create or update a user** again, with only the User ID and what changed: a step they finished, or a
fact such as their plan. Leave out Signed Up At. Leave out Marketing Consent too, unless you asked them again: once
the field is there, no answer counts as a no.

### The users you already have

After a step that reads them all, add **Create or update many users**, with each one's real sign up date as
**Signed Up At**. YouGrow welcomes only people who signed up in the last few days, so nobody gets a late one.

For a step they finished, put your own date for it in **Done At**. Where that comes out empty they haven't finished
it, and it stays as it is.

### When someone deletes their account

Add **Delete a user** after the step that deletes them in your product, with the User ID you sent them with.
YouGrow answers yes to an ID it doesn't have too. So look up the first one on your product's **Users** tab in
YouGrow, to see that they're gone.

## What comes back

Each user comes back as an item with their `userId` and a `status`:

- `applied`: YouGrow has what you sent. If there's a `reason`, it names a field YouGrow couldn't read and left out.
- `ignored`: nothing changed. The `reason` is `stale_write` when YouGrow already had something newer,
  `deleted_later` when they've been deleted since, or that every field came out empty.

If YouGrow can't take someone, or can't read their email, the node stops and says why. For a list, everyone else
goes in first.

## If YouGrow can't be reached

In the node's **Settings**, turn on **Retry On Fail**. A second try is safe: nobody gets an email twice.

- **For one user**, such as someone signing up, also set **On Error** to **Continue**. Your own workflow then
  carries on, and the node gives an item with the `error`.
- **For a list**, leave **On Error** on **Stop Workflow**. A second try sends the whole list again. With Continue,
  n8n tries again only when the first user in the list fails.

## Dates

Dates look like `2026-01-05` or `2026-01-05T10:00:00Z`. One with no time zone is read as UTC, as most databases
keep them. A date such as `05/01/2026` is refused, since it could be two different days.

## Compatibility

Tried with n8n 2.50.20.

## More

- [YouGrow for developers](https://yougrow.ai/developers)
- [n8n's community nodes](https://docs.n8n.io/integrations/#community-nodes)
- [Tell us about a problem](https://github.com/ygai-jezl/vizzyblmrkt/issues)

## Licence

[MIT](LICENSE)
