// Wire protocol shared by the server and the web UI.
// Types only: nothing in this file may have a runtime footprint.

/** The agent a chat runs on: Claude Code (Anthropic), Codex (OpenAI) or Antigravity (Google). */
export type Provider = 'claude' | 'codex' | 'antigravity';
export type ModelAvatar = { name: string; portrait: number };
export type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'auto';
export type SessionState = 'idle' | 'running';
/**
 * How hard the model thinks. Claude uses low to max; Codex models add others
 * (minimal, ultra…). Which ones a model accepts is in its ModelOption.
 */
export type EffortLevel = string;

/** A model a signed-in account can use, with the effort levels it accepts. */
export type ModelOption = {
  provider: Provider;
  value: string;
  label: string;
  description: string;
  efforts: EffortLevel[];
  /** The effort the model uses when none is chosen, where the provider says. */
  defaultEffort?: EffortLevel;
  /** The provider's own default model. */
  isDefault?: boolean;
};

/** One provider's models, and whether it can be used at all on this server. */
export type ProviderModels = {
  provider: Provider;
  /** Installed and signed in. */
  available: boolean;
  /** Why it cannot be used, when it cannot. */
  reason?: string;
  /** The plan or kind of account it is signed in with ("max", "plus", "API key"). */
  plan?: string;
  models: ModelOption[];
};

/**
 * When an entry was written (milliseconds since epoch) and, for Claude's own
 * entries, the model that wrote it and the effort it ran at. All of it is
 * missing where the saved conversation does not say.
 */
export type Stamp = { ts?: number; model?: string; effort?: EffortLevel; persona?: ModelAvatar };

export type PlanStep = {
  label: string;
  status: 'pending' | 'in_progress' | 'completed';
  taskId?: string;
  /**
   * The last entry of the conversation before this step was started (or found
   * done): the work after it, until the next step starts, was for this step.
   * Missing until the step is under way.
   */
  since?: string;
};
export type PlanContent = { steps: PlanStep[]; markdown?: string };
export type PlanItem = Stamp & PlanContent & { kind: 'plan'; id: string };

/** A saved turn, small enough to browse without loading the plan bodies. */
export type PlanCard = {
  id: string;
  title: string;
  /** A library name chosen by a user, independent of the original plan text. */
  renamed?: boolean;
  excerpt: string;
  written: boolean;
  completed: number;
  total: number;
  updated: number;
  provider: Provider;
  model?: string;
  chatId?: string;
  chatTitle?: string;
  folder?: string;
};

/** One entry in a conversation transcript. */
export type Item = Stamp &
  (
    | PlanItem
    /**
     * A message to the agent: typed by the person, or for a child chat its
     * task from the chat that started it (`from`), or, in a parent, its
     * children's reports passed on to it (`reports`).
     */
    | { kind: 'user'; id: string; text: string; from?: ChatRef; reports?: ChildReport[] }
    | { kind: 'text'; id: string; text: string; parent?: string }
    | { kind: 'thinking'; id: string; text: string; parent?: string }
    | {
        kind: 'tool';
        id: string;
        name: string;
        input: unknown;
        /** This tool call is displayed through its plan entry. */
        planId?: string;
        /** Set when the call was made by a subagent: the id of the tool call that spawned it. */
        parent?: string;
        result?: { text: string; isError: boolean };
      }
    | { kind: 'notice'; id: string; level: 'info' | 'error'; text: string }
    /** The chat moved to the other agent here; it was handed the conversation so far. */
    | { kind: 'divider'; id: string; from: Provider; to: Provider; fromModel?: string; toModel?: string }
  );

/** Content that is still streaming in. For kind 'tool', `text` is the tool name. */
export type Draft = { id: string; kind: 'text' | 'thinking' | 'tool'; text: string };

/** Another chat, as a chat refers to it: the one that started it. */
export type ChatRef = { chatId: string; provider: Provider; model?: string; persona?: ModelAvatar };

/** How a child chat stands, for the chat that started it. */
export type ChildStatus = 'queued' | 'working' | 'waiting' | 'done' | 'blocked' | 'failed' | 'stopped';

/** What a child chat reported back (with report_to_parent), or its last reply when it did not. */
export type ChildReport = {
  chatId: string;
  status: 'done' | 'blocked' | 'failed' | 'stopped';
  summary: string;
  /** It ended without calling report_to_parent: this is its last reply. */
  unreported?: boolean;
  /** The name its avatar went by when it reported. */
  name?: string;
};

/** A chat another chat started, as its parent lists it. */
export type ChildChat = {
  chatId: string;
  title: string;
  folder: string;
  provider: Provider;
  model?: string;
  mode: PermissionMode;
  status: ChildStatus;
  startedAt: number;
  report?: ChildReport & { at: number };
  /** The avatar at work in it now: its name and portrait. */
  persona?: ModelAvatar;
};

/** One chat a parent means to start, as the approval card shows it. */
export type ChildPlan = {
  title: string;
  folder: string;
  provider: Provider;
  model?: string;
  effort?: EffortLevel;
  mode: PermissionMode;
  task: string;
};

export type PermissionRequest = {
  id: string;
  toolName: string;
  input: Record<string, unknown>;
  title?: string;
  description?: string;
  reason?: string;
  /** Whether "always allow" can be offered for this request. */
  planId?: string;
  canAlways: boolean;
  /** What the "always" button says; the providers mean different things by it. */
  alwaysLabel?: string;
  /** An MCP server asking for details: a small form instead of yes and no. */
  form?: { message: string; fields: FormField[]; url?: string };
  /**
   * The agent means to start child chats: the card lists them and offers
   * Start them, Hold off, or a note back to the agent (answers.note with deny).
   */
  spawn?: { chats: ChildPlan[]; reason?: string };
};

/** One field of a form an MCP server asks to be filled in. */
export type FormField = {
  name: string;
  label: string;
  description?: string;
  type: 'string' | 'number' | 'boolean' | 'choice';
  required: boolean;
  options?: string[];
};

export type PermissionDecision = 'allow' | 'always' | 'deny';

/** Tokens of a prompt, by what the cache did with them. */
export type CacheSplit = {
  /** Read from the cache: much cheaper than reading them anew. */
  read: number;
  /** Written to the cache, for the next request (Codex does not report these). */
  write: number;
  /** Neither: read anew. */
  uncached: number;
};

/**
 * What the prompt cache did for a chat's requests to the model, from the
 * figures the agent reports with each one. Nothing is asked to find out.
 */
export type CacheInfo = {
  provider: Provider;
  /** The model of the last request: each model has its own cache. */
  model?: string;
  /** When the last request was made (milliseconds since epoch). The cache is kept for `ttl` after it. */
  lastAt: number;
  /** How long the cache is kept after its last use, in milliseconds. */
  ttl: number;
  /** Claude says which lifetime it wrote with; for Codex this is OpenAI's usual figure, not a promise. */
  ttlKnown: boolean;
  last: CacheSplit;
  total: CacheSplit & { requests: number };
};

export type SessionMeta = {
  sessionId: string;
  /** The agent the chat runs on now. A chat that switched has run on the other one before. */
  provider: Provider;
  /** Absolute working directory on the server. */
  cwd: string;
  /** The same directory as shown to people: its name under data/sessions. */
  folder: string;
  state: SessionState;
  mode: PermissionMode;
  /** Chosen model and effort; null leaves the choice to the agent. */
  model: string | null;
  effort: EffortLevel | null;
  /**
   * Where the agent compacts the conversation on its own, chosen for this chat, in tokens (Claude Code's
   * auto-compact window, Codex's auto compact token limit); null leaves it to the agent.
   */
  compactLimit: number | null;
  /** The agent was started before that choice and is still busy: it takes effect once nothing is running. */
  compactPending?: boolean;
  /** The model the agent reports it is actually running, once it has started. */
  activeModel?: string;
  persona?: ModelAvatar;
  title?: string;
  /** How full the model's context window is, as of the last finished turn. Unknown until a turn has run. */
  context?: ContextUsage;
  /** The prompt cache, as of the last request to the model; unknown until there has been one. */
  cache?: CacheInfo;
  /** The chat's folder was deleted: it can be read, but not continued until the folder is back. */
  folderMissing: boolean;
  /** The git branch the folder is on, when it is in a git repository under data/sessions. */
  gitBranch?: string;
  /** Work Claude Code is doing in the background in this chat, then what finished there lately. */
  tasks: BackgroundTask[];
  /** Uncommitted changes in the folder's git repository, counted; missing when it is not in one. */
  gitChanges?: GitSummary;
  /** The chat that started this one, when another chat did, with the avatar at work in it now. */
  parent?: { chatId: string; title: string; persona?: ModelAvatar };
  /** The chat this one was forked from. */
  forkOf?: { chatId: string; title: string };
  /** The chats this one started, oldest first. */
  children?: ChildChat[];
  /** Child chats' reports not yet passed on to the agent: held because the plan's limit was reached, or for the person to send. */
  reportsWaiting?: number;
};

/** How much is changed and not committed in a chat's git repository. */
export type GitSummary = {
  /** Files with any change: staged, not staged, untracked or in conflict. */
  files: number;
  untracked: number;
  /** Lines added and removed over all of them (untracked files count as all added). */
  added: number;
  deleted: number;
  checkedAt: number;
};

/** One changed file. A file changed both in the index and after it shows up twice, once per area. */
export type GitChange = {
  /** From the repository's top folder, with forward slashes. */
  path: string;
  /** For a rename or copy: where it came from. */
  from?: string;
  area: 'staged' | 'unstaged' | 'untracked' | 'conflict';
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'type changed' | 'untracked' | 'conflict';
  added?: number;
  deleted?: number;
  binary?: boolean;
};

/** One changed file's changes, as a unified diff, for the diff view. */
export type GitDiff = {
  path: string;
  from?: string;
  area: GitChange['area'];
  /** The diff, starting at its first "@@" line. Empty for a binary file or one too big to show. */
  diff: string;
  binary: boolean;
  /** Too big to show; the numbers in the list still say how much changed. */
  tooLarge: boolean;
  /** Only the start is shown. */
  truncated: boolean;
  /** With the whole file around the changes, rather than a few lines. */
  whole: boolean;
};

/** Read-only reviews have no index or working-copy actions. */
export type RevisionFile = Omit<GitChange, 'area'> & { area: 'commit' | 'pull'; patch?: string };
export type RevisionDiff = Omit<GitDiff, 'area'>;
export type GitCommit = {
  sha: string; author: string; at: number; subject: string; path?: string;
  /** The commits it was made on: none for the first, two or more for a merge. */
  parents?: string[];
  /** Branches and tags pointing at it. `head` is the branch checked out (or HEAD itself, detached). */
  refs?: { kind: 'head' | 'branch' | 'remote' | 'tag'; name: string }[];
};
export type GitHistory = { commits: GitCommit[]; next?: number };

/** A branch, a remote's branch or a tag, to switch to. */
export type GitRef = {
  kind: 'branch' | 'remote' | 'tag';
  /** "main", "origin/main", "v1.2". */
  name: string;
  /** The commit it points at. */
  sha: string;
  /** When that commit (or the tag) was made, ms since 1970. */
  at: number;
  subject: string;
  /** For a branch: the remote branch it follows. */
  upstream?: string;
};

/** What a repository can switch to, and whether it can now. */
export type GitRefs = {
  repo: string;
  /** The branch checked out; missing when HEAD is on a commit of its own (a tag, say). */
  branch?: string;
  /** The commit checked out; empty before the first commit. */
  head: string;
  /** Files git tracks with uncommitted changes, staged or not. A switch waits until there are none. */
  changed: number;
  /** The chat whose agent is working in the repository: a switch would change the files under it. */
  busy?: string;
  refs: GitRef[];
  /** More refs than are listed. */
  truncated: boolean;
};
export type CommitDetail = { message: string; files: RevisionFile[]; parent?: string };
export type PullRequest = {
  number: number; title: string; author: string; draft: boolean; at: number;
  head: string; base: string; url: string;
};
export type PullPage = { remote: string; pulls: PullRequest[]; next?: number };
export type PullDetail = {
  body: string; changedFiles: number;
  checks?: { name: string; status: string }[];
};
export type PullFiles = { files: RevisionFile[]; next?: number };
/** A commit of a pull request, from GitHub: it may not be in this checkout. */
export type PullCommit = { sha: string; subject: string; message: string; author: string; at: number };
export type PullCommits = { commits: PullCommit[]; next?: number };
/** A git repository in Clack's folders, and the GitHub.com repository ("owner/name") its remotes point at. */
export type WorkspaceRepo = { path: string; github?: string };
/** Every repository found, in path order; `truncated` when there were too many folders to look through them all. */
export type WorkspaceRepos = { repos: WorkspaceRepo[]; truncated: boolean };

/** The full picture behind GitSummary, for the list under the chat's title. */
export type GitStatus = GitSummary & {
  /** The repository's top folder, from data/sessions. */
  root: string;
  /** HEAD object id, for invalidating comparisons even on the same branch. */
  head?: string;
  branch?: string;
  upstream?: string;
  ahead?: number;
  behind?: number;
  changes: GitChange[];
  /** More files changed than are listed. */
  truncated: boolean;
};

/** A shell command, agent or watcher Claude Code runs in the background of a chat. */
export type BackgroundTask = {
  id: string;
  kind: 'agent' | 'shell' | 'monitor' | 'workflow' | 'other';
  description: string;
  /** For an agent: which kind ("general-purpose", "Explore", a custom agent's name). */
  agentType?: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  /** When this server saw it start, and end; milliseconds since epoch. */
  startedAt: number;
  endedAt?: number;
  toolUses?: number;
  tokens?: number;
  /** The tool an agent used last, while it runs. */
  lastTool?: string;
  /** A line about where it stands, or how it ended. */
  summary?: string;
  error?: string;
};

/** Tokens in the conversation against the most the model can hold; `percent` is 0 to 100. */
export type ContextUsage = { tokens: number; max: number; percent: number };

/**
 * What fills a chat's context window, as Claude Code's /context counts it.
 * Paths are shortened: "./" for the chat's folder, "~/" for the home folder.
 */
export type ContextDetail = ContextUsage & {
  provider: Provider;
  model: string;
  measuredAt: number;
  /**
   * Where the agent compacts the conversation on its own, in tokens; missing when it does not, or (Codex,
   * left to its default) when it does not say.
   */
  autoCompactAt?: number;
  /**
   * The model's whole context window, where known. With an auto-compact window chosen, Claude Code counts
   * `max` against that window instead, so `max` is then the smaller of the two.
   */
  window?: number;
  /**
   * Rows with tokens in them. 'used' is in the window, 'free' is room left, 'buffer' is held back for
   * compacting, 'deferred' is tool definitions that are only loaded when needed (not counted).
   */
  categories: { id: string; name: string; tokens: number; kind: 'used' | 'free' | 'buffer' | 'deferred' }[];
  /** How the conversation itself splits up; rows with nothing in them are left out. */
  messages: { label: string; tokens: number }[];
  memoryFiles: { path: string; type: string; tokens: number }[];
  mcpServers: { name: string; tools: number; tokens: number }[];
  skills?: { included: number; total: number; tokens: number };
  agents: { name: string; tokens: number }[];
};

/** One of the plan's limits: how much of it is used (0 to 100) and when it starts over. */
export type UsageWindow = { id: string; label: string; used: number; resetsAt?: number };

/** How much of a provider's plan limits is used. `available` is false where plan limits do not apply, such as with an API key. */
export type PlanUsage = {
  provider: Provider;
  available: boolean;
  /** The kind of subscription: "pro", "max", "plus", "team" and so on. */
  plan?: string;
  windows: UsageWindow[];
  /** Pay-as-you-go usage beyond the plan, when it is switched on. */
  extra?: { used: number; limit: number | null; currency: string | null; percent: number | null };
  /** Prepaid credits that take over when the plan's limits run out (Codex). */
  credits?: { balance: string | null; unlimited: boolean };
  fetchedAt: number;
  /** Why there are no figures, when asking for them failed. */
  error?: string;
};

/** 'access' is sign-in activity: devices signing in and out, sign-in codes, refused attempts. */
export type LogKind = 'prompt' | 'response' | 'tool' | 'tool_result' | 'permission' | 'notice' | 'access';

/** One line of the activity log. */
export type LogEntry = {
  id: string;
  /** Milliseconds since epoch. */
  ts: number;
  /** The chat the entry belongs to. Both are empty for sign-in activity, which belongs to no chat. */
  sessionId: string;
  folder: string;
  kind: LogKind;
  text: string;
  provider?: Provider;
  /** For responses: the model that wrote it. */
  model?: string;
  error?: boolean;
  /** For sign-in activity: the device that did it, by name and id, when there is one. */
  device?: string;
  deviceId?: string;
  /** For sign-in activity: the network address the request came from. */
  ip?: string;
};

export type LogPage = {
  /** Directory on the server that holds the full log files. */
  dir: string;
  /** The newest entries that match, oldest first. */
  entries: LogEntry[];
  /** Where to carry on for older entries (pass it back as `before`); null when the log begins here. */
  before: string | null;
  /** The entries stop at the time asked for (`since`), and `before` is the first one older than that. */
  older: boolean;
};

export type SessionEvent =
  | { t: 'item'; item: Item; replaces?: string }
  | { t: 'draft'; draft: Draft }
  | { t: 'plan_delta'; id: string; text: string }
  | { t: 'draft_delta'; id: string; text: string }
  | { t: 'draft_end'; id: string }
  | { t: 'drafts_clear' }
  | { t: 'tool_result'; id: string; text: string; isError: boolean }
  | { t: 'permission'; request: PermissionRequest }
  | { t: 'permission_done'; id: string }
  | { t: 'meta'; meta: SessionMeta };

export type ServerMessage =
  | {
      t: 'snapshot';
      sessionId: string;
      meta: SessionMeta;
      items: Item[];
      drafts: Draft[];
      pending: PermissionRequest[];
    }
  | { t: 'event'; sessionId: string; event: SessionEvent }
  | { t: 'sessions_changed' }
  /** A chat's unsent message changed, in this browser tab (`client`) or another; null when it was sent or cleared. */
  | { t: 'message_draft'; sessionId: string; draft: MessageDraft | null; client: string }
  /** An artifact was made, changed or deleted. */
  | { t: 'artifacts_changed'; chatId: string; artifactId: string }
  | { t: 'plans_changed'; id: string }
  /** Notes were added, renamed, moved or deleted: the tree should be fetched again. */
  | { t: 'notes_changed'; collection?: NoteCollection }
  /** A note was saved (here or in another browser): one showing it may read it again. */
  | { t: 'note_saved'; collection?: NoteCollection; path: string; modified: number }
  /** A terminal was opened or went away: the list should be fetched again. */
  | { t: 'terminals_changed' }
  /** Fresh figures for the plan's limits. */
  | { t: 'usage'; usage: PlanUsage }
  | { t: 'log'; entry: LogEntry }
  /** A device was signed in, signed out or renamed: the list should be fetched again. */
  | { t: 'devices_changed' }
  /** Sent to the device that showed a sign-in code, once another device has used it. */
  | { t: 'paired'; name: string }
  | { t: 'error'; message: string; sessionId?: string };

export type ClientMessage =
  /** Starts receiving a chat's events. A page may have a few open at once (two side by side). */
  | { t: 'open'; sessionId: string }
  /** Stops receiving one chat's events, or every chat's when none is named. */
  | { t: 'close'; sessionId?: string }
  | { t: 'prompt'; sessionId: string; text: string }
  | { t: 'interrupt'; sessionId: string }
  /** The open chat is on screen: its finished reply has been seen. */
  | { t: 'seen'; sessionId: string }
  | {
      t: 'permission';
      sessionId: string;
      id: string;
      decision: PermissionDecision;
      /** Answers for AskUserQuestion, keyed by question text. */
      answers?: Record<string, string>;
    }
  | { t: 'mode'; sessionId: string; mode: PermissionMode }
  /** A model of the other provider switches the chat over to it, handing the conversation so far along. */
  | { t: 'config'; sessionId: string; provider: Provider; model: string | null; effort: EffortLevel | null }
  /** Start or stop receiving new log entries as they are written. */
  | { t: 'logs'; on: boolean };

export type SessionSummary = {
  /** Includes an Antigravity CLI conversation created outside Clack. */
  imported?: boolean;
  sessionId: string;
  /** The agent it runs on now. */
  provider: Provider;
  /** The model it last ran, where known. */
  model?: string;
  title: string;
  folder: string;
  gitBranch?: string;
  lastModified: number;
  running: boolean;
  /** Put away: kept, but out of the main list until it is taken back out or written in again. */
  archived: boolean;
  /** The folder it works in no longer exists. Shown with the archived chats until the folder is back. */
  missing: boolean;
  /**
   * What the chat's agent is up to, for the Active list: writing a reply,
   * waiting for an answer to a permission card or question, or done with a reply
   * nobody has opened yet. Absent when there is nothing to show.
   */
  activity?: 'working' | 'waiting' | 'done';
  /** When the reply was asked for (working, waiting) or finished (done). */
  activityAt?: number;
  /** The chat that started this one. */
  parent?: string;
  /** The avatar at work in it now, once it has one. */
  persona?: ModelAvatar;
  /** The chat this one was forked from. */
  forkOf?: string;
  /** Reports from its child chats waiting to be passed on to its agent. */
  reportsWaiting?: number;
};

/**
 * What Claude Code can use in a folder: MCP servers and their tools, skills,
 * agents, custom slash commands, and its built-in tools. `folder` is null for
 * the top of data/sessions, where only your own (user-wide) setup applies.
 */
export type Capabilities = {
  provider: Provider;
  folder: string | null;
  measuredAt: number;
  mcpServers: {
    name: string;
    status: 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled' | 'configured';
    /** Where it is set up: user, project, local, claudeai, plugin, managed… */
    scope?: string;
    version?: string;
    error?: string;
    tools: { name: string; description?: string; readOnly?: boolean; destructive?: boolean }[];
  }[];
  /**
   * Every skill Claude Code loads. `invocable` is false for one only Claude can use (it is not a slash
   * command); `description` is empty when Claude Code gives none (some built-in skills).
   */
  skills: { name: string; description: string; source: string; plugin?: string; invocable: boolean }[];
  agents: { name: string; description: string; model?: string }[];
  /** Slash commands that are not Claude Code's own and not skills. */
  commands: { name: string; description: string; argumentHint?: string }[];
  /**
   * Claude Code's built-in tools, as the most recent chat to start reported them (it only says so
   * when a conversation begins). Missing until a chat has started since this list was first kept.
   */
  tools?: { names: string[]; seenAt: number };
};

/** A folder under data/sessions; `name` is its path from there, with forward slashes ("work/client-a"). */
export type FolderInfo = {
  name: string;
  modified: number;
  /** The folder is the top of a git repository (it has a .git of its own). */
  repo?: boolean;
  /** For a repository: the branch it is on, or the start of the commit's hash when detached. */
  branch?: string;
};

/** A folder outside data/sessions that was added to clack: chats can work in it and below it, and it has its own tree. */
export type FolderRoot = {
  /** The real, absolute path. Folders and chats in it use absolute paths as their names. */
  path: string;
  /** The path for showing, with the home folder as ~ ("~/code/site"). */
  label: string;
  /** The folder is no longer there (deleted, renamed, or a disk that is not mounted). */
  missing: boolean;
};

/** One folder of the server computer, as the folder picker shows it: the folders inside it. */
export type BrowseListing = {
  path: string;
  label: string;
  /** The folder it is in; null at the top of the disk. */
  parent: string | null;
  home: string;
  entries: { name: string; repo: boolean }[];
  truncated: boolean;
  repo: boolean;
  branch?: string;
  /** Chats can already work here: it is an added folder or inside one. */
  added: boolean;
  /** Inside clack's own data directory, which cannot be added. */
  inData: boolean;
};

export type NoteCollection = 'notes' | 'prompts';

/** A note in the notes tree. `path` is its place from data/notes, without ".md" ("Project/Plan"). */
export type NoteNode = {
  path: string;
  title: string;
  /** When the note was last saved; milliseconds since epoch. */
  modified: number;
  children: NoteNode[];
};

/** A note's text, for the editor. */
export type NoteContent = { path: string; title: string; text: string; modified: number };

/** One file or folder under the data directory. */
export type FileEntry = { name: string; kind: 'dir' | 'file'; size: number; modified: number };

/** Paths here are relative to the data directory, with forward slashes; '' is the directory itself. */
export type FileListing = {
  path: string;
  entries: FileEntry[];
  /** True when the folder holds more than the server is willing to list. */
  truncated: boolean;
};

/** Every file in a chat's folder, for the Files view. */
export type ChatFileList = {
  /** From the chat's folder, with forward slashes, sorted. */
  files: string[];
  /** More files than the server lists. */
  truncated: boolean;
  /**
   * Set when the folder is in a git repository: the files git ignores are
   * left out, and this is where the folder is in the repository ('' at its
   * top), to match files with their changes, whose paths start at the top.
   */
  repoPrefix?: string;
  /**
   * Asked for with `?ignored=1`, in a git repository: the files git ignores
   * (not in dependency, build or cache folders), apart from the others.
   */
  ignored?: string[];
};

export type FilePreview = {
  path: string;
  size: number;
  modified: number;
  kind: 'text' | 'image' | 'binary';
  /** For text: the start of the file. */
  text?: string;
  /** True when the file is longer than `text`. */
  truncated?: boolean;
};

// ---- Edit mode: the files in Clack's folders --------------------------------
// Paths are absolute, in data/sessions or a folder added from this computer.

/** A folder the editor's tree starts from: data/sessions, or a folder added from this computer. */
export type WorkspaceRoot = {
  path: string;
  /** "data/sessions", or the added folder's path with the home folder as ~. */
  label: string;
  /** data/sessions itself, where chat folders are made. */
  sessions: boolean;
  missing: boolean;
};

export type WorkspaceEntry = {
  name: string;
  kind: 'dir' | 'file';
  size: number;
  modified: number;
  /** A symbolic link (to what `kind` says). */
  link?: boolean;
  /** git ignores it. */
  ignored?: boolean;
  /** A folder that is the top of a git repository. */
  repo?: boolean;
};

export type WorkspaceListing = {
  path: string;
  entries: WorkspaceEntry[];
  /** More entries than the server lists. */
  truncated: boolean;
  /** The top of the git repository the folder is in, if any. */
  repo?: string;
};

/** A file opened in the editor. */
export type WorkspaceFile = {
  path: string;
  size: number;
  modified: number;
  kind: 'text' | 'image' | 'binary';
  /** For text: the whole file, or its start when `truncated`. */
  text?: string;
  /** How the file ends its lines, kept when it is saved. */
  eol?: 'lf' | 'crlf';
  /** Why it can only be read: too large, not UTF-8, or not writable. */
  readOnly?: string;
  truncated?: boolean;
};

/** Lines matching a search, file by file. */
export type WorkspaceSearch = {
  results: { path: string; matches: { line: number; column: number; length: number; text: string }[] }[];
  /** It stopped before the end: too many matches, or it took too long. */
  truncated: boolean;
};

/** The uncommitted changes in one git repository, for colouring the tree. */
export type WorkspaceGit = {
  head?: string;
  truncated?: boolean;
  ahead?: number;
  behind?: number;
  repo: string;
  branch?: string;
  changes: GitChange[];
};

/**
 * A file attached to a chat. `path` is where it was saved, relative to the
 * chat's folder. Attached files travel to Claude as text at the end of the
 * prompt: a blank line, the line "Attached files:", then one "- path" line
 * per file. The UI recognises that ending and shows the files instead.
 */
export type Upload = { name: string; path: string; size: number };

/** What was typed in a chat's message box and not sent yet, with its attachments. `at`: when it was saved. */
export type MessageDraft = { editorFile?: string; text: string; attached: Upload[]; pastes?: PasteRange[]; at: number };

/** A folded clipboard insertion in the full draft text, in UTF-16 offsets. */
export type PasteRange = { from: number; to: number };

/** A shell running on the server. `cwd` is where it was started, relative to the data directory. */
export type TerminalInfo = { id: string; title: string; cwd: string; created: number };

// What travels over a terminal's own WebSocket (/ws/term/<id>).
export type TerminalClientMessage = { t: 'in'; data: string } | { t: 'resize'; cols: number; rows: number };
export type TerminalServerMessage = { t: 'out'; data: string } | { t: 'exit'; code: number };

/**
 * Everything but `authed` is sent only once signed in: the name the person's
 * own messages are signed with, where the data directory is on the server,
 * and whether the server offers terminals.
 */
export type Me = {
  authed: boolean;
  name?: string;
  dataDir?: string;
  terminal?: boolean;
  outsideFolders?: boolean;
  home?: string;
  /** When the person's own picture was saved; absent when they have none. */
  avatar?: number;
  /** Voice input is turned on (CLACK_VOICE_INPUT); whether it can be used now is in VoiceStatus. */
  voice?: boolean;
};

// ---- Voice input -----------------------------------------------------------------

/** A whisper.cpp model Clack can download and transcribe with. */
export type VoiceModel = {
  id: string;
  label: string;
  /** What it is good for, in a few words. */
  note: string;
  /** Roughly how big the download is, in bytes. */
  size: number;
  /** Only English: the language setting does not apply. */
  english: boolean;
  installed: boolean;
  /** Bytes downloaded so far, while a download runs. */
  downloading?: number;
};

/** Whether voice input can be used, and if not, what is missing. */
export type VoiceStatus = {
  /** CLACK_VOICE_INPUT is on. */
  enabled: boolean;
  /** Turned on, whisper.cpp found and a model chosen: speaking works. */
  available: boolean;
  /** Why it cannot be used yet, in a sentence. */
  reason?: string;
  /** The whisper.cpp command, where it was found. */
  command?: string;
  /** How to install whisper.cpp on this server's system. */
  install: string;
  models: VoiceModel[];
  /** The model in use: an id from `models`, or 'custom' when CLACK_WHISPER_MODEL names a file. */
  model?: string;
  /** The model file CLACK_WHISPER_MODEL names, when it does. */
  customModel?: string;
  /** The language spoken, as a code ('en', 'is'), or 'auto' to let whisper tell. */
  language: string;
  /** A download that failed, said once. */
  downloadError?: string;
};

// ---- Devices -------------------------------------------------------------------

/** How a device signed in: with the access token, with a code from another device, or before devices were tracked. */
export type DeviceVia = 'token' | 'pair' | 'legacy';

/** A browser that is signed in. Times are milliseconds since epoch. */
export type DeviceInfo = {
  id: string;
  name: string;
  created: number;
  lastSeen: number;
  via: DeviceVia;
  /** The device asking. */
  current: boolean;
};

/**
 * A one-time sign-in code, and the addresses the server thinks other devices
 * can reach it at, best first. The QR code holds `<address>/#pair=<code>`.
 */
export type Pairing = { code: string; expiresAt: number; urls: string[] };

// ---- Stats ---------------------------------------------------------------------

export type StatsRange = '7' | '30' | '90' | 'all';
export type StatsScope = 'all' | 'clack';

/** Tokens, split the way the agents report them. Input excludes what came from the cache. */
export type TokenSplit = { input: number; output: number; cacheRead: number; cacheWrite: number; reasoning: number };

export type StatsTotals = {
  /** Agent conversations with any activity (a chat that switched agent counts once per agent). */
  sessions: number;
  /** Turns asked for: messages sent to an agent. */
  prompts: number;
  /** All tokens, cache included. */
  tokens: number;
  /** Time the agents spent working (API and tools). */
  agentMs: number;
  toolCalls: number;
  /** At API prices, as Claude Code reports it. Codex reports no cost. */
  costUsd: number;
  /** Lines the agent added and removed, as Claude Code counts them. */
  linesAdded: number;
  linesRemoved: number;
  activeDays: number;
};

export type StatsReport = {
  generatedAt: number;
  range: { from: number; to: number; days: number };
  sources: Record<Provider, { found: boolean; files: number; since?: number }>;
  totals: StatsTotals;
  /** The same figures for the period just before, to compare with. Null for "all". */
  previous: StatsTotals | null;
  tokens: TokenSplit;
  streak: { current: number; longest: number };
  /** One per day in the range, in the browser's time zone. */
  days: { day: string; prompts: number; tokens: number; claude: number; codex: number; antigravity: number; costUsd: number; agentMs: number }[];
  /** The last 53 weeks, for the calendar, whatever the range. */
  calendar: { day: string; prompts: number; tokens: number }[];
  /** Messages by weekday (0 is Monday) and hour. */
  weekHours: number[][];
  models: { model: string; provider: Provider; tokens: number; replies: number; costUsd: number }[];
  projects: { cwd: string; label: string; clack: boolean; sessions: number; prompts: number; tokens: number; agentMs: number; costUsd: number; lastActive: number }[];
  tools: { name: string; provider: Provider; calls: number }[];
  /** Answers to permission cards in Clack's chats. */
  permissions: { allowed: number; always: number; declined: number };
  topSessions: {
    id: string;
    provider: Provider;
    /** The Clack chat it belongs to, when it is one. */
    chatId?: string;
    title?: string;
    cwd: string;
    label: string;
    tokens: number;
    prompts: number;
    agentMs: number;
    costUsd: number;
    lastActive: number;
  }[];
  /** Clack's own record of each reply in its chats: how long it took and how it ended. */
  turns: { count: number; stopped: number; failed: number; averageMs: number; since?: number };
};

// ---- Artifacts -----------------------------------------------------------------

/** What an artifact is, which decides how it is shown. `file` is any file an agent made, saved as it is. */
export type ArtifactType = 'html' | 'svg' | 'markdown' | 'mermaid' | 'code' | 'file';

export type ArtifactVersion = {
  n: number;
  at: number;
  size: number;
  /** What changed, in the agent's words. */
  note?: string;
};

/** An artifact an agent made in a chat, kept in data/artifacts/<chat>/<id>/ with every version. */
export type Artifact = {
  id: string;
  chatId: string;
  title: string;
  type: ArtifactType;
  /** For code: the language, for colouring. */
  language?: string;
  /** The file extension its versions are saved with, without the dot. */
  ext: string;
  mime: string;
  created: number;
  updated: number;
  versions: ArtifactVersion[];
  /** The chat's title, kept when the chat was deleted and its artifacts were not. */
  chatTitle?: string;
  /** Whether the chat it came from still exists (in lists). */
  chatExists?: boolean;
};
