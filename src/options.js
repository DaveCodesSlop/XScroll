import { defaults } from "./model.js";

const get = id => document.getElementById(id);
const playback = get("videoPlayback");
const images = get("includeImages");
const interval = get("imageIntervalSeconds");
const status = get("status");

try {
  const settings = await browser.storage.local.get(defaults);
  playback.value = settings.videoPlayback === "loop" ? "loop" : "advance";
  images.checked = settings.includeImages === true;
  interval.value = String(settings.imageIntervalSeconds);
  if (!interval.value) interval.value = "3";
  get("imageDuration").hidden = !images.checked;
  for (const input of [playback, images, interval]) input.addEventListener("change", async () => {
    get("imageDuration").hidden = !images.checked;
    try {
      await browser.storage.local.set({
        videoPlayback: playback.value, includeImages: images.checked, imageIntervalSeconds: Number(interval.value),
      });
      status.textContent = "";
    } catch {
      status.textContent = "The setting could not be saved.";
    }
  });
} catch {
  status.textContent = "The settings could not be loaded.";
}
