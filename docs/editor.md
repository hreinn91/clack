# Edit mode

Edit mode shows every file in the folders Clack manages, `data/sessions` and each folder
added with **Add a folder from this computer**, and opens them in the main view to read and
change. It is the same window as the chats: the page header and the theme's background
(and picture) stay as they are.

Switch with **Chat mode** and **Edit mode** at the top of the sidebar's tree. **Chat mode**
goes back to the chat you had open; **Edit mode** goes back to the file you had open. The
**Active** list stays at the top in both, so you can see agents working while you edit.

## Editor beside a chat

Click the split button just to the right of **Edit mode** in the sidebar. The editor
opens between the file tree and your chat. Chat tabs sit above the conversation
on the right, leaving the full height for the editor. Click the button again to close it.
From standalone Edit mode, the same button brings your last chat alongside the file.

In a chat, you can also press **⌘⌥Enter** on macOS or **Ctrl+Alt+Enter** on Windows
and Linux, or choose **Open editor on left** from the chat header’s split menu.
If two chats are open, the other chat stays in a tab. **Chat mode** and **Edit mode**
switch the shared sidebar between conversations and files. Each keeps its own search text.

- Drag the divider or focus it and use the arrow keys. Double-click to reset the split.
  Clack remembers the width separately from the two-chat layout.
- **Expand editor** gives the file the whole window. **Restore split** brings back the chat.
  **×** closes the editor. On smaller screens, **Chat** and **Editor** switch panes.
- Open a file link or pick a file from **Changes** in the chat to review it on the left.
  **Reference in chat** adds the saved file to the current draft when it belongs to
  the chat's folder. Remove the chip with **×** or write a question alongside it.
- A focused folder also limits open file tabs, Quick Open, text search, local changes
  and history. Leaving focus restores hidden tabs. A link outside the folder offers
  to leave focus before opening it.

## Chat while editing

In standalone Edit mode, you can also open a conversation below a file.

Press **⌘⌥Enter** on macOS or **Ctrl+Alt+Enter** on Windows and Linux to open chat beneath the current file or diff. Press it again to hide chat and return to the file. The **Chat** toolbar button does the same thing.

Clack looks in the file’s folder first, then in each parent up to the project root. In the closest folder with chats, it resumes the one you most recently opened on this device. Use the conversation menu to pick another chat or start one in the file’s own folder.

The chip above the message box shows the path the agent will receive. It refers to the saved file. Remove it with **×** for a general question. Once you start writing, the chip stays with that draft, so you can check another file before sending. If you browse outside the chat’s folder, **Switch chat for this file** lets you change conversations when you’re ready.

Drag the divider to resize the chat, or focus it and use the arrow keys. On a phone, use **Expand** for more room. **Hide chat** returns you to the file while the draft is kept and any reply continues.

## The file tree

- Every file is listed, hidden ones (`.env`, `.github`) included. What git ignores
  (`node_modules`, build output, secrets in `.gitignore`) and git's own `.git` folder are
  dimmed: there, but seldom what you are looking for.
- In a git repository, files changed since the last commit are coloured and marked **M**,
  new ones **U** (or **A** once added), and a folder with changes inside has a dot.
- Folders are read as you unfold them, and remembered unfolded in this browser.
  A folder shows its first 2,000 entries.
- Each row has a **⋯** menu (right-click opens it too): **New file…** and **New folder…**
  (on folders), **Rename…**, **Delete…**, **Copy path**, **Copy path from its folder**, and
  **Start a chat here** on folders. The folders at the top of the tree cannot be renamed or
  deleted here.
- **Delete** asks first and is permanent: the file does not go to a bin. A file git knows
  of can be brought back with git.
- **Files**, **Search**, and **Changes** switch between the full tree, [search in files](#search-in-files),
  and the changed file tree. Git repositories also have **Pull requests**, and **History**
  (commits on a line), which shows or folds the [Git history](#git-history) under the editor.
  Hover over the icons for their labels. The round arrow refreshes the selected view.
- **Focus on this folder** in a folder's **⋯** menu shows only that folder, as in Chat mode
  (see [Focus on one folder](chats.md#focus-on-one-folder)); the target button on its
  highlighted row brings the rest back. While focused, the file finder and search in files look only there.
- Typing in the sidebar's search field finds files by name instead of showing the tree.

## Git history

The **Git history** panel runs along the bottom of the editor, as in IDEs. Click its bar
(or **History** in the sidebar) to unfold or fold it, and drag its top edge to make it
taller. It remembers both in this browser. Folded, only the bar shows.

- The list is the history of the branch checked out, newest first: a graph of lanes on
  the left (a branch merged in has a lane and colour of its own), then each commit's
  branches and tags, its message, author and date (**Today 15:23**, **Yesterday 09:02**,
  **Dec 14, 15:23**, or **Dec 14, 2025** for earlier years). The branch checked out is
  filled in, and its commit has a ring. Remote branches are dashed, and tags have a tag.
  Branches that are not merged into the one checked out are not listed: switch to them
  to see theirs.
- Older commits load as you scroll, 50 at a time.
- Choose a repository in the bar if several are open. The repository of the file being
  edited is chosen at first.
- **Search commits** finds commits by message, author or hash. **Search older commits**
  goes on past the latest batch. **View file history** in a file's **⋯** menu shows only
  the commits that changed it, across renames; the file's name in the bar clears that.
  While a folder is [focused](#the-file-tree), only commits that changed something in it are
  listed. Filtered lists have no lanes, as commits are missing between those shown.
- Click a commit to open it in the editor's place: its message, then its changed files. Pick
  a file for a unified or side-by-side diff. ↑ and ↓ move through the commits. Merge commits
  compare against the first parent. **Open working file** edits the file as it is now.
  **Back to** the file (or a click on a tab, or opening another file) returns to the files.
- Browsing history is read-only and works offline.

## Switching branch

Click the branch in the history panel's bar, in the line at the foot of a file, on a
focused folder's row, or in the message box of a chat (see
[Reviewing changes](chats.md#reviewing-changes)). **Switch branch** lists the repository's
branches, its remotes' branches and its tags, the newest first, with each one's latest
commit. Type to find one. ↑↓ and Enter, or a click, switch to it:

- A branch is checked out.
- A remote's branch (`origin/feature/x`) checks out the local branch of the same name
  (`feature/x`), and creates one that follows it if there is none yet.
- A tag checks out its commit on its own, with no branch (a detached HEAD). The branch then
  reads as the start of the commit's hash.

Switching waits until nothing is uncommitted in the files git tracks, staged or not. The
dialog says how many files have changes: commit or stash them first. New files git does not
track yet are fine, unless the switch would write over one, and then git's message says
so. It also waits while a chat's agent is working in the repository, as the files would
change under it. Hooks and filters run as they do in a terminal. Afterwards the tree, the
open files, the history and the chats working there show the new branch.

## GitHub pull requests

Install GitHub CLI (`gh`) and run `gh auth login` as the account running the
Clack server. With Docker these steps belong inside the container. Check access
with `gh auth status`. Local editing and Git history work without the CLI.

Open **Pull requests** to load open PRs, including drafts, for the selected repository.
Clack uses the GitHub.com remote named `origin` when available, otherwise the first
GitHub.com remote. The list covers the whole repository even when a subfolder is
focused. Filter by title, number, author or branch.

The repository's name at the top of the list (with where it is under it) opens
**Pull requests of…** to choose another. It lists every git repository in Clack's folders,
not only those opened in the tree: the server looks up to four folders down from each
(skipping dependency and build folders, and what is inside a repository), with each
one's GitHub name. Type part of its folder's name, its GitHub name (`alex/rain-gauge`) or
where it is; **↑ ↓** and **Enter** open it. With nothing typed, the repositories chosen
lately come first, then all of them by name, those on GitHub first; one without a
GitHub.com remote says **no GitHub**. The Git history panel's repository opens the same
list.

Select a PR to see its description, checks, commits and changed files. **Commits** lists
the PR's commits, oldest first: pick one to see only the files that commit changed, and
open them one by one as with the whole PR; **All changes** (or **Show all changes**) goes
back to every change in the PR. Select a file to compare the patch. GitHub sometimes omits large or binary patches. **Open on GitHub** opens
the full review, where you can comment, approve or merge. Clack never checks out the
PR. All signed-in Clack clients use the server's GitHub access for this view.

## Reviewing changes

Select **Changes** to see uncommitted files grouped by repository and folder. The sidebar
filter narrows the tree by path. Folder focus applies here and in the chat’s **Changes** menu,
including when **Review all changes** opens the chat’s repository.

Selecting a file opens its Git diff with three context lines on either side of each change.
**Show earlier lines** and **Show later lines** reveal up to ten more lines at that edge.
**Whole file** shows the surrounding file. Choose **Unified** or **Side by side** in the diff header.
Clack remembers the layout in this browser.

Choose **Edit working copy** to type directly in a text file. The **↩** at the left of
each change (beside the lines it removed, or on its first line) restores just that change
to the version in the Git index. Typing and reverting use the editor’s
usual autosave and **⌘Z** / **Ctrl+Z** undo. Reverting the last change leaves the editor open for undo.
For a new file, reverting its added text leaves the empty file on disk.

Partially staged files have separate entries. **Staged** shows exactly what is staged. Choose
**Edit working copy** there to compare the current file with the last commit. Edits and reverts
write to the working file and preserve the staging area. **View Git diff** returns to the snapshot.
Binary files, deleted files, and files that cannot be edited keep their diff preview.

## Tabs

- A click on a file opens it in a *preview* tab (its name in italics): the next file you
  click takes its place, so looking around does not pile up tabs. Double-click a file or a
  tab, or start typing in it, to keep it open.
- Open tabs are remembered in this browser. Closing a tab saves it first; a dot in place of
  the **×** means it has edits not saved yet.

## Editing

- Edits save themselves a moment after you stop typing, and at once when you switch tabs,
  leave the page or press **⌘S** / **Ctrl+S**. The header says **Unsaved**, **Saving…**
  or **Saved**.
- Code is coloured by language (languages load as a file of them is opened), in the theme's
  code colours. There are line numbers, folding, bracket matching and closing, several
  cursors (**⌘-click**), find and replace (**⌘F**), and go to line (**⌘⌥G** /
  **Ctrl+Alt+G**). **Tab** indents; the file's own indentation (tabs, 2 or 4 spaces) is
  kept.
- In Git repositories, bars beside the line numbers show additions in green
  and edits in blue. A red triangle marks where lines were deleted. The markers
  compare the current text with the last commit, including staged changes and
  what you just typed. They stay after autosave. For Markdown, choose **Source**
  to see the line numbers and markers.
- A strip along the editor's right edge shows every change in the file, in the same
  colours, where it is in the whole file. Click one to go there.
- Click a marker (as in IntelliJ) to see the change: a box under it shows what the last
  commit has there, with what was taken out marked, and the change's lines are tinted.
  **↑** and **↓** go to the previous and next change (so does **Ctrl+Alt+Shift+↑/↓** from
  anywhere in the file), **Copy** copies the old lines, and **Revert** puts them back in
  place of the change, as one step **Undo** can take back. **Esc**, **×**, typing or a
  click in the text closes it. A file new since the last commit says so, with nothing
  to revert. Read-only files have no **Revert**.
- A file keeps its line endings: one with Windows line endings (CRLF) is saved with them.
  The line at the foot shows the cursor's line and column, the line endings, the size and
  the git branch; click the branch to [switch to another](#switching-branch).
- Markdown files open **Formatted**: headings, bold, lists, code and quotes look as they
  read, and the Markdown signs show only on the line you are editing, as in the message
  box. **Source** in the header shows all the signs. Enter in a list starts the next item.
- Pictures (PNG, JPEG, GIF, WebP) are shown. Other files that are not text are not opened.
- Some files are shown but not edited, with the reason at the top: files over 4 MB (their
  start is shown), files that are not UTF-8 text (saving them would change them), and
  files you cannot write to.

## Changes on disk

Agents change files while you look at them. Clack looks every few seconds (and when the
window comes back into focus) whether an open file changed on disk:

- With no unsaved edits, the new text is shown in place, keeping the cursor and scroll,
  and the header says **Updated from disk** for a moment.
- With unsaved edits, nothing is overwritten. A bar says the file changed, with
  **Compare** (your text with the differences from the disk's version marked; each can be
  kept or replaced by the disk's), **Keep mine** (save yours over it) and **Use the one on
  disk** (drop your edits).
- A file deleted or moved on disk says so, and its text can still be copied.

## Changes since the last commit

In a git repository, a changed file has **Changes** in its header, with the lines added and
removed. It shows the file's diff against the last commit in the same view as a chat's
changes, with **Whole file** for the whole file around them.

## Quick open

**⌘P** / **Ctrl+P**, from anywhere in Clack, finds a file by its name across every folder:
type a few letters of it (and of its folders, to tell apart files of the same name), then
**Enter**. With nothing typed it lists the open tabs. Dependency, build and cache folders
(`node_modules`, `dist` and the like) are left out, and in an added folder that is a git
repository, everything git ignores.

## Recent files

**⌘E** / **Ctrl+E**, from anywhere in Clack, lists the files shown in the editor lately, the
latest first, as IntelliJ's Recent Files does. It starts on the file before the one shown, so
**⌘E**, **Enter** goes back and forth between two files. Type to narrow the list, **↑ ↓** to
choose and **Enter** to open; files open in a tab say so. **⌘E** again closes it. The list
holds the last 50 files, kept in this browser, and follows files renamed or deleted in Clack.
(Before, ⌘E switched the message box between Plain text and Markdown, and a note between
writing and its preview: that is **⌘⇧E** / **Ctrl+Shift+E** now.)

## Search in files

**⌘⇧F** / **Ctrl+Shift+F**, or **Search** above the tree, looks for text in the files:
in every folder or one of them. **Aa** matches capitals exactly and **.\*** reads it as a
regular expression. Matches are listed by file; click one to open the file at that line.
The same files as in quick open are searched, except those over 1 MB and those that are not
text, and a search stops after 1,000 matches or 5 seconds (it says so).

## Where the files are reached

The server only reaches files inside `data/sessions` and the added folders, and refuses
anything that leads out of them, also by way of a symlink. See [Security](security.md).
