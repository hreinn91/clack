# Clack

Clack is a self-hosted workspace for Claude Code, Codex and Google Antigravity. Work on the same project
from your browser, phone or desktop app while the agents run on your server.

![Clack’s Synthwave workspace with project chats in the sidebar and an open conversation](docs/images/screenshot-synthwave.png)

## Features at a glance

- Ask Claude to sketch an approach, then hand the same chat to Codex. [Agents and switching](docs/agents.md)
- Group chats by project, attach screenshots, mention files with @ and review Git diffs file by file. [Chats and folders](docs/chats.md)
- Fork a chat to take it another way, or let an agent spread work over sub sessions, one per repository, that report back to it; you approve them first. [Sub sessions and forks](docs/chats.md#sub-sessions-and-forks)
- Find anything said in a chat with ⌘F: every match marked, a list of them by message, and marks along the scrollbar. [Finding text in a chat](docs/chats.md#finding-text-in-a-chat)
- Browse and read the files in a chat's folder, with each file's changes a tab away; pick lines to link to them or mention them in your message. [Files](docs/chats.md#files)
- Switch the sidebar to Edit mode to open and edit any file in your folders, hidden ones too, in tabs that save themselves, with git changes marked, quick open (⌘P) and search in files (⌘⇧F). [Edit mode](docs/editor.md)
- Follow a live plan, approve the next step, or hand a saved plan to another model in a different chat. [Plans and progress](docs/chats.md#saved-plans)
- Read each reply as a short checklist of steps with the details folded, or switch to the raw view. [Steps and Raw](docs/chats.md#steps-and-raw)
- Write messages with Markdown formatted as you type, the signs showing only on the line you are editing; make the message box as tall as you like. [The interface](docs/interface.md)
- Speak a message instead of typing it with any agent. Tap ⌘⇧Space (or hold it to talk), and your words land in the message box to read over. Transcribed on your own server by whisper.cpp; optional. [Voice input](docs/chats.md#voice-input)
- Set several chats going and see which are working, which need you and which have a reply to read. [The Active list](docs/chats.md#the-active-list)
- Keep the chats you work in open as tabs, and show two of them side by side: ⌘-click for a tab, ⌥-click for beside. [Tabs and two chats side by side](docs/chats.md#tabs-and-two-chats-side-by-side)
- Keep Markdown notes and a library of reusable prompts you can edit in any chat. [Notes and prompt library](docs/notes.md)
- Get pages, small apps, documents and diagrams as artifacts beside the chat, with every version kept, and see a chat's artifacts and the diagrams and charts in its replies at a glance, as cards. [Artifacts](docs/artifacts.md)
- Zoom into Mermaid diagrams in replies and save them as PNG or SVG. [Diagrams](docs/diagrams.md)
- Check usage limits, see whether a chat's prompt cache is still warm, inspect available tools and review the activity log. [Usage and tools](docs/usage-and-tools.md)
- See how you use the agents over time: tokens, cost, models, projects, tools and your busiest hours. [Stats](docs/stats.md)
- Browse files, open a server terminal, and pick or save a theme, with a background picture if you like. [Interface](docs/interface.md)
- Connect to an existing server or start one from a native window. [Desktop app](docs/desktop.md)
- Sign in your phone by scanning a QR code, and see and sign out every signed-in device. [Devices](docs/devices.md)

<table>
  <tr>
    <td width="50%"><a href="docs/chats.md#context-background-work-plans-and-changes"><img src="docs/images/screenshot-plan.png" alt="A plan checklist in a chat, updated as the agent works"></a><br><sub><b>Plans</b>: follow the agent's checklist as it works.</sub></td>
    <td width="50%"><a href="docs/notes.md"><img src="docs/images/screenshot-notes.png" alt="A note in the preview, with a task list and highlighted code"></a><br><sub><b>Notes</b>: markdown notes in a tree, next to your chats.</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/diagrams.md"><img src="docs/images/screenshot-diagrams.png" alt="A diagram of Clack's architecture drawn in a reply"></a><br><sub><b>Diagrams</b>: Mermaid drawn in the reply, click to zoom.</sub></td>
    <td width="50%"><a href="docs/usage-and-tools.md#usage"><img src="docs/images/screenshot-usage.png" alt="The Usage page with Claude's and Codex's plan limits"></a><br><sub><b>Usage</b>: plan limits at a glance.</sub></td>
  </tr>
</table>

## Requirements

| | From source | Desktop app | Docker |
| --- | :---: | :---: | :---: |
| [Node.js](https://nodejs.org) 24 or newer | ✓ | to build the app or start a local server | — |
| At least one signed-in agent | on the server | on the server you connect to | inside the container |
| [Rust](https://rustup.rs) (and WebKitGTK on Linux) | — | to build it | — |
| [Docker](https://docs.docker.com/get-docker/) with Compose 2.24+ | — | — | ✓ |

Sign in to one or more agents on the server. You can switch agents during a chat.

- **Claude Code** needs a Claude subscription (Pro or Max) or an Anthropic API key. It
  comes with Clack (through the Agent SDK); sign it in once with `claude auth login`.
- **Codex** needs a ChatGPT plan (Plus or higher) or an OpenAI API key, and the `codex`
  command: `brew install codex` or `npm install -g @openai/codex`, then `codex login`.
  Clack is checked against Codex CLI 0.177.4 ([which versions](docs/agents.md#which-versions)).
- **Google Antigravity** uses the [Antigravity CLI](https://antigravity.google/docs/cli/acp/).
  Install `agy`, run `agy login` and choose a Gemini model. See [setup and permissions](docs/agents.md#google-antigravity).

See [Agents](docs/agents.md) for API keys, signing in on a server without a
browser, and switching between agents.

## Install and run

```bash
git clone https://github.com/hreinn91/clack.git
cd clack
npm install
npm run build
npm start
```

Open `http://127.0.0.1:4317` on this computer and enter the access token printed at
startup. The browser stays signed in. To connect from a phone or another computer,
set `CLACK_HOST=0.0.0.0` in the repository’s `.env` and restart Clack. Use the
printed “Local network” address or scan the sign-in QR code. [Devices](docs/devices.md)

- Run `node -v` in the shell that starts Clack to check it is Node 24 or newer: the
  build can succeed on an older version, but the server will not start.
- On Linux, `npm install` compiles the terminal support and needs a C++ toolchain
  (`build-essential` and `python3` on Debian and Ubuntu).
- Settings such as the port, the data directory and the token go in `.env`; see
  [Configuration](docs/configuration.md). Everything has a default.
- To update, `git pull`, then `npm install`, `npm run build` and start it again.

## Desktop app

The desktop app is a native window onto a Clack server: the same app as in the browser,
which keeps working beside it. When it opens it connects to `http://localhost:4317`
(or the server you used last), and if nothing answers it offers to connect elsewhere or
to **Start Clack** on this computer, from your Clack folder with your Node.js. A server
it started stops when the app quits.

Build it after the steps above, with [Rust](https://rustup.rs) installed (on Linux,
also Tauri's [prerequisites](https://tauri.app/start/prerequisites/)):

```bash
cd desktop && npm install && cd ..
npm run desktop          # run it from source
npm run desktop:build    # build the app for this computer
```

The app lands in `desktop/src-tauri/target/release/bundle/`: `Clack.app` and a `.dmg` on
a Mac, `.msi` and `.exe` on Windows, `.deb`, `.rpm` and `.AppImage` on Linux. On a Mac,
`open desktop/src-tauri/target/release/bundle/macos/Clack.app` runs it, and copying it
to `/Applications` installs it. The **Desktop app** workflow in `.github/workflows`
builds all three platforms on GitHub. See [Desktop app](docs/desktop.md) for the details.

## Docker

With Docker and Docker Compose (2.24 or newer) nothing else needs installing:

```bash
docker compose up -d
```

The first run builds the image, which takes a few minutes. (Homebrew installs Compose as
`docker-compose`; if `docker compose` is not found, use `docker-compose` instead.) Then:

1. **Get the access token.** It is printed when the container starts:

   ```bash
   docker compose logs clack
   ```

2. **Sign Claude Code in**, once. It asks you to open a link and paste a code back:

   ```bash
   docker compose exec clack claude auth login
   ```

   Or run `claude setup-token` on any computer and put the token it prints in `.env` as
   `CLAUDE_CODE_OAUTH_TOKEN`, then `docker compose up -d` again.

3. **Sign Codex in**, if you want it as well. The image includes it:

   ```bash
   docker compose exec clack codex login --device-auth
   ```

   Device code sign-in has to be allowed in your ChatGPT account's security settings.
   Or put an OpenAI API key in `.env` as `CODEX_API_KEY`. Without either, Clack runs
   without Codex.

4. **Open** `http://127.0.0.1:4317` on the host. For access from other devices, set
   `CLACK_HOST=0.0.0.0` in `.env` and run `docker compose up -d` again. To print a
   sign-in QR code at startup, also set `CLACK_URL` to the host’s reachable address,
   such as `http://192.168.1.20:4317`. [Devices](docs/devices.md)

For Google models, use the [optional Antigravity overlay](docs/docker.md#google-antigravity).

The data directory is `./data` on the host; the agents' sign-ins and conversations are
in the `clack-home` volume. After changing `.env`, run `docker compose up -d` again; after
updating the code, `docker compose up -d --build`. See [Docker](docs/docker.md) for what
lives where, the settings, what the image holds, and using your SSH keys in it.

## Documentation

| Page | What is in it |
| --- | --- |
| [The interface](docs/interface.md) | The window and sidebar, the Data page with its file tree and terminals, and the themes (saved themes, background pictures) |
| [Edit mode](docs/editor.md) | Every file in your folders: the file tree, tabs, editing and saving, changes made on disk by agents, git changes, quick open and search in files |
| [Chats and folders](docs/chats.md) | Where chats work, managing chats and folders, model and effort, the Steps and Raw views, context, background work, plans, reviewing changes, reading the folder's files, @ mentions, attachments |
| [Agents](docs/agents.md) | Sign-in, permissions and switching between Claude Code, Codex and Antigravity |
| [Artifacts](docs/artifacts.md) | What agents make for you beside the chat: kinds, versions, the Artifacts page, and how pages are sealed off |
| [Notes](docs/notes.md) | Nested notes, reusable prompts, Markdown editing and export |
| [Diagrams](docs/diagrams.md) | Mermaid diagrams in replies and notes, the viewer, and the diagram skill |
| [Usage, tools and the activity log](docs/usage-and-tools.md) | Plan limits, the prompt cache, MCP servers and skills, and the log of everything that happened |
| [Stats](docs/stats.md) | Your use of each agent over time, where the figures come from, and what is read |
| [Devices](docs/devices.md) | Signing in another device with a QR code, the code printed at startup, and the list of signed-in devices |
| [Desktop app](docs/desktop.md) | The desktop app in full, and building it |
| [Docker](docs/docker.md) | What lives where, settings, the image, SSH keys |
| [Configuration](docs/configuration.md) | Every setting in `.env` |
| [Security](docs/security.md) | What the folder limit covers and what it does not, terminals, the network and the token |
| [Development](docs/development.md) | Running from source with hot reload, checks and tests, and the code layout |

## Security at a glance

Clack lets whoever signs in have an agent run commands on the server computer as you.
Read [Security](docs/security.md) before sharing it, but in short:

- **Folder limits vary by agent.** Claude checks file paths. Codex and Antigravity use sandboxes.
  A signed-in user can approve commands and add project folders.
- **Terminals** on the Data page are shells on the server as your user; set
  `CLACK_TERMINAL=off` to remove them.
- **The connection is plain HTTP.** Clack listens on loopback by default. Keep that
  setting for SSH tunnelling, and enable LAN access only on a network you trust.
  Never forward its port to the internet.
- **The access token** grants access to every chat. To sign all browsers out, change
  `CLACK_TOKEN` or delete the generated `~/.config/clack/token` file, then restart.
  To sign out one, use [Devices](docs/devices.md).
- **Sign-in QR codes** work once, for two minutes, and only a signed-in device can make
  one. Every sign-in and refused attempt is in the activity log.
- **Prompts and replies are logged** in plain text in `data/logs`, and unsent messages
  are kept in `data/drafts.json`.

## Development

```bash
npm run dev      # the server with auto-restart and Vite with hot reload (port 5173)
npm run check    # type checks
npm test         # the server's tests
```

See [Development](docs/development.md) for the code layout.
