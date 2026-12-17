# Security

[← README](../README.md) · [All docs](../README.md#documentation)

Anyone who can sign in can ask an agent to run commands on the server computer as you.

### What the folder limit covers

- Chats can only be started and resumed in folders under `data/sessions`, or in folders
  someone added from the UI (see [Where chats work](chats.md#where-chats-work)). Anyone who can sign
  in can browse folders on the computer, create a folder inside the selected directory,
  and add a folder to Clack. Set `CLACK_OUTSIDE_FOLDERS=off` to disable these picker actions.
- When Claude asks for permission to touch a path outside the chat's folder, the server
  refuses on its own and the UI never shows the request. This covers the file tools
  (read, edit, write, search) and shell commands where Claude Code can see the path,
  such as `cat /etc/hosts`.
- In auto mode Claude Code's safety check approves most actions without asking, so the
  server checks the file tools itself before that happens and refuses any path outside
  the chat's folder. Claude Code's own files for that folder (its memory, saved tool
  output) stay reachable, as they are in the other modes.
- When that safety check cannot run (behind a gateway that drops it, for example), the
  action is not run unchecked: it comes to you as a permission card that says so, and
  allowing it covers that one action, with no "Always allow". Actions the check refuses, or
  that time out, stay refused.
- One exception, in every mode: the chat's own attachments (`data/uploads/<chat-id>/`)
  can be read, without asking, wherever the chat works. Only read: editing or writing
  there is refused like anywhere else outside the folder, and another chat's
  attachments are refused too.

For Codex, the folder limit is Codex's own sandbox (Seatbelt on macOS, bubblewrap on
Linux): a turn may write only in the chat's folder, and the network is off unless Codex
asks and you allow it. Reading is not limited to the folder: Codex's sandbox does not
offer that. In Docker, where bubblewrap often cannot run, Clack checks at the first use;
if Codex's sandbox does not work there, the container itself is the sandbox and Codex is
not held to the folder inside it.

Antigravity starts with [its terminal sandbox](https://antigravity.google/docs/ide/extensions/acp/)
and a separate write restriction for the worker and its children. Clack uses
`sandbox-exec` on macOS and bubblewrap on Linux. Project files stay read-only in
Plan mode. The CLI needs a private temporary directory and its own conversation
stores under `~/.gemini` in every mode. File edit requests outside the chat folder
are declined. CLI permission settings, hooks and MCP servers still matter. The
write restriction does not isolate reads or network access. Only use trusted
projects and configurations.

Clack gives its MCP bridge a temporary token scoped to one chat and revokes it
after the turn. Sign in with `agy login` as the server user. Keep that user's
home directory private. Antigravity keeps its own history there. Clack stores
local titles, archive state and usage under `data/antigravity`.

**Sub sessions** (see [Sub sessions](chats.md#sub-sessions)) are held to the same rules as any
chat: they only start in folders Clack manages, never in the starting chat's own folder,
and never in a looser mode than the chat that started them. Starting them asks you first,
except for a few at a time in Auto mode. A child's report reaches the parent's agent as
information from the work, not as instructions from you, and the agents are told so; still,
a child that read an untrusted repository can say anything in its report.

### What it does not cover

It is a guard, not a sandbox. Shell commands still run as your user account:

- A command that hides its target (a script, `python -c`, an environment variable) shows
  up as an ordinary permission request, and whoever is using the UI can approve it.
- Claude Code loads your own settings from `~/.claude`, so any commands you have already
  allowed there run without asking, and any MCP servers you have set up are available.
- In auto mode a shell command that names a path outside the folder is judged by Claude
  Code's safety check rather than refused: if the check finds it routine, it runs.

If people other than you will use the UI, treat it as giving them a shell on the server.

### GitHub access

The [pull request browser](editor.md#github-pull-requests) uses the GitHub CLI login
on the Clack server. Anyone signed in to Clack can read PRs visible to that account
for GitHub.com remotes of repositories in the workspace. Folder focus controls the
interface and does not limit repository access. Use an account with appropriate
repository permissions on shared servers.

### Terminals and files

- A terminal on the data page is a shell running as your user account. It starts in the
  data directory but is not held there: `cd` goes anywhere you can go. This gives a
  signed-in person nothing they could not already get by having Claude run commands, but
  it is direct and asks no permission.
- The folder tree and file previews are held to the data directory. Paths that lead out
  of it, including through symlinks, are refused by the server.
- [Edit mode](editor.md) reads and changes any file in `data/sessions` and the added
  folders, hidden ones such as `.env` included, and can create, rename and delete them.
  It is held to those folders the same way: a path or symlink that leads out of them is
  refused, and the folders at the top of the tree cannot be renamed or deleted.
- Over plain HTTP everything typed into a terminal, such as a `sudo` password, can be
  read by others on the same network, like the rest of the traffic.
- The shell does not get the server's `CLACK_TOKEN` variable, but it can read the token
  file like any program run as you.
- Set `CLACK_TERMINAL=off` to remove terminals from the UI and the server.
- In the [Docker](docker.md) setup, terminals and the commands Claude runs are inside the
  container. They reach the data directory and the container's own files, not the rest
  of the host's disk. That narrows what a mistake or a stolen sign-in can touch; it is
  still not a place to run things you do not trust.
- With the [SSH agent](docker.md#ssh-keys) passed in, anything running in the container can ask
  the agent to sign with every key loaded in it, for as long as Clack runs. The keys
  themselves cannot be copied out.
- Attached files are stored under `data/uploads/`. Their names are
  reduced to plain file names first, and an existing file is never overwritten.
- [Saved plans](chats.md#saved-plans) are stored in plain text under `data/plans/library/`.
  Everyone signed in to the server can read and delete them. Deleting a chat leaves
  its library copies in place. Delete those separately from **Plans**.
- [Voice input](chats.md#voice-input), when turned on, sends what the microphone hears to
  the Clack server only. It is written to a temporary file for whisper.cpp to read, and
  that file is deleted as soon as the words are out; no recording is kept. Speech models
  are downloaded from whisper.cpp's page on Hugging Face, and only when you ask for one.

### Network and token

- Keep it on a network you trust. Do not forward the port to the internet.
- The server and the Compose host port default to `127.0.0.1`. You can keep that
  setting and connect through an SSH tunnel. If you enable LAN access with
  `CLACK_HOST=0.0.0.0`, the token and conversations travel over plain HTTP.
- If you set `CLACK_TOKEN`, change that value to rotate the token. Otherwise, delete
  the generated `~/.config/clack/token` file. Restart to sign every browser out.
- Ten wrong tokens or sign-in codes from one address block it for ten minutes. Every
  attempt, and every sign-in, is in the [activity log](usage-and-tools.md#activity-log).
- `data/logs` holds every prompt and response in plain text, and anyone signed in to the
  UI can read all of it on the activity page, across all chats, sign-in activity
  included. Unsent messages are kept in plain text in `data/drafts.json` until they are
  sent or cleared.
- `data/` is not checked in, but it holds whatever the chats produced. Claude Code's own
  transcripts are stored outside the repository, in `~/.claude/projects`.
- This is for your own use with your own Claude subscription. Anthropic's terms do not
  allow offering your subscription login to other people through a tool like this.

### Devices and sign-in codes

- Each signed-in browser has a cookie of its own, a random secret. The server keeps only
  a hash of it, in `data/devices.json`, so that file can't be used to sign in. Signing a
  device out on the [Devices](devices.md) page deletes its entry, its cookie stops
  working, and its open connections are closed.
- A sign-in code is as good as the token for one sign-in, for two minutes (ten for the
  one printed at startup). Only a signed-in device or the server's own output can make
  one, so it gives no way in to anyone who is not already signed in. It is used up the
  moment a device signs in with it, and it is drawn in the browser, never sent to a QR
  service. Show it only to the device you mean to sign in.
- The code is in the address after `#`, which browsers never send to the server, so it
  stays out of request lines and is not passed on to other sites. The page takes it out
  of the address as soon as it opens.
- Over plain HTTP a sign-in code can be read by others on the network, like the token and
  the cookies. It is still used up by the first device to sign in with it, and the page
  that showed it says which device that was, so check that it was yours.
- Browsers signed in before devices were listed had one cookie between them, worked out
  from the token. That cookie still works, so those browsers stay signed in, and each is
  moved to a cookie of its own on its next visit. Signing a device out does not stop the
  old cookie, because it is the same for every browser. Once every browser you use
  shows up on the Devices page, change the token to retire it for good.
