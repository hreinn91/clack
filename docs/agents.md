# Claude Code, Codex and Google Antigravity

[← README](../README.md) · [All docs](../README.md#documentation)

Choose a model to start a chat. You can switch agents at any time between turns.

## Signing in

Sign in to at least one agent as the user who runs the Clack server. Claude needs a Claude
subscription (Pro or Max) or an Anthropic API key; Codex needs a ChatGPT plan (Plus or
higher) or an OpenAI API key. API keys go in `.env` (see [Configuration](configuration.md)).

Sign in to Claude Code once on the server computer, if you have not already:

```bash
claude auth login
```

To have Codex too, install the `codex` command
([Codex CLI](https://github.com/openai/codex), for example `brew install codex` or
`npm install -g @openai/codex`) and sign it in once:

```bash
codex login
```

Clack finds `codex` on the `PATH`. Without it, Codex is listed as unavailable.

The **Help** page in Clack says whether each agent is signed in, and has the same
instructions, including how to sign in inside the [Docker](../README.md#docker) container.

On a server without a browser, use `codex login --device-auth` and complete the
login on another device. For Claude, run `claude setup-token` on a computer with a
browser and set `CLAUDE_CODE_OAUTH_TOKEN` on the server.

### Google Antigravity

Install the [Antigravity CLI with ACP](https://antigravity.google/docs/cli/acp/) on the server.
Clack uses the CLI's own Google sign-in. On a headless server use `agy login --no-browser` for the first command.

```bash
agy login
agy login --status
agy models
```

Open **Help → Check again** and pick a model under **Antigravity · Google**. The effort
picker groups the thinking levels of one model. Changing effort keeps the same avatar.
If `agy` is missing from the server's `PATH`, set `CLACK_ANTIGRAVITY_PATH` to the executable
and restart Clack. `CLACK_ANTIGRAVITY=off` disables discovery. Linux also needs working
bubblewrap and user namespaces. Docker uses an [optional overlay](docker.md#google-antigravity).

New Antigravity chats start in **Ask before changes**. Switching to Antigravity keeps
**Plan only** if selected, otherwise it returns to **Ask before changes**. You can
enable **Accept file edits** for the workspace. CLI permission rules still apply.
Clack uses one-time approvals and leaves Antigravity's Auto mode out of this menu.
See [folder limits](security.md#what-the-folder-limit-covers).

For example, select **Plan only** and ask Gemini to plan a migration. Open **Plans**
to review the proposal. In a different chat use **+ → Insert a plan** to give it to
Claude or Codex, add any extra instructions and send. Antigravity also has Clack's
artifact, checklist and sub-session tools, plus the bundled skills.

### Which versions

- **Claude Code** comes with Clack: the copy bundled with the Claude Agent SDK in
  `server/package.json` (0.3.346) is used unless `CLACK_CLAUDE_PATH` names another one,
  which should be at least as new.
- **Codex** is the one you install. Clack talks to it through `codex app-server`, a
  protocol that is still partly experimental, and is checked against **Codex CLI 0.177.4**
  (written against 0.170.0); the Docker image installs that version. Newer releases
  usually work, since Clack ignores what it does not know. After updating Codex,
  `npm run codex:types` (in `server/`) writes the protocol's types for the installed
  version to `server/codex-types/`, to compare with `server/src/agents/codex/protocol.ts`.
- **Antigravity** uses [`agy acp`](https://antigravity.google/docs/ide/extensions/acp/),
  tested with CLI 1.5.30. Clack starts a separate worker for each turn and resumes
  the native conversation. Update the CLI if it lacks ACP session support.

## How the agents work together

- **Starting them.** Nothing needs starting by hand. Clack starts Claude Code for a chat when
  it is needed, as before, and starts `codex app-server` itself the first time it needs
  Codex (when the model list is first asked for). One app-server serves every Codex chat,
  and it is started again if it stops. All Codex needs is the `codex` command installed
  and signed in (`codex login`). Without the command, Clack still starts and runs as
  usual: Codex is listed as not installed, the same way as one that is not signed in, and
  Clack never tries to start it. Install it and press **Check again** on the **Help** page.
- **One agent is enough.** With only one signed in, Clack works on that one: new chats
  start on it, and unavailable agents are listed in the model menu with why it cannot be used (such as
  "not signed in"). The message box says so too if a chat's agent is not signed in. Sign in
  on the server and press **Check again** on the **Help** page; there is no need to restart.

- **Picking.** The model menu groups models under **Claude · Anthropic**, **Codex · OpenAI**
  and **Antigravity · Google** and shows the account tier when available. An agent that cannot be used is listed with the reason (such as "not
  signed in"). Before the first message any model can be picked: the chat starts on its
  agent. New chats start on the agent and model you used last.
- **Telling them apart.** Each [avatar](chats.md#avatars) shows the model family through its colors and emblem. The
  provider's sign (Claude's spark, Codex's `>_` prompt or Antigravity's arch) appears before each
  chat's title in the sidebar, in the quick switcher, the activity log, and on the
  **agent chip** first under the chat's title. The chip opens a card with the agent, the
  plan, the model and mode, the plan's limits, and a button to switch.
- **Switching mid-chat.** Pick another agent's model in the menu (or **Switch to …** on
  the chip) and confirm. The chat keeps everything said so far. A line across the
  conversation marks where it moved, and with your next message the new agent is handed
  the conversation as text: the latest turns in full, older ones shortened, one line per
  tool call. It starts with an empty memory otherwise: what the other agent changed in
  the folder is on disk, but what it read or ran is not in the new agent's memory. You
  can switch back and forth; each agent keeps its own part of the chat, and rename,
  archive and delete apply to all of it, with the import exception below.
- **Modes.** Claude and Codex support four modes. [Antigravity](#google-antigravity) supports three. For Codex: **Ask before changes** runs in Codex's read-only sandbox and asks
  before changing anything or going online; **Accept file edits** lets Codex write and
  run commands inside the folder and asks before going outside it or online; **Plan
  only** uses Codex's plan mode; **Auto** has Codex's own reviewer answer its approvals,
  and only what it would refuse is asked.
- **What differs.** For Codex, "Always allow" on a permission card reads **Allow for this
  chat**: it lasts while the chat runs, not for good. Codex's context card shows how full
  the window is and how it splits into input, cached input, replies and thinking, but not
  the breakdown by category that Claude Code gives. Codex has no subagent list or slash
  commands of its own, so those sections stay empty for it. When an MCP server asks for
  details (Codex passes those requests on), the card shows a small form.
- **Conversations started elsewhere.** As with Claude Code, chats you had with the
  `codex` command in a folder Clack knows show up in the sidebar and can be carried on.
- **Imported Antigravity chats.** Clack lists conversations returned by `agy acp` in
  folders you added or created in Clack. This covers CLI history, without importing
  unrelated Google app or IDE conversations. **Remove from Clack** archives the
  whole chat, including parts from other agents. Use **Take out of archive** to
  restore it. The original CLI conversation stays intact. A fork has its own ID.
  For a chat created in Clack, **Delete** checks that the CLI's deletion preview
  matches exactly one conversation with that ID before deleting it.

## Conversations outside Clack

Claude Code stores its conversations under `~/.claude/projects` on the server. They
are separate from the chats on claude.ai. For a chat that started and stayed on Claude,
use the ID from its address (`#/s/<id>`) and run this in the project folder:

```bash
claude --resume <session-id>
```

For a chat that switched agents, look up the provider and session ID for the part you
want in `data/chats.json`. Use its Claude session ID with the command above, or
`codex resume <session-id>` for Codex or `agy --resume <session-id>` for Antigravity.
