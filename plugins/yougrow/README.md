# YouGrow plugin for Antigravity

Build a page for one of your YouGrow ideas in your own project, in your brand's voice and look,
with the idea's waitlist on it. Then connect the live page and read how it is doing.

## What it adds

- **Sites tools**, through the `yougrow-sites` server the setup lines add: your brand, its look, your ideas, an idea's waitlist and its page results, search
  over what your brand wrote, the waitlist kit for a page, and connecting a live page.
- **Work tools**, through `yougrow-work`: your team's tasks, plans and log in YouGrow Work.
- **Skills**: build an idea's page, add the waitlist to a page, read how the pages are doing.
- **Rules**: plain words in your brand's voice, pages everyone can use, and keeping keys and
  people's details out of your project.
- **Work sessions**, if you want them: each conversation shows in Work as a coding session, with no
  transcript. See below.

## Set it up

1. In YouGrow, open the idea's Page & widget tab and click **Build in Antigravity**, or open
   **Work keys** and make a key for Antigravity. It opens **Sites**; tick **Work** too if you also
   plan your work in Antigravity. YouGrow shows the key once, with the lines to run.
2. Paste those lines in a terminal on the computer where Antigravity is installed. When they ask
   for the key, paste it and press Enter. They install this plugin, then add YouGrow's two servers,
   `yougrow-sites` and `yougrow-work`, with `agy mcp add`. The key goes in Antigravity's own
   settings, `~/.gemini/config/mcp_config.json`, which the Antigravity app, IDE and CLI share. The
   lines need a macOS or Linux terminal, or Git Bash on Windows.
3. Open Antigravity, or restart it if it's open. There's nothing to fill in.

The lines use https for every address except your own computer's, so the key never travels
unencrypted to another machine. They work with any copy of YouGrow, including one you host yourself
or a test copy on your computer. Without Work ticked, the YouGrow Work server lists no tools. For a
new key, run the lines again: `agy mcp add` replaces the old one.

## Record these chats in Work

1. Make the key with **Work** ticked and recording on: **Record these chats in Work** in Build in
   Antigravity, or **Record coding sessions** on Work keys. The lines then end with one more:

   ```
   npx -y @yougrowai/node@0.7.0 work-hook install https://your-yougrow-address --for antigravity
   ```

   It keeps the key for this plugin's hooks in your system keychain, or a private file where there
   is none, apart from any Claude Code key.
2. Start a new conversation. It shows on Work's Today, Doing when it starts and then Waiting from
   the agent's first stop, and lands on a task once its branch or a `link_session` call names the task.

The plugin's hook runs one small script, `hooks/work-session.mjs`, when a conversation starts and
when the agent stops. It runs Work's hook from `~/.yougrow` if that is installed, and otherwise does
nothing. To stop recording, run `npx -y @yougrowai/node@0.7.0 work-hook uninstall --for antigravity`.

## Take it off a computer

Stopping the recording leaves YouGrow's servers and their key in Antigravity. To take everything
off, run these, then revoke the key in YouGrow on **Work keys**:

```
agy mcp remove yougrow-sites
agy mcp remove yougrow-work
agy plugin uninstall yougrow
```

## What it never does

- Send email, publish a page or deploy your project.
- Show anyone's name, email address or answers. Results are totals.
- Approve plans, close tasks or turn switches on in Work.

A key that is Read only can read but can't make a page key or connect a page.

## Licence

MIT. See `LICENSE`.
