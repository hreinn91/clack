# Usage, tools and the activity log

[← README](../README.md) · [All docs](../README.md#documentation)

## Usage

**Usage** in the rail shows how much of each agent's plan limits is used, one section per
agent with its own sign, plan and time of the last reading. For Claude: the current
five-hour session, the week, and any limits that apply to one model, each with the time
it starts over. These limits cover everything you do with Claude, on any device, not
only what goes through Clack. Extra pay-as-you-go usage is listed too when it is
switched on. With an API key or a cloud provider there are no plan limits, and the page
says so.

For Codex: the windows your ChatGPT plan has (five hours and a week on Plus), with when
each starts over, and prepaid credits when there are any. These cover everything you do
with Codex: the Codex app, the `codex` command, editors and Clack.

For Antigravity, Clack reads `agy usage --json`. Each bar shows the percentage
**used** in a shared model group, with the reset time when Google reports one.
Account limits include work outside Clack. A missing reading stays unavailable.

In a chat, the small ring beside the send button shows the limit of that chat's agent that
is closest to running out; its card says whose figures they are. It is blue while there is plenty left, turns amber as it runs low and red
near the end. Clicking it lists every limit, and how full the model's context window is
in that chat (known once a turn has finished there).

### The prompt cache

Left of that ring, a lightning bolt in a ring shows whether the chat's **prompt cache**
is still warm. Each request to the model sends the whole conversation; the part that was
sent before can be read from the provider's cache instead of anew, which is much
cheaper and quicker, as long as the cache has not expired. The ring is orange and drains
as the cache's time runs out, turns amber near the end, and is grey once the cache is
cold. Clicking it shows:

- **Warm** with the time left, or **Cold** with how long ago the last request was and
  about how many tokens the next message will write to the cache again.
- **Last request:** how much of it came from the cache, and how many tokens were read
  from the cache, written to it, and read anew.
- **This chat:** how much of everything the chat sent came from the cache.

Nothing is sent to find this out: the agents report these figures with every reply,
and the time left is counted from the last request. (A request just to check would
cost tokens, and renew the cache as well.) The figures are also read back from the
agents' own logs, so they are there after a server restart.

- **Claude** says with each reply how long it wrote the cache for: an hour or five
  minutes, depending on the account (Claude Code on a subscription uses an hour). Every
  request renews it, so the time left is exact.
- **Codex** reports how much came from the cache, but not how long OpenAI keeps it:
  usually 5–10 minutes after the last request, up to an hour when it is quiet. So for
  Codex the card says **Probably warm**, then **May still be warm**, then **Probably
  cold**.

- **Antigravity** can report cache reads and writes per turn. Clack shows the
  counts without estimating expiry. Its Context panel uses the last reported
  window size and token count. Antigravity manages compaction and does not
  provide Clack with separate background task controls.

Each model has its own cache, so the first message after choosing another model, or
switching the chat to the other agent, starts a new one.

The figures are read again after every turn in any chat, when Claude Code reports that
a limit has moved, and with **Refresh** on the page. They come from a part of the Agent
SDK that is marked experimental, so a future version may change or remove it; Clack
then shows what it can still read.

![The Usage page with Claude's and Codex's plan limits: the current session or five hours, and the week](images/screenshot-usage.png)

## Tools and skills

**Tools** in the rail lists what an agent can use in your chats. Pick the agent at the top of the page. Each has its own MCP servers (Codex's
are in `~/.codex/config.toml`, added with `codex mcp add`), skills and built-in tools. For
Claude:

- **MCP servers**, with whether each is connected (or needs signing in, or failed),
  where it is set up (yours, a folder's `.mcp.json`, a claude.ai connector, a plugin),
  and its tools with what they do. Click a server to see its tools.
- **Skills**, every one Claude Code loads, with what each is for and where it comes from
  (built in, yours, a folder's, a plugin's, your Claude account's). Most can also be run
  as `/name`; the ones marked **Claude only** cannot, and Claude uses them on its own.
- **Agents** Claude can hand work to, and **your own slash commands**.
- **Built-in tools** such as Bash, Read and Edit. Claude Code only names these when a
  conversation starts, so the list is the one the most recent chat reported (kept in
  `data/tools.json`), and is empty until a chat has started.

**Everywhere** shows your own setup. Pick a folder to also see what it sets up itself,
such as a `.mcp.json` or skills under `.claude/skills` in it. The filter narrows every
section at once.

The list comes from a short-lived Claude Code process started in that folder, which is
asked and not sent anything, so it costs no tokens. MCP servers connect in the
background, so it takes a few seconds; the answer is kept for five minutes, and
**Refresh** asks again.

For **Antigravity**, Clack lists its own MCP tools and bundled skills, plus configuration
found under `~/.gemini/config`, `.agents` and `.agent`. **Configured** means the server
appears in configuration. Clack does not launch third-party servers to probe them.
Native tools and commands appear as the CLI reports them. Pick a specific folder
to see its project skills and commands.

## Activity log

Everything that happens in a chat is logged: your prompts, agent responses (with the
model that wrote them), tool calls and their results, permission decisions including
requests the server refused on its own, and errors.

Sign-in and device activity is logged too, under **Sign-ins**, with the device and the
network address each event came from:

- signing in with the access token or with a sign-in code (and which device showed the
  code),
- sign-in codes being shown, and the one printed at startup,
- signing out, signing another device out from [Devices](devices.md), and renaming a
  device,
- wrong tokens and refused sign-in codes, and the 10-minute block after 10 failed
  attempts from one address,
- requests refused because they came from another website (once per site every 10
  minutes),
- browsers signed in before devices were listed moving to a sign-in of their own,
- every device being signed out because the access token changed, and devices
  forgotten after a year unused.

What was typed into a failed sign-in is never logged, since a wrong token is often one
typo away from the right one. Neither are sign-in codes or cookies.

- **In the UI:** open **Logs** in the rail, or go to `#/debug/log`. The page opens at the
  newest entries and follows new ones as they arrive. **1d · 5d · 30d · 90d · All** sets
  how far back it reads, 5 days to begin with. Scroll to the top (or press **Show earlier
  entries**) and the 1,000 before them come in, back to the start of that time; from there
  **Go back 30 days** (and so on) carries on above what is shown, and **All** goes back to
  the first entry in the log files. The type filters and the text filter (a device's name
  or an address works too) search all of that time, not just what is loaded: hide **Tools**
  and the prompts and responses go back weeks. The folder name on each entry links to that
  chat; on a sign-in entry, the device's name links to [Devices](devices.md).
- **On disk:** `data/logs/clack-YYYY-MM-DD.jsonl`, one JSON object per line. These files
  are the complete record and are never trimmed or deleted by Clack.

```bash
tail -f data/logs/clack-$(date +%F).jsonl
```

Prompts and responses are logged in full. Tool inputs and results are cut to their first
2,000 characters.
