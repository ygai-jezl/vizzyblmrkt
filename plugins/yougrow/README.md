# YouGrow plugin for Antigravity

Build a page for one of your YouGrow ideas in your own project, in your brand's voice and look,
with the idea's waitlist on it. Then connect the live page and read how it is doing.

## What it adds

- **Sites tools**: your brand, its look, your ideas, an idea's waitlist and its page results, search
  over what your brand wrote, the waitlist kit for a page, and connecting a live page.
- **Work tools**: your team's tasks, plans and log in YouGrow Work.
- **Skills**: build an idea's page, add the waitlist to a page, read how the pages are doing.
- **Rules**: plain words in your brand's voice, pages everyone can use, and keeping keys and
  people's details out of your project.
- **Work sessions**, if you want them: each conversation shows in Work as a coding session, with no
  transcript. See below.

## Set it up

1. In YouGrow, open the idea's Page & widget tab and click **Build in Antigravity**, or open
   **Work keys** and make a key for Antigravity. It opens **Sites**; tick **Work** too if you also
   plan your work in Antigravity. YouGrow shows the key once.
2. In a terminal, run the install line YouGrow shows.
3. In Antigravity, open `/plugin` and turn YouGrow on. It asks for your YouGrow address, the one you
   open YouGrow on without `https://` (such as `app.example.com`), and the key. Antigravity keeps
   both on your computer.

The plugin always talks to YouGrow over https, so the key never travels unencrypted. Works with any
copy of YouGrow served over https, including one you host yourself: the address is yours. Without
Work ticked, the YouGrow Work server lists no tools.

## Record these chats in Work

1. On **Work keys**, make a key for Antigravity with **Work** ticked and **Record coding sessions** on.
2. In your own terminal, run the line below with your YouGrow address. It asks for the key and keeps
   it in your system keychain, or a private file where there is none, apart from any Claude Code key.

   ```
   npx -y @yougrowai/node@0.7.0 work-hook install https://your-yougrow-address --for antigravity
   ```

3. Start a new conversation. It shows on Work's Today, Doing when it starts and then Waiting from
   the agent's first stop, and lands on a task once its branch or a `link_session` call names the task.

The plugin's hook runs one small script, `hooks/work-session.mjs`, when a conversation starts and
when the agent stops. It runs Work's hook from `~/.yougrow` if that is installed, and otherwise does
nothing. To stop recording, run `npx -y @yougrowai/node@0.7.0 work-hook uninstall --for antigravity`.

## What it never does

- Send email, publish a page or deploy your project.
- Show anyone's name, email address or answers. Results are totals.
- Approve plans, close tasks or turn switches on in Work.

A key that is Read only can read but can't make a page key or connect a page.

## Licence

MIT. See `LICENSE`.
