# Chats and folders

[← README](../README.md) · [All docs](../README.md#documentation)

Where chats work, how to organise them, tabs and two chats side by side, the model and effort, the Steps and Raw views,
attachments, speaking a message instead of typing it, what a chat shows while the agent
works (its context, background work, plans and changes), and reading the files in a
chat's folder.

## Where chats work

On first start the server creates a `data` directory next to the code. It is not checked in.

```
data/
  sessions/
    new-chat-session/     one folder per project, used as the agent's working directory
    work/
      client-a/           folders can be nested; a chat can work in any of them
  logs/
    clack-2026-11-14.jsonl  the activity log, one file per day
  antigravity/            CLI conversation metadata and per-turn usage measured in Clack
  preferences.json        the model and effort chosen for each chat
  roots.json              the folders outside data/sessions that were added
  chats.json              chats that ran on Codex or Antigravity or switched agent: which conversations each is made of;
                          and new chats whose first message is not sent yet: where they work
  avatar.webp             your picture, if you uploaded one (or avatar.png / avatar.jpg)
  drafts.json             what was typed in each chat's message box and not sent yet
  unread.json             chats with a finished reply nobody has opened yet
  diagrams/
    <chat id>/            a copy of every diagram drawn in the chat's replies (see Diagrams)
  artifacts/
    <chat id>/<artifact>/  what an agent made in a chat, every version (see Artifacts)
  theme/
    saved-<id>.json       a saved theme: its colours, fonts, size and background picture
    images/               the background pictures uploaded on the Theme page
  stats/
    index.json            figures read from the agents' transcripts, for Stats (numbers only)
    turns.jsonl           how long each reply in Clack's chats took, and how it ended
  whisper/                speech models for voice input, if any were downloaded
  prompts/                  reusable Markdown prompts, organised like notes
  notes/
    Project ideas.md      a note
    Project ideas/        the notes inside it
      Clack notes.md
```

The **New chat** page asks where the chat should work, with three choices:

- **New folder** (the default): pick where it goes (the top level, or inside one of your
  folders) and type a name. A preview shows the folder tree with the new folder marked
  **New**, and the button says **Create folder and start chat**. A new folder's name is reduced to
  lowercase letters, digits and dashes; a name with slashes, such as `work/client-a`,
  makes nested folders (up to eight deep). Leaving the name empty makes one up, such as
  `chat-20261117-203112`. If the folder is already there, the preview says so and the
  chat joins it.
- **Existing folder:** the same fuzzy search as **Change folder**, over every folder
  under `data/sessions`. With nothing typed it lists your top-level folders and the
  folders that have chats, with how many chats each has. Pick one to start. Folders you
  made yourself keep their names as they are (`MyRepo`, `my_project`, `site.com`).
- **On this computer:** any folder outside `data/sessions`, such as a project you already
  have. Walk the folders from your home folder (click a folder to go in, the arrow to go up,
  the house for home), click a part of the path above the list, or type or paste a path
  (`~/code/site`) and press Enter. Folders that are git repositories have a branch icon.
  To create a directory here, choose **New folder**, enter its name, and choose **Create**.
  Clack opens the new folder in the picker. Spaces and capitalization are preserved.
  The folder you are in is the one picked: **Add folder and start chat** adds it and starts
  a chat there, and **Add to sidebar** only adds it. The picker remembers where you were.
  The **Add a folder from this computer** link under the chats tree opens it too.

An added folder gets its own tree in the sidebar, below `data/sessions`, and chats can work
in it and in any folder inside it. Claude is kept inside the chat's folder the same way as
under `data/sessions`. A folder inside one already added just uses that one; a folder that
holds folders added earlier takes their place. Picking a symlink adds the folder it points
to. Clack's own data directory cannot be added, and when an added folder holds it (Clack's
own code, say) it is left out of that folder's tree.

Claude Code lists sessions by the folder they ran in, so chats you had in an added folder
from the `claude` command line show up in its tree too, and can be carried on in Clack.

There is no way to start or resume a chat anywhere else from the UI, and Claude Code
sessions from other folders on the computer are not listed. With `CLACK_OUTSIDE_FOLDERS=off`
in `.env`, folders cannot be added (or browsed) at all, and chats stay in `data/sessions`.

In Docker the picker shows the container's folders, not the host's. To work on a project
on the host, mount it into the container in `docker-compose.yml` (under `volumes`) and add
it from there.

See [Security](security.md) for what this limit does and does not guarantee.

## The Active list

Above **Chats**, the **Active** list shows every chat whose agent is busy or has
something for you, so you can set several going and see at a glance which ones are
done:

- **Working** (a spinning ring): the agent is writing a reply.
- **Needs you** (an amber mark): it is waiting for you to answer a permission card or a
  question. These come first.
- **Done** (a green tick, and the title in bold): the reply is finished, or stopped or
  failed, and you have not opened the chat since.

Click a chat to open it. A finished reply counts as read once its chat is open and on
screen, and the chat then leaves the list; a chat you are watching when it finishes
leaves it straight away. The heading counts what is there, and says how many need you
and how many are done even when the list is folded shut (click the heading to fold
it; the browser remembers). While you filter the sidebar, **Active** shows only matching chats.
While nothing is going on the list stays where it is, greyed out, and says so.

The same signs show in the tree: the dot before a chat pulses green while it works and
amber while it waits for you, and is filled green with the title in bold while a reply
is unread. Which replies are unread is kept on the server (`data/unread.json`), so
opening a chat on your phone clears it on the laptop too, and a restart keeps the list.

## Tabs and two chats side by side

Keep the chats you are working in open as **tabs**, and show two of them side by side
while the others wait in the background.

- **Opening tabs.** ⌘-click (Ctrl-click) a chat in the sidebar or the Active list, or click
  it with the middle button, to open it in a tab in the background; **Open in new tab** in
  a chat's **⋯** menu opens it in a tab and shows it. **+** at the end of the
  tabs opens the quick switcher to pick one, and **⌘Enter** (Ctrl+Enter) in the quick
  switcher (⌘K) opens the chat it is on in a new tab. A chat already open in a tab is
  never opened twice: asking for it shows its tab.
- **Kept tabs and the preview tab.** A tab you open on purpose (⌘-click, a middle click,
  ⌥-click, **Open in new tab**) is kept until you close it. A normal click on a chat
  that is not a tab shows it in the **preview tab**, whose title is in italics, next to
  the tab you are in, never in its place. The next chat you click takes the preview tab's
  place, so looking through the sidebar does not pile up tabs. Sending a message in the
  preview tab, double-clicking it, or ⌘-clicking its chat keeps it.
- **Two side by side.** ⌥-click (Alt-click) a chat to show it on the right, beside the one
  you are in. The split button in a chat's header does the same from a picker, and
  **⌥Enter** (Alt+Enter) in the quick switcher too. From the picker you can also start a
  new chat there: **New chat beside…** shows the folder chooser on the right.
- **The chat in use.** With two shown, the one you last clicked or typed in has a thin line
  along its top. A normal click on a chat in the sidebar, or a link to a chat (a sub
  session's card, **Parent chat**), shows it there, and ⌘F, voice input and the other
  shortcuts act in it.
- **The tab strip** shows once there are two tabs. Each tab has the chat's portrait and
  title, and the same signs as the Active list: a pulse while the agent works, **!** when it
  needs you, a dot when there is a reply to read. The chats on screen are highlighted,
  and while two are shown each is marked with the side it is on. Click a tab to show it in
  the chat in use, ⌥-click it to show it on the right, double-click the preview tab to keep
  it, and close a tab with its **×** or a middle click. **⌃W** (Alt+W on Windows and Linux) closes the tab in use; ⌘W (Ctrl+W)
  stays the browser's, for closing Clack's own browser tab. From the keyboard, Tab
  reaches the strip, ← and → move along it, Enter shows a tab, ⌥Enter shows it on the
  right, and Delete closes it.
- **Closing a chat.** **×** in a chat's header, next to the split button, closes it (so does
  **⌃W**, Alt+W on Windows and Linux). The next tab takes its place; with no other tab, the
  chat window stays empty until you pick a chat in the sidebar or the quick switcher.
  Closing only puts a chat away: it stays in the sidebar, and an agent at work keeps going.
- **Back to one chat.** **×** in the right chat's header closes the split; that chat stays
  a tab. **⇄** swaps the two sides. Drag the line between them to make one wider (the
  browser remembers); a double-click makes them even again.
- **The address** says what is on screen (`#/s/<chat>`, `#/s/<left>?beside=<right>`, or
  `#/chats` with no chat open), so Back and Forward step through the layouts and a reload
  keeps them. Back and Forward step through the preview tab as through a browser tab.
  The tabs themselves are kept in this browser, the preview tab too, and none closes on
  its own. A deleted chat's tab closes; going to another page (Notes, Edit mode) and back
  brings the tabs and the split back.
- **Narrow windows.** Where two chats do not fit side by side (half a laptop screen, a
  phone), one is shown and the tabs switch between them; the two come back side by side
  when the window is wide enough. In a narrow half, the header's chips show without their
  words, to leave the title room.

## Managing chats

A chat opens at its newest message, ready for the next one, and keeps new output in sight
while you are at the end. Scroll up and it stays where you are, even while a reply is
written; scroll back to the end and it follows again. Jumping to a match (⌘F) or a diagram
counts as scrolling up. In a long chat, Clack shows the newest messages first and
fills in older ones in the background. Find in chat can reach the full history immediately.

The sidebar shows every folder under `data/sessions` as a tree, at any depth. The tree
starts at `data/sessions` itself, with thin lines showing what is inside what, since
every chat works in a folder in there. Hidden folders (such as `.git`) and
`node_modules` are left out, and so are files: those are on the
[data page](interface.md#data-page).

- A folder that chats work in has a filled green icon and the number of its chats. A
  folder with no chats anywhere inside it is dimmed. A folded folder with chats further
  down shows how many.
- A folder that is the top of a git repository (it has a `.git` of its own) has a small
  branch badge, between the folder icon and the name, with the branch it is on, or the
  start of the commit's hash when it is detached. While the row's buttons are showing only
  the icon stays, so the name has room.
- **Added folders** (from **On this computer**) each have a tree below `data/sessions`,
  shown by their name with the path after it, dimmed. Hover the row for a new chat in the
  folder itself, a new folder inside it, [focus](#focus-on-one-folder) on it, and **×** to
  remove it from Clack, after asking.
  Removing only takes it off the list: nothing in it is deleted, and its chats leave the
  sidebar until it is added again. The folders inside it can be deleted like any other.
  A folder that is no longer there is struck through.
- Folders with chats come first, the most recently used at the top; the rest follow by
  name. Folders with chats start unfolded, the rest folded. Click a folder's name to fold
  or unfold it; the browser remembers it.
- Use the **Top folders only** icon immediately left of **Chat mode** to list every chat in a tree directly
  under its root, most recently updated first. A chat from a subfolder shows its relative
  path beside the title. For example, focusing `work` groups chats from `work/api` and
  `work/web` under **work**. The browser remembers the layout. Turning the switch off
  restores your folder tree and its folds.
- **New chat in a folder:** hover the folder (on a touch screen the buttons are always
  there) and click the speech-bubble button. The chat starts there straight away.
- **New folder:** the folder button on the `data/sessions` row makes one at the top
  level, and the same button on a folder's row makes one inside it. Type the name and press Enter, or
  Escape to cancel.
- **Delete a folder:** the bin button on a folder's row deletes it, with every file and
  folder inside it, after asking. This cannot be undone. Not while a chat working in it is
  busy. Chats that worked there are kept and move to **Archived**, marked **deleted**
  (see below).

### Focus on one folder

When you work on one project at a time, the target button on a folder's row (also on
`data/sessions` and on added folders) focuses the sidebar on it: the tree shows only that
folder, at the top, with its chats and the folders inside it. Nothing above it or in the
other trees is shown, and **Archived** keeps only its chats. The focused folder's row is
highlighted, and its target button stays there, pressed: click it to leave focus and see
every folder again. Nothing else is added to the sidebar.

- **New chat** below the tree starts a chat in the focused folder (the new-chat page opens
  with it filled in), and searching the sidebar looks only inside it.
- The **Active** list still shows every chat that is working, needs you or is done, so an
  agent in another project is not missed. The quick switcher (⌘K) still reaches everything.
- [Edit mode](editor.md) is focused on the same folder: its tree, the file finder and
  search in files stay inside it. **Focus on this folder** in a folder's **⋯** menu there
  focuses too.
- The focus is remembered in this browser, so a phone and a laptop can each have their own.

- **Rename:** click the title at the top of a chat, or use **Rename…** in a chat's
  **⋯** menu (in the sidebar row, or at the top right of the chat).
- **Change folder:** click the folder in the message box, or **Change folder…** in the
  menu. A search box finds any folder under `data/sessions`, or in the folders you added
  from this computer, fuzzy like fzf: the letters you type must appear in order, gaps
  allowed, so `wca` finds `work/client-a`; spaces separate words that must all match. Each
  folder is listed by its own name, with where it is after it in gray (your home folder
  is `~`, so `~/code` finds the folders in it). Pick with the arrow keys and Enter, or click. A
  name that is not a folder yet is offered as **Create**. The agent works there from the
  next message and keeps the conversation so far. No files are moved: what the chat made or was given earlier stays in the old
  folder, and pictures attached before the move are shown by name only.
- **Archive:** puts a chat in the **Archived** section, folded shut at the bottom of the
  sidebar. Take it out again from its menu; sending a message in it does the same.
- **Deleted folders:** a chat whose folder no longer exists counts as archived. It is
  listed in **Archived**, marked **deleted**, and can still be read. To carry on with it,
  use **Recreate folder** (an empty folder with the old name) or **Change folder…**,
  from its menu or from the bar above the message box. Either one puts it back in the
  tree.
- **Delete:** removes the conversation for good, after asking. The files in its folder
  stay. Chats containing an imported Antigravity conversation offer **Remove from Clack**
  instead. Restore them from **Archived**.

**Filter chats and folders** looks for the exact text you type anywhere in a chat
title or folder name, ignoring case. For example, `notes` finds **Release notes**.
Turn on **fzf** inside the field to match abbreviations such as `rlnt`. In fuzzy mode,
`client-a rlnt` narrows the matches to that project. Branches open to show matching rows, and matching archived
chats appear under **Archived**. You can open a chat or use its row menu while
the filter is active. Clear the field or press Escape in it to restore your folds.

**Quick switcher:** Cmd+K (Ctrl+K on Windows and Linux), or the **⌘K** button in the
sidebar's search field, opens a box for jumping around. Type part of a chat's name or folder and press
Enter to open it. Typing a folder name also offers to start a new chat there, creating
the folder if it is new. The pages (Usage, Activity, Data, Theme) are listed too.

Changing a chat's folder moves the conversation's file inside Claude Code's own storage
(`~/.claude/projects`), which is not a public interface of Claude Code, so a future
version of Claude Code could break it.

## Sub sessions and forks

Each sub session gets a [sidekick avatar](#avatars) from its own model family.
Its name appears on sub session cards, in reports and in sidebar tooltips. Agents can
address a sub session by that name or by its ID. Clack gives siblings different
sidekicks while their family has room.

### Forking a chat

**Fork** (the forked-branch button left of **⋯** on a chat's row, or in the chat's **⋯**
menu) makes a copy of the chat with its whole conversation, to take another way, and opens
it. The copy works in the same folder on the same model; the original is left as it is.
Each agent copies its own part of the conversation (Claude Code with `forkSession`, Codex
with its thread fork, Antigravity with `session/fork`), so the fork remembers everything the original did, and a chat that
switched agents forks every part. A fork says **Fork** in its header, which leads back to
the original. Wait for the agent to finish before forking.

### Sub sessions

An agent can start **sub sessions**: chats of their own, each with a task in another folder
Clack manages (another repository, say), on a model the agent picks. It is made for spread
out work, such as the same change in five repositories: the agent starts one chat per
repository, each works on its own and reports back, and the agent brings the reports
together for you. Clack gives both agents the tools for it, and a skill (`clack:delegate`)
on when to use sub sessions instead of their own subagents, and how to write a task a chat
can do with nothing else to go on.

- **You are asked first.** A card lists each chat: its title, folder, model and mode, and
  its task. **Start all** starts them; **Hold off** starts none (the agent carries on
  without them); **Tell it more…** sends the agent a note ("Use Haiku for the docs
  repositories"), and it comes back with a new plan for you to approve. In **Auto** mode, a
  few (3 or fewer) start without asking; more always ask.
- **Sub sessions are chats like any other.** They are in the sidebar in their folders,
  marked **↳**, with "Started by …" in their tooltip; open one to read along, answer a
  permission card, or step in. Each opens with its task, signed by the chat that sent it
  (its model and avatar when available). Click **Parent chat** above it or in the header
  to go to that chat. The **↳** switch beside **Chat mode** hides sub sessions from the tree.
- **The parent's header** has a **Sub sessions** chip with how many there are (a pulse
  while one works, a count with **!** when one needs you). It opens a dropdown that
  scrolls, with a card for each sub session: its avatar and title, how it stands (waiting
  to start, working, needs you, done, blocked, failed, stopped), its folder, model and
  mode, what it is doing or what it reported, and when it started, with **Stop** and
  **Delete** (which asks first, as anywhere else). **All**, **Working**, **Needs you** and
  **Finished** show some of them; **Stop all** stops every one still at work. Click a card
  to open that sub session; **Parent chat** in its header leads back. Click outside the
  dropdown or press Esc to close it. Where the agent started them, the conversation shows
  a card with the same list, kept up to date.
- **In the Active list** sub sessions are grouped under the chat that started them:
  "Release prep · 5 sub sessions, 3 working, 1 needs you". Unfold the group to see each one.
- **Reporting back.** A child ends by reporting what it did, what it found and what is
  left (with `report_to_parent`); one that does not is taken to have reported its last
  reply. When none of a parent's children is still at work, Clack passes their reports on
  to the parent's agent as a message, shown as a card of reports, and the agent sums them
  up for you. When the plan is close to its limit (or after ten such turns in a day), Clack
  does not start that turn: the reports wait in the chat, which shows in Active as needing
  you, with **Send reports** to pass them on when you are ready.

**What keeps it in bounds:**

- Sub sessions only start in folders Clack manages, never in the parent's own folder, and
  never in a mode looser than the parent's: a parent in **Ask before changes** cannot start
  children in **Auto**. A parent in **Plan only** cannot start any.
- **One chat works in a folder at a time.** A child whose folder is busy waits its turn.
- **Limits** (all can be changed, see [Configuration](configuration.md)): a chat's children
  work 4 at a time (the rest wait), a chat may start 25 in all, at most 8 chats work at
  once in all of Clack, and none are started once the plan has used 85% of its current
  window.
- Sub sessions cannot start chats of their own.
- A child uses your plan like any chat: five children use about five times as much. A
  cheaper model suits routine tasks, and the skill tells agents so.

**Archiving or deleting** a chat that started sub sessions asks whether to do the same to
them. Kept, they stay as chats of their own.

## Model and effort

The message box has a model menu and an effort menu, next to the one for the permission
mode. Each opens as a list of every choice, with a line saying what it is for. The model menu groups available models by agent. A choice applies from the
next message, is remembered for that chat, and becomes the starting point for new chats.
"Default" leaves the choice to the selected agent.

### Avatars

You can tell the model family from the portrait in a chat tab or beside a reply.
Hover over it to see the avatar's name and family.

- **Claude** wears copper and orange with a sunburst.
- **ChatGPT** models in Codex wear white and emerald with a woven knot.
- **Gemini** models in Antigravity wear blue and violet with a four-point star.

Each family has 16 main avatars in the top row and 16 animal sidekicks for sub sessions
in the row below.

![Claude, ChatGPT and Gemini avatars with their matching sidekicks](images/avatars.png)

Clack picks an avatar when you start a chat and tries to avoid repeats across chats.
Switching models picks a new avatar, even if you return to an earlier model. Changing
effort keeps the same one. Previous replies keep their avatars across devices.

## Steps and Raw

The **⋮** right of the effort menu sets how the agent's replies are shown, in every chat
(under **Replies**). It is kept in the browser, and new browsers start in **Steps**.

- **Steps** shows each reply as a short checklist of the work, then the answer in full.
  Each step folds away what was done for it (the tool calls, the thinking, the text the
  agent wrote along the way). Click a step to open it, or the **Steps** line above them to
  fold the whole list. While the agent works, the step under way has a spinner, and a
  step where a call failed says so.
- **Raw** shows everything as it happened, one entry after another, as Clack always has.
- **Pure raw** shows the same, as plain text in the code font: each reply's Markdown as it
  was written (not formatted), the thinking in full, and each tool call with its whole input
  (as JSON) and its whole output, open rather than folded into a card. A very long output
  shows its first 400 lines, with **Show all** for the rest. Your own messages stay formatted.

![A reply in the Steps view: four steps ticked off, the first opened to show its search and two file reads, then the answer](images/screenshot-steps.png)

**Where the steps come from.** When the agent writes a plan for the turn, those are the
steps, in its own words ("Find where the token is checked"). That plan can be Claude
Code's to-do list, Codex's plan, or Clack's own `update_steps` tool, which all agents
get with Clack's other tools. Each call is filed under the step that was under way when
it was made. When the agent wrote no plan, Clack makes the steps itself from the calls
in a row: "Read index.ts and auth.ts", "Edited index.ts", "Ran npm test". Housekeeping
(loading a skill or more tools) goes with the step it leads up to. A reply with no calls
at all is shown as it is.

Agents only keep a to-do list for bigger tasks, and only when they decide to. So the
description of `update_steps`, which the agent reads with its tools on every turn, asks
it to post its steps for any request that takes more than two or three actions, and to
tick them off as it goes. Skills and the agent's instructions are not changed. The
extra calls cost a few tokens per turn and are never shown as calls (in Raw either),
only as the checklist. Codex runs the tool without asking, since it changes nothing.

## Finding text in a chat

**⌘F** (**Ctrl+F** on Windows and Linux), or **Find in chat** in the chat's **⋯** menu,
opens a find bar over the top right of the conversation. Text you picked in the chat
first is filled in. Type, and every match is tinted, the current one in full, with
**3 of 17** beside the field. Small marks along the scrollbar show where the rest are.

- **Enter**, **↓** or **⌘G** goes to the next match; **Shift+Enter**, **↑** or **⌘⇧G**
  to the one before. Both wrap around, and the arrows in the bar do the same.
- **Aa** matches capitals exactly. Spaces in what you type match any run of spaces or
  line breaks.
- The list button lists every match by message (who wrote it, and when), with the words
  around it. Click one to go there.
- What is folded away in tool calls and thinking is left out at first, since a long tool
  result can hold hundreds of matches. A number on the wrench button (and a link at the
  top of the list) says how many more there are there. Press it to take them in. Going
  to one opens the step or the tool call it is in. Clack searches folded results directly
  in the transcript and displays the output only when the card opens.
- Text in [diagrams](diagrams.md) is found too, marked **Diagram** in the list. Names,
  times and buttons are not.
- **Esc** closes the bar and leaves the current match selected. The bar remembers what
  you looked for last, and keeps up with replies arriving while it is open.

## Copying code

Every code block in a reply has a copy button in its top right corner. It shows when the
pointer is over the block; on a phone, tap the block to show it, then tap the button. A
tick says it was copied. The code is copied as plain text, without the colours. The same
button is on code blocks in [notes](notes.md) and in markdown [artifacts](artifacts.md).
Diagrams have their own buttons instead (see [Diagrams](diagrams.md)).

## Context, background work, plans and changes

**Context** beside the title at the top of a chat shows how full that chat's context
window is. Clicking it opens what Claude Code's `/context` shows: the percentage and
token count, where automatic compacting starts, and what takes up the room (the
conversation, the system prompt, tools, CLAUDE.md files, skills, MCP servers, agents),
as a bar and as a list with the figures. Tool definitions that are only loaded when
needed are mentioned but not counted. Each opening measures again; the round arrow does
too. If the chat has no Claude Code process at that moment, one is started to count,
which takes a few seconds, and it stops again after the usual idle time.

**Auto-compact** in the same card sets where the agent compacts this chat's conversation
on its own: Claude Code's *auto-compact window*, or Codex's *auto compact token limit*.
**Auto** leaves it to the agent; the sizes offered are the ones smaller than the model's
window, and **Other…** takes any size from 100k, typed as `350k`, `350000` or `1.5M`.
The choice is for that chat only. It is kept with the chat, including in a fork, and is
never written to `~/.claude/settings.json` or `~/.codex/config.toml`. Claude Code compacts a little
before the size chosen (about 33k before it) and counts the chat's percentage against it,
so the card then says how big the model's own window is too; it recommends Auto, as a
larger window makes every message cost more. The agents read the size only when they
start, so Clack starts the chat's agent again with it, which takes a moment. If the agent
is busy, the card says the size takes effect from the next message, after any background
work is done.

**Background** beside it lists what Claude left running in that chat while it carries
on: shell commands started in the background and agents it handed work to, as in Claude
Code's own background tasks. While something runs, the chip shows how many, with a
pulsing dot. Each entry says what it is, how long it has been going, how many tools an
agent has used and which one last, and has a **Stop** button. Finished ones stay
listed below, with whether they were done, failed or stopped, and how long they took.
A chat with background work still going is not shut down when it sits idle, since that
would end the work. When a background agent is done, the chat says so in a short note,
and Claude usually replies to what it found.

For example, ask *“Add a confirmation when my settings are saved. Test what happens
if saving fails.”* When an agent reports a plan, its steps appear in the conversation and update
as the agent works (in the [Steps view](#steps-and-raw), with each step's work folded under it).
In **Plan only** mode, the proposed plan appears as Markdown. Click **Latest** or
the progress count beside **Plans** to read the current chat's latest proposal or
checklist. Use **Back to chat** to return to your place.

![A plan checklist in a chat: the save flow traced, the confirmation in progress, and tests pending](images/screenshot-plan.png)

### Saved plans

Open **📋 Plans** in any chat header to browse saved plans across the server.
**Written** shows proposals first. **Checklists** shows turns that only reported steps.
Search by title, excerpt, model, chat or folder, or choose **This chat**. Select
a card to read it beside the conversation. Updates during one turn share a card.

Use the pencil on a card or in its preview to rename a plan or checklist. You can
also focus a card and press **F2**. Press **Enter** to save or **Esc** to cancel.
The new name appears in Plans and search for everyone on the server. It stays
when the agent updates the plan. The original text and the copy you insert stay intact.

To hand a plan to another model, open the destination chat and choose the model.
Choose **+ → Insert a plan**, preview the card and click **Insert plan**.
You can also insert directly from the side panel. The editable copy goes at the
cursor, replacing any selected text. Checklists keep their progress. Add instructions
such as “Continue from step three and run the tests before changing the UI.” Review
the draft, then send it. The destination chat keeps its own folder and permissions.

Use the trash button on a card to remove it from the library for everyone on the
server. The original conversation and copies in drafts or messages stay intact.
Deleting a chat leaves its saved plans available until you delete them separately.

### Reviewing changes

**Changes** beside those controls appears when the chat's folder is inside a Git repository under `data/sessions`
or within a project folder added to Clack. With everything committed it reads **No changes** and does
nothing. With uncommitted changes it shows how many files and how many lines were
added and removed, and the branch in the message box gets a `*`. Click that branch to
[switch to another branch or tag](editor.md#switching-branch) once the agent has finished
and nothing is uncommitted. Click **Changes** to
see every changed file while staying in the chat. The dropdown shows the branch and
totals, then all the files, folder by folder: each folder with its lines added and
removed (staying in sight at the top while its files scroll by), each file on one line
with its Git status, its line counts and five little blocks for the size of the change
(more of them lit the more lines changed, green for added and red for removed). The list
scrolls inside the dropdown, which reaches down to the foot of the window. The letters
include **M** for modified, **A** for added, **D** for deleted, **R** for renamed and
**U** for untracked; a file that is staged or in conflict says so. A new text file counts
all its lines as added. Binary files show **binary**. With more than eight files, a field
at the top filters them, fuzzy like the sidebar's search. Select a file to open its diff,
or choose **Review all changes**.

Both actions open [**Edit mode → Changes** beside the chat](editor.md#editor-beside-a-chat) for the chat’s repository. Folder focus limits both the dropdown and the review to files inside the focused folder.
The sidebar groups changed files by folder in a collapsible tree. If a file
has both staged and unstaged edits, select **Staged** or **Not staged** to see the
corresponding diff. Filter by path (including a renamed file’s old path) or use the
previous and next arrows to step through the matching files in tree order. On a phone,
**Review all changes** opens the tree first. Tap a file for its full-screen diff and
use the menu button to return to the tree.

The repository heading also shows how many commits are ahead of or behind the upstream branch.
Use the refresh button to check again. Clack checks Git when the chat or the
summary opens, shortly after tool activity, when a reply ends and every 20 seconds
while the chat stays open. It disables external diff tools and filesystem monitors
for these checks.

Choose **Edit working copy** to edit text directly, or the **↩** at the left of a change to revert just that change. Choose **View Git diff** for the snapshot.

The snapshot shows removed and added lines with their old and new line numbers and the
theme’s code colours. The review opens on the changed lines. Choose **Side by side** to align the two versions.
Expand context above or below a change, or choose **Whole file**. New files show every line as added. For files
in conflict, the diff highlights Git’s conflict markers. Binary files and files over
1 MB show a notice. **Chat mode** brings back the chat tree. **×** closes the split editor.

## Files

Click a file mention, a local Markdown link or **Open in Files** on a tool call to open
the [editor beside the chat](editor.md#editor-beside-a-chat). Links with line numbers,
such as `web/src/App.svelte#L10-L14`, take you to those lines. **Reference in chat**
adds a removable file reference to your draft.

For the read-only Files view, open the editor's **⋯** menu and choose **Preview and
share lines**. This view shows the chat's folder tree on the left and the selected
file on the right.

![The Files view: the folder's tree on the left with a changed file marked M, and the file on the right with two lines picked, beside Mention and Link](images/screenshot-files.png)

- **Reading.** Code is shown with line numbers and the theme's code colours, as in the
  diff view. Markdown opens rendered, with **Source** for the text; its pictures load
  from the folder, and a link to another file in the folder opens that file. Pictures
  are shown as pictures. The copy button copies the whole text. Files over 1 MB show
  their first megabyte.
- **Finding a file.** Type in **Find a file** above the tree: letters in order find a
  file, as in the quick switcher, so `chpanel` finds `ChangesPanel.svelte`. Enter opens
  the best match. The button at the start of the view's bar hides the tree for more room
  (Cmd+Shift+D too); the changes review has the same button and its own filter.
- **Changes.** Files with uncommitted changes are marked in the tree with the same
  letters as in the changes review (**M**, **A**, **U**…), and a folded folder with
  changes in it has a dot. Such a file has **File** and **Changes** tabs: **Changes**
  is its diff, as in the review. Use **Changes** in the Files header to open the full review.
- **Lines.** Click a line's number to pick it, and shift-click another to pick the
  lines between. The copy button then copies just those lines.
- **Mention.** **Mention** puts a reference to the file into your message, such as
  `` `server/src/git.ts` ``, or `` `server/src/git.ts:20-29` `` with lines picked, and
  takes you back to the chat with the cursor after it. Both agents read references
  like this, so you can ask about the file or those lines straight away.
- **Link.** **Link** copies a link to the file, or to the picked lines. Opening it (on
  any device signed in to this Clack) opens the chat, then the file, with the lines
  picked and in view.
- **From the chat.** A tool call that read or changed a file (Read, Edit, Write, or a
  Codex patch) has **Open in Files**, which opens that file in the editor at the line a Read
  started at, or with the lines an edit wrote picked.
- **What is listed.** In a Git repository, the files Git lists: those it ignores (such
  as `node_modules` or `.env`, if `.gitignore` says so) are left out. Tick **Show files
  git ignores** under the folder's name to list those too, in italics; dependency,
  build and cache folders (`node_modules`, `dist`, `.venv` and the like) stay out even
  then. The tick is remembered in the browser. Outside a Git repository, everything is
  listed except those folders. Up to 10,000 files are listed.
- **Staying current.** The list and the open file are read again when a reply ends
  and, in a Git repository, shortly after the agent's tool calls, keeping your place in
  the file. The refresh button reads them again at once.

With no file chosen, the folder's README opens. On a phone the tree comes first; tap a
file to read it and **‹ Files** to go back. **Back to chat** (or Esc) returns to the
conversation.

The view only reads inside the chat's folder: a path that leads out of it, also
through a symbolic link, is refused.

## Mentioning files with @

Type **@** in the message box to point at a file or folder in the chat's folder. A list
opens above the box: what is at the top of the folder at first, then, as you type, the
best matches, with the letters in order as in the quick switcher (`@chp` finds
`ChangesPane.svelte`; what you type at the start of a name, like `@app`, puts that file
first). **↑ ↓** choose, **Enter** or **Tab** puts it in the message, **Esc** closes the
list; on a phone, tap one. Picking a folder writes `@src/` and lists what is in it, to go
on into it; to mention the folder itself, type a space. A path with spaces is written
in quotes, `@"docs/my notes.md"`. The list follows `.gitignore` like the
[Files view](#files), so `node_modules` and the like stay out.

When the message is sent, **Claude** reads each mentioned file and gets its contents
with your message, as in Claude Code's own terminal; a mentioned folder is listed. A
very long file is cut short. **Codex and Antigravity** get the paths and read the files as needed. In the conversation, the mentions in your messages are links: a file opens in
the editor. Inside code (`` `…` `` or a code block) an `@` is left as written. A folder opens its file list. An `@name` that is not a path (no `/`
or `.` in it) is left as it is, and so is an email address.

## Pasting long text

Paste four or more lines, or at least 300 characters, and the message box shows a
**Pasted text** button at the cursor. Click it, or reach it with Esc then Tab and press Enter,
to expand and edit that passage. You can keep typing around it or send it folded.
Each button represents its own paste, and the agent receives the full message.
Unsent drafts remember which pastes are folded in both plain text and Markdown mode.

## Inserting a saved prompt

Choose **+ → Insert a prompt**, search by title or parent, and select a result to
preview it. **Insert prompt** places an editable copy in the message. You can combine
prompts with your own text and file attachments. The **Plans** tab in the same picker
lets you [continue work from another chat](#saved-plans). [Managing the prompt library](notes.md#prompt-library)

## Attaching files

Choose **+ → Attach files** in the message box to add pictures, text documents or other files. Dropping files on the message
box or pasting a copied picture does the same. Each file is shown above the message
until you send it, and can be taken off again with its ×.

Attachments are saved under `data/uploads/<chat-id>/`, with a limit of 25 MB per file.
The message includes the file's path for the agent to read. That works wherever the chat
works, also in a folder far from Clack's: the chat's own attachments are the one place
outside its folder that Claude's file tools may read. Codex and image-capable
Antigravity models also receive attached pictures
with the message itself. Duplicate names get a number added, and removing an attachment
from a draft leaves the saved file on disk.
In the conversation, attached pictures are shown as pictures and other files by name.
Click a picture to see it large over the chat, the way a diagram opens: it fits the window
(never enlarged past its own size), the wheel or a pinch zooms, dragging moves it, and a
double click goes between fitted and its own size. With several pictures in one message,
the arrows at the sides (or the left and right keys) go from one to the next. **Download**
saves it, and Esc or a click beside it closes it. Clicking another file opens it on the
[data page](interface.md#data-page).

## Voice input

Speak a message instead of typing it. Click the **microphone** in the message box (between
**+** and the permission mode), or press **⌘⇧Space** (Ctrl+Shift+Space away from a Mac):

- **Tap** the shortcut (or click the microphone) to start, and again to stop.
- **Hold** the shortcut to talk, and let go to stop.
- **Esc**, or the **×** beside the recording, drops it.

While it records, the button turns red, swells with your voice and shows how long it has
been going; it stops by itself after five minutes. Then the words go into the message box
at the cursor, so you can read them over and change them before you press Send. Nothing is
sent by itself. If you opened another chat meanwhile, the words go into the message box of
the chat you spoke in. It works the same with every agent, since it only fills the box.

**Turning it on.** Voice input is optional and off by default. The words are worked out
on the Clack server by [whisper.cpp](https://github.com/ggml-org/whisper.cpp), so the
audio never goes anywhere else, and it is not kept. To use it:

1. Set `CLACK_VOICE_INPUT=on` in `.env` and restart Clack.
2. Install whisper.cpp on the server: `brew install whisper-cpp` on a Mac. Elsewhere,
   install its `whisper-cli` command from your system's packages or build it, and set
   `CLACK_WHISPER_PATH` if it is not on the `PATH`.
3. Click the microphone (or **⋮ → Voice input…** in the message box) and download a speech
   model. **Base, English** is about 150 MB and the fastest; **Small** and
   **Large v3 Turbo** understand any language and are more accurate. Large v3 Turbo is
   quick on Apple Silicon. Models are kept in `data/whisper/`. The same settings pick the
   model and the language spoken ("Tell by itself" by default).

Clack starts as usual without whisper.cpp: when voice input is on but whisper.cpp or a
model is missing, the startup message says so, the microphone is shown crossed out, and
clicking it explains what is missing. With `CLACK_VOICE_INPUT=off` there is no microphone
at all.

Like any page that uses the microphone, Clack has to be open on `http://localhost` or over
HTTPS for it: browsers refuse the microphone to plain `http://` addresses on the local
network. On a phone, the keyboard's own dictation works anywhere. The browser asks once
for permission to use the microphone; the [desktop app](desktop.md) asks through macOS.
