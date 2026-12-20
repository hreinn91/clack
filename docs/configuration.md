# Configuration

[← README](../README.md) · [All docs](../README.md#documentation)

Every setting is optional and has a default. Copy `.env.example` to `.env` beside
`package.json` and set the ones you want; the server reads it when it starts, so restart
it after a change. Settings can also be passed as environment variables, which take
precedence over `.env`.

Docker Compose applies `CLACK_HOST` and `CLACK_PORT` to its published port on the host. See
[Docker settings](docker.md#settings) for host port and volume mappings.

| Applies to | Setting | Default | What it does |
| --- | --- | --- | --- |
| Server | `CLACK_PORT` | `4317` | The port the server listens on. |
| Server | `CLACK_HOST` | `127.0.0.1` | The address Clack listens on. Set to `0.0.0.0` to accept connections on all IPv4 interfaces. The Vite development server uses the same setting. |
| Server | `CLACK_DATA_DIR` | `./data` in the repository | The [data directory](chats.md#where-chats-work): chat folders, notes, logs, uploads and remembered settings. Chats run in folders under `<this>/sessions`, or in folders added from the UI. |
| Server | `CLACK_TOKEN` | generated | The access token for signing in. Unset, one is made on first start and saved in `~/.config/clack/token`; delete that file and restart for a new one, which signs every browser out. |
| Server | `CLACK_URL` | Auto-detected when listening on `0.0.0.0` outside Docker | The address used in sign-in QR codes, such as `http://192.168.1.20:4317`. Set it when devices use a tunnel or Docker host address. |
| Server | `CLACK_USER_NAME` | the account's name | The name your own messages are shown under. |
| Server | `CLACK_IDLE_MINUTES` | `20` | Minutes before Clack stops an idle agent process. Reading a chat keeps its history in memory for this long after the last viewer leaves. When reopening an idle chat, Clack checks the saved transcripts for changes before reusing them. |
| Sub sessions | `CLACK_CHILD_CHATS_RUNNING` | `4` | How many of one chat's [sub sessions](chats.md#sub-sessions) work at once; the rest wait their turn. |
| Sub sessions | `CLACK_CHILD_CHATS_TOTAL` | `25` | How many sub sessions one chat may start in all. |
| Sub sessions | `CLACK_CHATS_RUNNING` | `8` | How many chats may work at once in all of Clack before sub sessions wait (chats you write in are never held back). |
| Sub sessions | `CLACK_CHILD_CHATS_AUTO` | `3` | How many sub sessions a chat in Auto mode may start at once without asking you. `0` always asks. |
| Sub sessions | `CLACK_CHILD_CHATS_USAGE` | `85` | The plan usage (percent of the current window) past which no sub sessions are started. `100` turns the check off. |
| Features | `CLACK_TERMINAL` | on | `off` removes the terminals from the [Data page](interface.md#data-page) and the server. The folder tree and file previews stay. |
| Features | `CLACK_OUTSIDE_FOLDERS` | on | `off` keeps chats in `data/sessions` only: folders on the computer can then not be added or browsed from the UI. |
| Voice input | `CLACK_VOICE_INPUT` | `off` | `on` adds a microphone to the message box, to [speak a message](chats.md#voice-input) instead of typing it. It is transcribed on the server by whisper.cpp. Without whisper.cpp or a model, Clack starts as usual and says voice input is not enabled. |
| Voice input | `CLACK_WHISPER_PATH` | `whisper-cli` on the `PATH` | A whisper.cpp `whisper-cli` command that is not on the `PATH`. |
| Voice input | `CLACK_WHISPER_MODEL` | a model downloaded from the UI | A whisper.cpp model file (`ggml-*.bin`) to use instead of the ones downloaded into `data/whisper`. |
| Agents | `CLACK_CODEX` | `auto` | `off` leaves Codex out altogether. Otherwise it is listed, and shows as not available until `codex` is installed and signed in. See [Agents](agents.md). |
| Agents | `CLACK_CODEX_PATH` | `codex` on the `PATH` | A `codex` command that is not on the `PATH`. |
| Agents | `CLACK_ANTIGRAVITY` | `auto` | Discover `agy` when installed. Set `on` to show setup help even if missing or `off` to disable the provider. See [Antigravity](agents.md#google-antigravity). |
| Agents | `CLACK_ANTIGRAVITY_PATH` | `agy` on the `PATH` | Absolute path to the Antigravity CLI on the server. |
| Docker | `CLACK_AGY_BINARY` | — | Host path to a Linux `agy` executable for the [optional Compose overlay](docker.md#google-antigravity). |
| Agents | `CLACK_CLAUDE_PATH` | the one in the Agent SDK | A specific `claude` binary to use instead of the copy that comes with the Agent SDK. |
| Agents | `ANTHROPIC_API_KEY` | — | Use Claude with an API key (billed per token) instead of a Claude subscription. |
| Agents | `CLAUDE_CODE_OAUTH_TOKEN` | — | A long-lived Claude sign-in made with `claude setup-token` on any computer; useful in Docker. |
| Agents | `CODEX_API_KEY` | — | Use Codex with an OpenAI API key instead of a ChatGPT plan. |
| Only with Docker | `CLACK_DATA_PATH` | `./data` beside `docker-compose.yml` | Where the data directory is on the host. |
| Only with Docker | `CLACK_UID`, `CLACK_GID` | `1000` | The user the app runs as in the container. On a Linux host, set them to your own ids (`id -u`, `id -g`) so the files in the data directory belong to you. |
| Only with Docker | `COMPOSE_FILE` | `docker-compose.yml` | Set to `docker-compose.yml:docker-compose.ssh.yml` to let `git` and `ssh` in the container use your [SSH agent](docker.md#ssh-keys). |
| Only with Docker | `CLACK_SSH_AUTH_SOCK` | — | On Linux, where your SSH agent's socket is. Docker Desktop, OrbStack and colima started with `--ssh-agent` need nothing here. |
