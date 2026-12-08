import { defaults } from "./model.js";
import { postFromClick } from "./x-dom.js";
import { XWeb } from "./x-web.js";
import { Viewer } from "./viewer.js";

const x = new XWeb();
let viewer;
let theme;

function loadTheme() {
  theme ||= fetch(browser.runtime.getURL("src/viewer.css")).then(async response => {
    if (!response.ok) throw new Error("The viewer stylesheet was unavailable.");
    const sheet = new CSSStyleSheet();
    await sheet.replace(await response.text());
    return sheet;
  }).catch(error => { theme = null; throw error; });
  return theme;
}

async function open(mode, seed, settings) {
  const sheet = await loadTheme();
  viewer?.close();
  const opened = new Viewer(x, mode, settings, sheet, () => { if (viewer === opened) viewer = null; });
  viewer = opened;
  await opened.start(seed);
}

document.addEventListener("click", event => {
  if (viewer || !event.isTrusted || event.defaultPrevented) return;
  const seed = postFromClick(event);
  if (!seed) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  void browser.storage.local.get(defaults).catch(() => defaults).then(settings => {
    if (!viewer) return open("related", seed, settings);
  }).catch(error => console.error("XScroll could not open the viewer", error));
}, true);

browser.runtime.onMessage.addListener(message => {
  if (message?.type === "scrollx:timeline") {
    return open("timeline", null, { ...defaults, ...message.settings }).then(() => ({ ok: true }));
  }
  return undefined;
});
