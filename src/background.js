import { defaults, recentHistory } from "./model.js";

const sites = new Set(["https://x.com", "https://twitter.com"]);
const sourcePattern = /^https:\/\/abs\.twimg\.com\/responsive-web\/[\w-]+\/[\w.-]+\.js$/;
let historyWrite = Promise.resolve();

browser.runtime.onMessage.addListener((message, sender) => {
  if (!sender.url || !sites.has(new URL(sender.url).origin)) return undefined;
  if (message?.type === "scrollx:bundle" && sourcePattern.test(message.url)) {
    return fetch(message.url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(6000) })
      .then(response => response.ok ? response.text() : "")
      .catch(() => "");
  }
  if (message?.type === "scrollx:remember") {
    const write = historyWrite.then(async () => {
      const { recentClips } = await browser.storage.local.get({ recentClips: [] });
      await browser.storage.local.set({ recentClips: recentHistory(recentClips, message.keys) });
    });
    historyWrite = write.catch(() => {});
    return write;
  }
  return undefined;
});

browser.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "timeline" || !tab?.id) return;
  const settings = await browser.storage.local.get(defaults);
  await browser.tabs.sendMessage(tab.id, { type: "scrollx:timeline", settings }).catch(() => {});
});
