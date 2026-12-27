# YouGrow plugin

Build a page for one of your YouGrow ideas in your own project, in your brand's voice and look,
with the idea's waitlist on it. Then connect the live page and read how it is doing.

It works in Antigravity, Claude Code, Grok Build and VS Code. The steps for Claude Code, Grok Build
and VS Code need **Build in your editor** switched on in your copy of YouGrow
(`SITES_MORE_EDITORS_ENABLED`); until then, YouGrow shows the Antigravity steps only.

## What it adds

- **Sites tools**, through the `yougrow-sites` server the setup lines add: your brand, its look, your ideas, an idea's waitlist and its page results, search
  over what your brand wrote, the waitlist kit for a page, and connecting a live page.
- **Work tools**, through `yougrow-work`: your team's tasks, plans and log in YouGrow Work.
- **Skills**: build an idea's page, add the waitlist to a page, read how the pages are doing.
- **Rules**: plain words in your brand's voice, pages everyone can use, and keeping keys and
  people's details out of your project.
- **Work sessions**, if you want them: each conversation in Antigravity or Claude Code shows in Work
  as a coding session, with no transcript. See below.

What each editor loads:

| Editor | Reads | Loads |
| --- | --- | --- |
| Antigravity | `plugin.json` | The three skills, the three rules and the hook that records chats in Work |
| Claude Code | `.claude-plugin/plugin.json` | The three skills |
| Grok Build | `.cursor-plugin/plugin.json` | The three skills, and the rules where Grok Build reads them |
| VS Code | `.claude-plugin/plugin.json` | The three skills, in GitHub Copilot |

Each skill carries the rules' points in its own words too, so they hold in an editor that doesn't
read the rules. The servers aren't in this folder: the setup lines add them to the editor's own
settings, by address. So the plugin installs with nothing to fill in. A listing folder made with
`npm run plugin:pack` carries both servers by address for one copy of YouGrow (see below).

## Set it up: sign in with YouGrow

Start in YouGrow: open the idea's Page & widget tab, click **Build in your editor** and pick your
editor. Under **How it connects**, **Sign in with YouGrow** is picked. This needs sign in switched on
in your copy of YouGrow (`MCP_SIGN_IN_ENABLED`); until then, YouGrow shows the steps with a key
below.

1. Run the lines YouGrow shows for your editor, or add the servers to its file. They add
   `yougrow-sites`, and `yougrow-work` if you tick **Work too**, by address alone: no key, no header.
   Every address is https except your own computer's. They take off a YouGrow server added with a
   key before, since a key left in an editor's settings stops it signing in.
2. Sign in. Your editor opens YouGrow in your browser: pick your brand and press **Allow**.
   - Antigravity: run `/mcp`, pick `yougrow-sites` and choose Authenticate, then paste the code
     Antigravity's page shows into Antigravity.
   - Claude Code: start a new chat, run `/mcp`, pick `yougrow-sites` and sign in.
   - Grok Build: open Customize in the sidebar and turn on `yougrow-sites`. It signs in through
     port 8787 on your computer.
   - VS Code: run **Chat: Open Customizations**, open MCP Servers, and on `yougrow-sites` choose
     Authenticate from the … menu.

   Then the same for `yougrow-work`.

Each editor you connect shows on **Work keys** under **Connected apps**, where you can disconnect
it. A connection ends after 30 days unused, and after a year at most: the editor then asks you to
sign in again. Claude, ChatGPT and other AI apps connect the same way, by address: see Connect
Claude, ChatGPT or another AI app in your copy's help.

### A listing folder for one copy

```
npm run plugin:pack -- --origin https://your-yougrow-address --out ~/yougrow-plugin
```

It copies this folder and adds `mcp_config.json`, naming both servers at that address with no key,
header or variable, so the plugin signs in as soon as it is installed. The address must be https,
or your own computer's. It runs `agy plugin validate` where Antigravity is installed, and says so
when it can't. The folder it makes stays out of this repo: it names one copy of YouGrow. Install it
with `agy plugin install` and the folder's path, or send it with Google's partner form to list it.

## With a key, to record your chats

Sign in can't record your chats in Work yet. For that, connect your editor with a key: pick
**With a key** under **How it connects**.

Start in YouGrow: open the idea's Page & widget tab, click **Build in your editor** (or **Build in
Antigravity**) and pick your editor. Or open **Work keys** and make a key for it with **Sites**
ticked. Tick **Work** too if you also plan your work in your editor. YouGrow shows the key once,
with the lines for your editor. They use https for every address except your own computer's, so the
key never travels unencrypted to another machine, and they work with any copy of YouGrow, including
one you host yourself or a test copy on your computer. Without Work ticked, the YouGrow Work server
lists no tools.

### Antigravity with a key

1. Paste the lines in a terminal on the computer where Antigravity is installed. When they ask for
   the key, paste it and press Enter. They install this plugin, then add YouGrow's two servers,
   `yougrow-sites` and `yougrow-work`, with `agy mcp add`. The key goes in Antigravity's own
   settings, `~/.gemini/config/mcp_config.json`, which the Antigravity app, IDE and CLI share. The
   lines need a macOS or Linux terminal, or Git Bash on Windows.
2. Open Antigravity, or restart it if it's open. There's nothing to fill in.

For a new key, run the lines again: `agy mcp add` replaces the old one.

### Claude Code with a key

1. Paste the lines in your own terminal, and paste the key when they ask. The first two add
   YouGrow's marketplace from your copy's repo and install this plugin, for example:

   ```
   claude plugin marketplace add your-org/yougrow --sparse .claude-plugin plugins/yougrow
   claude plugin install yougrow@yougrow
   ```

   The rest add `yougrow-sites` and `yougrow-work` with `claude mcp add --scope user`, so the key
   stays in your own Claude Code settings, which the terminal, the desktop app and the VS Code
   extension share. Never use `--scope project`: a project's `.mcp.json` is often committed.
2. Start a new chat. Chats already open keep the servers they started with.

For a newer version of the plugin, run `claude plugin marketplace update yougrow`, then
`claude plugin update yougrow@yougrow`. For a new key, run the lines again: they take off the old
servers first.

### Grok Build with a key

1. Once YouGrow is in Grok Build's Marketplace, open Customize, then Marketplace, and install
   YouGrow. Until then, run the plugin lines YouGrow shows: they copy this folder from your copy's
   repo into `~/.cursor/plugins/local/yougrow`, replacing an older copy. Run them again for a newer
   version.
2. Restart Grok Build, or run Developer: Reload Window. If your organisation turns off local
   plugins, the servers still work on their own.
3. Add the two servers to the Grok Build file in your home folder, `~/.cursor/mcp.json`, never to a
   project's `.cursor/mcp.json`, and paste the key in place of `<your key>` in each.

### VS Code with a key

1. Press **Open in VS Code** in YouGrow and confirm, or run **Chat: Install Plugin from Source**
   from the Command Palette with your copy's repo address. Plugins need the `chat.plugins.enabled`
   setting on.
2. Add the two servers to Copilot's file in your home folder, `~/.copilot/mcp-config.json`, never to
   a project's `.vscode/mcp.json`, and paste the key in place of `<your key>` in each.

If you use Claude Code inside VS Code, follow the Claude Code steps instead: they set up the
extension too.

In Grok Build and VS Code the key stays in that one file, outside every repo. Never put it in your
shell profile: every command an agent runs would then hold it.

### Record these chats in Work

Chats in Antigravity and Claude Code can show in Work as coding sessions. Grok Build and VS Code
chats aren't recorded yet.

1. Make the key with **Work** ticked and recording on: **Record these chats in Work** in Build in
   your editor, or **Record coding sessions** on Work keys. The lines then end with one more. For
   Antigravity:

   ```
   npx -y @yougrowai/node@0.8.0 work-hook install https://your-yougrow-address --for antigravity
   ```

   It keeps the key for this plugin's hooks in your system keychain, or a private file where there
   is none, apart from any Claude Code key. For Claude Code, the line installs Work's hook in your
   own `~/.claude/settings.json`: it shows what it adds and asks first.
2. Start a new conversation. It shows on Work's Today, Doing when it starts and then Waiting from
   the agent's first stop, and lands on a task once its branch or a `link_session` call names the task.

In Antigravity, the plugin's hook runs one small script, `hooks/work-session.mjs`, when a
conversation starts and when the agent stops. It runs Work's hook from `~/.yougrow` if that is
installed, and otherwise does nothing. To stop recording, run
`npx -y @yougrowai/node@0.8.0 work-hook uninstall --for antigravity`.

## Take it off a computer

Stopping the recording leaves YouGrow's servers and their key in your editor. To take everything
off, do this for your editor, then on **Work keys** in YouGrow disconnect the editor under
**Connected apps**, or revoke its key.

Antigravity:

```
agy mcp remove yougrow-sites
agy mcp remove yougrow-work
agy plugin uninstall yougrow
```

Claude Code:

```
claude mcp remove --scope user yougrow-sites
claude mcp remove --scope user yougrow-work
claude plugin uninstall yougrow@yougrow
claude plugin marketplace remove yougrow
```

Grok Build: delete the folder `~/.cursor/plugins/local/yougrow`, and the two servers from
`~/.cursor/mcp.json`.

VS Code: uninstall the YouGrow plugin from its Agent Customizations, and take the two servers out
of `~/.copilot/mcp-config.json`.

## What it never does

- Send email, publish a page or deploy your project.
- Show anyone's name, email address or answers. Results are totals.
- Approve plans, close tasks or turn switches on in Work.

A key that is Read only can read but can't make a page key or connect a page.

## Licence

MIT. See `LICENSE`.
