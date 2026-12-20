# The interface

[← README](../README.md) · [All docs](../README.md#documentation)

The window, the Data page with its file tree and terminals, and the themes.

## The window

Hover over a link to see its full destination URL. Links with a description show it above the address.

The window has these parts:

- **Page header:** at the top of every page, after the sidebar button, the page's own
  title and controls.
  There is no bar above it: back and forward are the browser's, and in the desktop app
  Cmd+[ and Cmd+] (Alt+Left and Alt+Right on Windows and Linux) or **View → Back /
  Forward**.
- **Rail** on the far left. On a screen with a mouse it is folded by default into a slim
  strip at the window's edge, so the sidebar and the page get the room: point at the strip
  (or Tab into it) and it slides out over the sidebar, and folds back a moment after the
  pointer leaves (it stays out while its account menu is open). The pin under the logo
  keeps it open as a column, remembered in this browser; on a phone or a touch screen it
  is always open. **Home** returns to the most recent chat, **Notes** opens
  your [notes](notes.md) at the one you had open last, **Artifacts** lists what the agents made ([Artifacts](artifacts.md)), **Usage** shows
  your plan's [limits](usage-and-tools.md#usage), **Tools** lists the [MCP servers, skills and
  tools](usage-and-tools.md#tools-and-skills) Claude can use, **Logs** opens
  the [activity log](usage-and-tools.md#activity-log), **Devices** signs in another device
  with a QR code and lists the [signed-in devices](devices.md),
  **Theme** opens the [themes](#themes), **Stats** shows how you have used the agents over
  time ([Stats](stats.md)), **Data** opens the [data page](#data-page), **Help** says whether each agent is signed in on the server, how to sign in,
  the keyboard shortcuts and a few tips, and your picture at the bottom shows whether the browser is connected
  and holds **Sign out**. Its menu also has **Upload a picture…**: any PNG, JPEG, WebP or
  other picture the browser can open, cropped to the middle square and shrunk to 256
  pixels before it is sent. It then stands in for your initials everywhere, including next
  to your messages. **Change picture…** and **Remove picture** are there once you have one.
- **Sidebar:** at its top, a search field that narrows what the sidebar lists (chats
  and folders, or on those pages the notes, artifacts or data files) as you type.
  Chat mode filters the tree in place, keeping the parent folders of each match. Escape restores your previous folds,
  and the **⌘K** button opens the quick switcher, where each chat shows the avatar at
  work in it lately, as its tab does (or its agent's mark before it has one).
  **Active** lists the chats whose agent is working, waiting for you, or
  done with a reply you have not read yet (see [The Active list](chats.md#the-active-list)).
  Below it, **Chat mode | Edit mode** picks what the tree shows. **Chat mode** shows the
  folders under `data/sessions` as a tree, with each folder's chats listed under it;
  **Edit mode** shows every file in them, to open and edit in the main view (see
  [Edit mode](editor.md)). The split button to the right of **Edit mode** opens the
  [editor to the left of your chat](editor.md#editor-beside-a-chat). While both panes
  are open, the mode buttons switch just the sidebar. The dot before a chat pulses while its agent is
  working. See [Managing chats](chats.md#managing-chats). To work on one project, a
  folder's target button [focuses](chats.md#focus-on-one-folder) the tree on it. On the Notes page it shows
  your notes and prompt library, and on the Data page the data directory.
- **Message box:** what you type stays with its chat. Open another chat and that one's
  own unsent message (and attached files) shows instead; come back and yours is still
  there, after a reload or a server restart too. Drafts are kept on the server, in
  `data/drafts.json`, so a message started on the laptop is waiting on the phone, and
  clearing or sending it there clears it everywhere. A new chat whose first message is
  not sent yet stays too: once something is typed in it, it is in the sidebar as **New
  chat** (or the name you give it) to come back to, also after a restart. A new chat
  left without a word typed is not kept. The box grows with what you type, up to about
  ten lines. Drag its top edge (a handle shows there when the pointer is over the box,
  and always on a touch screen) to make it taller or shorter: it then keeps that height
  whatever you type, and longer text scrolls inside it. Double-click the edge to let it
  fit the text again; from the keyboard, Tab to the edge, use the up and down arrows,
  and Enter to let it fit again. The height is remembered in this browser. The box never
  covers the conversation: at the bottom, the newest lines stay in sight above it as it
  grows; scrolled up, the lines just above it stay where they are. The **⋮** after the
  effort menu holds two settings, both kept in this browser: how replies are shown
  (**Steps**, **Raw** or **Pure raw**, see [Steps and Raw](chats.md#steps-and-raw)), and whether the
  message box is **Plain text** or **Markdown** (⌘⇧E / Ctrl+Shift+E switches too). With Markdown,
  what you type is formatted as you write: headings larger, bold and italics, inline code
  and code blocks in the code font, quotes with a bar, list dashes as bullets, and `---` as a
  line. The Markdown signs (`>`, `##`, `**`, backticks, a code block's ```` ``` ```` lines, a link's
  address) never show: typing `> ` turns the line into a quote at once, and `**bold**` turns
  bold as its closing `**` is typed. The arrow keys step over a hidden sign, and Backspace
  right after one takes it out, with its formatting (at the start of a quote, heading or list
  item, that ends it). A link's address shows on hover. The message sent is exactly the
  Markdown typed. Tables stay as text, in the code font. Enter on a list item or in a quote
  (Shift+Enter on a computer, where Enter sends) starts the next one, and Enter on an empty one
  ends it, leaving a blank line; ⌘B / Ctrl+B and ⌘I / Ctrl+I make the selection bold or italic.
  In either mode **Tab** indents: a list item nests under the one above it and **Shift+Tab**
  brings it back; elsewhere Tab puts in two spaces. To leave the box from the keyboard, press
  **Esc**, then **Tab**. Beside the send button, where the
  chat works is written like a shell prompt: the folder (deep ones shortened to their last two parts) and, when the folder
  is in a git repository, `on` and the branch, with a `*` when something is not
  committed. Clack detects repositories under `data/sessions` and in added project folders. Click the folder to [change the folder](chats.md#managing-chats), or the branch to [switch branch](editor.md#switching-branch) once the agent has finished.
- **Conversation:** messages are stacked on the left, each with a picture, a name and
  the time. Yours carry your name, and their Markdown shows formatted, as replies' does:
  headings, bold, lists, code and code blocks, quotes and links. HTML in a message you
  sent (`Array<string>`, a pasted `<div>`) shows as you typed it. Claude's carry the model and the effort it ran at,
  such as **Fable 5.2 High**, so a chat that switched model or effort part-way shows
  who wrote what. Everything Claude did in one turn (thinking, tool calls, text) sits
  under a single name.

Your name is the name of the account the server runs as; set `CLACK_USER_NAME` in `.env`
to change it. With "Default effort" chosen, a reply is first signed with the model alone
and gains the effort when the turn ends, because Claude Code only records which effort
it picked in the chat's transcript.

The sidebar can be resized and put away to leave the conversation more room:

- Drag its right edge to make it narrower or wider. Double-click the edge to go back to
  the usual width.
- Hide or show it with the sidebar button at the start of the page's header, or with Cmd+Shift+D
  (Ctrl+Shift+D on Windows and Linux). Dragging the edge all the way to the left hides
  it too, and dragging the edge back out shows it again.
- The edge also takes keyboard focus: the left and right arrow keys resize, Enter hides
  or shows.

The width and whether the sidebar is hidden are remembered per browser.

Where scrollbars always show (Windows, Linux, or a Mac set to show them or with a mouse
plugged in), the sidebar's scrollbars stay out of sight until the pointer is over the
sidebar or the keyboard is used in it. Their room is kept, so nothing moves when they
appear. Where scrollbars only show while scrolling, as on most Macs, nothing changes.

On a phone the rail and sidebar slide in from the left with the menu button at the start
of the page's header, search field and all.

Out of the box the colours follow the device's light or dark setting; see
[Themes](#themes) for the rest. The fonts are bundled with the app, so the UI loads
nothing from outside the Clack server.

## Data page

**Data** in the rail shows what is in the data directory and lets you work in it.

**Folder tree.** While the page is open the sidebar shows the data directory instead of
the chats. Click a folder to unfold it and a file to look at it. The search field narrows
the files by name. The round arrow at the top reads the folders again; Claude changes
files behind the page's back, and the tree is otherwise only read when you open the page
or unfold a folder. Hovering a folder shows two buttons: start a chat in it (session
folders only) and open a terminal in it.

**File preview.** Text files show their first 256 KB, pictures (PNG, JPEG, GIF, WebP)
are shown as pictures, and anything else is reported as not being text. The preview is
read-only. Drag the line between the preview and the terminals to give either more room.

**Terminals.** Each tab is a login shell on the server computer, started in the folder
you picked, or in the data directory with **+**. It is the same shell with the same
configuration you get in a terminal on that computer.

- A shell keeps running on the server when you leave the page, close the browser or a
  phone goes to sleep. Coming back reconnects and redraws its recent output (the last
  400,000 characters).
- Typing `exit`, or closing the tab, ends the shell and whatever was running in it.
  Stopping the Clack server ends all of them.
- Up to 12 shells can be open at once.
- On a touch screen a row of extra keys (Esc, Tab, Ctrl+C, Ctrl+D, arrows) appears under
  the terminal.
- What you do in a terminal is not written to the [activity log](usage-and-tools.md#activity-log).

The terminal emulator is [xterm.js](https://xtermjs.org), drawn in the colours of the
chosen theme with JetBrains Mono. It is part of the web app: nothing needs to be
installed on the computer you browse from. A shell is started at the size of the browser
that opens it. The shell side uses
[node-pty](https://github.com/microsoft/node-pty), which ships ready-built for macOS and
Windows. On Linux it is compiled during `npm install`, which needs a C++ toolchain
(`build-essential` and `python3` on Debian and Ubuntu). Newer versions of npm only run a
package's install script when the project allows it; `package.json` allows node-pty's.
The [Docker image](docker.md) takes care of all this.

To remove terminals, set `CLACK_TERMINAL=off` in `.env`. The tree and previews stay.
See [Security](security.md) before using terminals on a network you share.

## Themes

**Theme** in the rail changes how Clack looks. The choice is remembered per browser.

- **Save a theme.** Choose a preset, adjust its colours or fonts, then give your look a
  name and click **Save theme**. The copy appears under **Saved themes** on every signed-in
  device. Selecting it restores its colours, terminal palette, fonts, text size and background.
  Saving the automatic preset captures the light or dark version currently on screen.
- **Change or delete a saved theme.** With a saved theme on, any change (colours, fonts,
  size, the picture) brings up **Save changes to …**, which saves them into that theme
  under its own name; saving under another name makes a new one. Point at a saved theme's
  card for the bin button that deletes it, after asking, for every device. A browser
  using it at that moment keeps it until another theme is chosen there.
- **Background picture.** Upload a PNG, JPEG or WebP of up to 8 MB. It is shown behind
  every page (chats, Notes, Stats and the rest of the rail's pages) under a layer of the
  theme's own background colour, so text stays readable; **Faint**, **Soft** (the usual)
  and **Clear** choose how much of the picture shows through. Check **Also show in the
  sidebar** to spread one picture across the sidebar and the page, as one scene rather
  than two copies. The preview shows how it falls. **Remove picture** switches the current look back to plain colours. The
  picture is part of the look of this browser, and of a theme when it is saved. Theme
  files live in `data/theme/` and their pictures in `data/theme/images/`. Deleting a
  theme leaves its picture there (a browser may still be showing it); remove pictures
  you no longer need on the [Data page](#data-page).
- **Presets:** 58 of them, many the colour schemes people share on r/unixporn, each with
  matching terminal colours. **All / Dark / Light** above the list narrows it.
  - Aubergine (automatic light or dark, or either one fixed)
  - For the seasons: Spring Meadow (fresh green and buttercup), Summer Seaside (sand
    and sea teal), Maple Harvest (burnt orange and cream) and Autumn Ember (its dark
    counterpart, ember orange on brown), Halloween Lantern (pumpkin orange on plum),
    Bonfire Night (smoky blue and copper), and two Christmases: Christmas Morning
    (evergreen, cranberry and warm gold, light) and Christmas Eve (pine, cranberry and
    gold, dark).
  - Glacier Postcard and Violet Porcelain offer light blue and lilac.
  - Cherry Blossom pairs petal pink with mulberry and leaf green. Pink Moon Jelly mixes
    orchid and candy pink with a violet terminal.
  - Matcha Picnic has a pistachio sidebar, cream paper and marmalade buttons. Lime Zine
    pairs electric chartreuse with violet ink.
  - Tidal Glass uses seafoam and deep teal. Cobalt Coast pairs a
    marine-blue sidebar with a sunlit apricot selection.
  - Deep Ocean pairs midnight blue with bright cyan. Forest Canopy pairs pine green
    with fern accents and warm amber code.
  - Amethyst and Ultraviolet, two dark purples
  - Dracula, Dracula Midnight (darker), Dracula Soft (lower contrast), Dracula Pink and
    Dracula Light
  - Catppuccin Mocha, Macchiato, Frappé and Latte
  - Rosé Pine, Rosé Pine Moon and Rosé Pine Dawn
  - Tokyo Night, Tokyo Night Storm and Tokyo Night Day
  - Gruvbox and Gruvbox Light; Everforest and Everforest Light
  - Kanagawa and Kanagawa Dragon; Ayu Mirage and Ayu Light
  - Nord, One Dark, Solarized Dark and Light, Monokai Pro, Nightfox, Oxocarbon,
    Palenight, Horizon, Cyberpunk and Synthwave
  - Phosphor and Amber, two old CRT terminal looks
- **Colours:** any of a theme's main colours can be changed with a colour picker or a
  hex code; hover shades and soft backgrounds are worked out from them. **Back to …**
  undoes the changes, and picking another preset starts over from its colours.
- **Text:**
  - **Font**, for everything but code: Lato, Inter, Geist, IBM Plex Sans, Space Grotesk,
    Ubuntu, Atkinson Hyperlegible, Lexend, the system font, serif, or JetBrains Mono.
  - **Code font**, for code in messages and the terminal on the data page: the system's
    monospace font, JetBrains Mono, Fira Code, Iosevka, IBM Plex Mono, Cascadia Code, Victor
    Mono, Geist Mono, Commit Mono, Monaspace Neon, Source Code Pro or Space Mono. With the
    system font the terminal uses JetBrains Mono.
  - **Size** of message text.
- **Fonts are bundled:** they come with the app, so nothing is fetched from elsewhere; a
  browser only downloads the ones it shows.
