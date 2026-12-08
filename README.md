# XScroll

**Version 0.1 beta.** XScroll is a Firefox WebExtension for browsing videos on X, with an in-page viewer and an optional timeline slideshow. XScroll enhances the desktop experience to emulate the video scrolling functionality that is available on X mobile apps.

## Try it locally

Run `npm test` with Node.js 22 or newer. Run `npm run pack` with Python 3 to build the unsigned XPI in `dist/`. For development, load either `manifest.json` or the XPI as a temporary add-on in Firefox’s `about:debugging#/runtime/this-firefox`. Refresh X after loading XScroll.

## How to use it

- Click a video on X to open Related Videos over the dimmed feed. The selected clip starts the queue. Browse with the mouse wheel, swipe, the edge arrows, or **A** and **D**. Backward navigation revisits the current session.
- Assign **Open Timeline Slideshow** in Firefox’s Manage Extension Shortcuts to play media from the current page in order. The popup controls whether to include images, how long to show them, and whether videos advance or loop.
- Click the video to play or pause. Double-click to like. The Like button and two quick **S** taps toggle Like and Unlike. One tap opens the action menu.
- Press **F** or use the fullscreen button to change view. In fullscreen, controls fade during playback and return on pointer movement, keyboard focus, or pause. Click the dimmed backdrop or press **Esc** to close the viewer.
- The card displays the author, follow state, source attribution when supplied by X, expandable captions, hashtag links, and **Open post on X**. Links use the current tab. Repost and Bookmark remain available through X’s own controls.

## Implementation

- Manifest V3 and native JavaScript modules, with a small content-script entry point, X DOM and web adapters, and a Shadow DOM viewer.
- The background script serialises writes to a bounded local history. It reads only allowlisted public X bundles as text for operation discovery. It never executes those bundles.
- Recommendations, account lookup, follow changes, and likes on clips without a native Like control use the signed-in X tab and undocumented X web endpoints. These can change and need live testing. The published X API is not used.
- The viewer prepares one upcoming video, releases it on close or when replaced, and keeps the current frame while waiting for the next video. A bounded wait lets the viewer continue if the browser defers detached video preloading.
- No new action tabs, credential storage, analytics, or third-party backend. Preferences and recent clip IDs use local extension storage.

WebExtension reference: [MDN content scripts](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts), [manifest background](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background), [Firefox extension shortcuts](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/commands). See [TESTING.md](TESTING.md) for live acceptance checks.
