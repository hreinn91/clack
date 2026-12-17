import { mount } from 'svelte';
// Bundled with the app, so the UI makes no requests beyond the clack server.
import '@fontsource/lato/400.css';
import '@fontsource/lato/400-italic.css';
import '@fontsource/lato/700.css';
import '@fontsource/lato/900.css';
import './lib/fonts';
import './app.css';
// Importing the theme applies it, so the first thing drawn is already in the chosen colours.
import './lib/theme.svelte';
import { installCodeCopy } from './lib/codeCopy';
import { installLinkTitles } from './lib/linkTitles';
import { installWindowResizing } from './lib/resizing';
import { installScrollbarKind } from './lib/scrollbars';
import App from './App.svelte';

// Code blocks in replies, notes and artifacts get a copy button.
installCodeCopy();
installLinkTitles();
// Chromium-based browsers keep the view steady while messages scrolled out of
// sight are skipped and drawn again as they come back (see Message.svelte).
// WebKit (Safari, the macOS app) moves the view when it does that, so there
// every message is drawn, as before. Chrome on iOS is WebKit, and says CriOS.
if (/\bChrome\/\d/.test(navigator.userAgent)) document.documentElement.classList.add('skip-offscreen');
// Every browser skips them while the window is being resized (see lib/resizing.ts).
installWindowResizing();
// Scrollbars that always show (Windows, Linux, a Mac with a mouse) stay out of sight in the sidebar until it is pointed at.
installScrollbarKind();
mount(App, { target: document.getElementById('app')! });
