import { mediaKeys, RelatedQueue } from "./model.js";
import { articleFor, likeControl, takeVideo, timelineItems } from "./x-dom.js";

const markup = `
<div class="backdrop"><section class="frame" aria-label="XScroll viewer">
  <button class="close" aria-label="Close viewer">Close</button>
  <div class="stage">
    <div class="media"></div>
    <button class="edge previous" aria-label="Previous clip"><span aria-hidden="true">‹</span></button>
    <button class="edge next" aria-label="Next clip"><span aria-hidden="true">›</span></button>
    <div class="notice" role="status" hidden></div>
  </div>
  <div class="controls" aria-label="Playback controls">
    <button class="play" aria-label="Play or pause">Pause</button>
    <input class="progress" type="range" min="0" max="1000" value="0" aria-label="Playback position">
    <span class="elapsed">–:––</span>
    <button class="mute" aria-label="Mute or unmute">Unmute</button>
    <input class="volume" type="range" min="0" max="1" step="0.01" value="0.5" aria-label="Volume">
    <label>Speed <select class="speed" aria-label="Playback speed">
      <option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1" selected>1×</option>
      <option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="1.75">1.75×</option>
      <option value="2">2×</option><option value="2.5">2.5×</option><option value="3">3×</option>
    </select></label>
    <button class="like" aria-pressed="false">Like</button>
    <button class="back">Previous</button><button class="forward">Next</button>
    <button class="fullscreen" aria-keyshortcuts="F" aria-pressed="false">Fullscreen</button>
    <div class="menu" role="group" aria-label="Post actions" hidden>
      <button class="menu-like">Like / Unlike <kbd>S S</kbd></button>
    </div>
  </div>
  <section class="card" aria-label="Post details" hidden>
    <a class="from" hidden><span>From</span><img alt="" hidden><strong></strong></a>
    <div class="author">
      <a class="profile"><img class="avatar" alt="" hidden><span><strong></strong><small></small></span></a>
      <button class="follow" disabled>Checking…</button>
    </div>
    <div class="caption" tabindex="0"></div>
    <div class="post-actions">
      <button class="more" aria-expanded="false" hidden>Read more</button>
      <a class="post-link">Open post on X</a>
      <button class="copy-link">Copy link</button>
      <button class="copy-embed">Copy embed link</button>
    </div>
    <p class="follow-status" role="status" hidden></p>
  </section>
</section></div>`;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const localURL = path => new URL(path, location.origin).href;

function avatar(img, url) {
  img.hidden = typeof url !== "string" || !url.startsWith("https://pbs.twimg.com/profile_images/");
  if (img.hidden) img.removeAttribute("src");
  else img.src = url;
}

export class Viewer {
  constructor(api, mode, settings, sheet, onClose) {
    this.api = api;
    this.mode = mode;
    this.settings = settings;
    this.onClose = onClose;
    this.life = new AbortController();
    this.index = -1;
    this.items = [];
    this.timelineKeys = new Set();
    this.navigation = 0;
    this.muted = true;
    this.volume = 0.5;
    this.rate = 1;
    this.likes = new Map();
    this.likePending = new Set();
    this.followPending = new Set();
    this.host = document.createElement("div");
    this.root = this.host.attachShadow({ mode: "open" });
    this.root.innerHTML = markup;
    this.root.adoptedStyleSheets = [sheet];
    this.parts = Object.fromEntries([
      "frame", "backdrop", "stage", "media", "notice", "controls", "card", "menu", "close", "play", "progress",
      "elapsed", "mute", "volume", "speed", "like", "back", "forward", "fullscreen", "previous", "next",
      "menu-like", "from", "profile", "follow", "caption", "more", "post-link", "follow-status",
      "copy-link", "copy-embed",
    ].map(key => [key, this.root.querySelector(`.${key}`)]));
    this.listen();
    document.documentElement.append(this.host);
    this.parts.close.focus({ preventScroll: true });
  }

  get current() { return this.items[this.index]; }
  get playing() { return this.media?.tagName === "VIDEO" && !this.media.paused && !this.media.ended; }
  get fullscreen() { return document.fullscreenElement === this.host || this.host.hasAttribute("data-expanded"); }

  async start(seed) {
    if (this.mode === "related") {
      this.seed = seed;
      const history = browser.storage.local.get({ recentClips: [] }).catch(() => ({}));
      if (!seed.element) {
        this.show("Loading the selected video…");
        try {
          const remote = await this.api.post(seed.id, this.life.signal);
          if (!remote?.source) throw new Error("A playable source is unavailable.");
          seed = remote;
        } catch {
          if (!this.life.signal.aborted) this.show("X did not provide a playable copy of this video.");
          return;
        }
      }
      const stored = await history;
      if (this.life.signal.aborted) return;
      this.queue = new RelatedQueue(seed, Array.isArray(stored.recentClips) ? stored.recentClips : []);
      this.items = this.queue.items;
      await this.navigate(0);
      void this.enrich(seed);
      return;
    }
    this.collectTimeline();
    await this.navigate(0);
  }

  collectTimeline() {
    const occurrence = new Map();
    for (const item of timelineItems(this.settings.includeImages)) {
      const group = `${item.id}:${item.kind}`;
      const number = occurrence.get(group) || 0;
      occurrence.set(group, number + 1);
      const key = item.kind === "image" ? `${group}:${item.source}` : `${group}:${number}`;
      if (this.timelineKeys.has(key)) {
        const existing = this.items.find(clip => clip.timelineKey === key);
        if (existing && !existing.element?.isConnected && existing !== this.current) existing.element = item.element;
        continue;
      }
      this.timelineKeys.add(key);
      this.items.push({ ...item, timelineKey: key });
    }
  }

  async enrich(item) {
    try {
      const details = await this.api.post(item.id, this.life.signal);
      if (!details || this.life.signal.aborted) return;
      const { name, caption, avatar: image, accountId, attribution, sourcePostId } = details;
      if (name) item.name = name;
      if (caption) item.caption = caption;
      if (image) item.avatar = image;
      Object.assign(item, { accountId, attribution, sourcePostId });
      if (this.current === item) this.renderCaption(item, true);
    } catch {}
  }

  getPage() {
    if (!this.page) this.page = this.api.recommendations(this.seed, this.queue.cursor, this.life.signal)
      .then(page => { if (!this.life.signal.aborted) this.queue.add(page); })
      .finally(() => { this.page = null; });
    return this.page;
  }

  async ensureAvailable(index, revision) {
    if (this.queue) {
      for (let count = 0; count < 3 && !this.items[index] && !this.queue.finished; count++) {
        await this.getPage();
        if (revision !== this.navigation) return;
      }
    } else {
      for (let count = 0; count < 4 && !this.items[index]; count++) {
        this.collectTimeline();
        if (this.items[index]) break;
        window.scrollBy(0, Math.round(window.innerHeight * 0.8));
        await delay(450);
        if (revision !== this.navigation) return;
      }
    }
  }

  remoteVideo(item) {
    if (this.preloaded?.item === item) return this.preloaded.video;
    this.releasePreload();
    const video = document.createElement("video");
    video.preload = "auto";
    video.src = item.source;
    video.load();
    this.preloaded = { item, video };
    return video;
  }

  releasePreload() {
    if (!this.preloaded) return;
    this.preloaded.video.removeAttribute("src");
    this.preloaded.video.load();
    this.preloaded = null;
  }

  async warmNext(revision) {
    if (!this.queue || this.settings.videoPlayback === "loop") return;
    try {
      if (!this.items[this.index + 1] && !this.queue.finished) await this.getPage();
      if (this.life.signal.aborted || revision !== this.navigation || this.settings.videoPlayback === "loop") return;
      const next = this.items[this.index + 1];
      if (next?.source && !next.element) this.remoteVideo(next);
      else this.releasePreload();
    } catch {}
  }

  waitForVideo(video) {
    if (video.readyState >= 3 || video.error) return Promise.resolve();
    return new Promise(resolve => {
      const end = () => {
        clearTimeout(timer);
        video.removeEventListener("canplay", end);
        video.removeEventListener("error", end);
        if (this.cancelWait === end) this.cancelWait = null;
        resolve();
      };
      const timer = setTimeout(end, 2200);
      this.cancelWait = end;
      video.addEventListener("canplay", end);
      video.addEventListener("error", end);
    });
  }

  async navigate(index, automatic = false) {
    if (index < 0 || index === this.index || this.life.signal.aborted) return;
    this.resetTaps(true);
    clearTimeout(this.clickTimer);
    this.cancelWait?.();
    const revision = ++this.navigation;
    this.loading = true;
    this.show("");
    const stale = () => this.life.signal.aborted || revision !== this.navigation;
    try {
      if (!this.items[index]) {
        this.show("Loading next clip…");
        await this.ensureAvailable(index, revision);
      }
      if (stale() || (automatic && this.current?.kind === "video" && this.settings.videoPlayback === "loop")) return;
      const item = this.items[index];
      if (!item) { this.show("No more clips are available."); return; }
      let video;
      if (item.kind === "video") {
        if (!item.element?.isConnected && item.element) item.element = articleFor(item.id)?.querySelector("video");
        video = item.element || (item.source && this.remoteVideo(item));
        if (!video) { this.show("This video could not be loaded."); return; }
        if (automatic && !item.element && video.readyState < 3 && !video.error) {
          this.show("Loading next clip…");
          await this.waitForVideo(video);
          if (stale() || this.settings.videoPlayback === "loop") return;
        }
      }
      this.unmountMedia();
      this.index = index;
      this.show("");
      if (video) this.mountVideo(item, video);
      else this.mountImage(item);
      this.renderCaption(item);
      this.refreshLike();
      this.parts.back.disabled = index === 0;
      this.parts.previous.setAttribute("aria-disabled", String(index === 0));
      this.parts.previous.tabIndex = index ? 0 : -1;
      if (this.queue) void browser.runtime.sendMessage({ type: "scrollx:remember", keys: mediaKeys(item) }).catch(() => {});
      void this.warmNext(revision);
    } catch (error) {
      if (!stale()) this.show(error.message || "X could not load the next clip.");
    } finally {
      if (!stale()) this.loading = false;
    }
  }

  mountVideo(item, video) {
    if (this.preloaded?.video === video) this.preloaded = null;
    if (item.element === video) {
      this.restoreVideo = takeVideo(video);
      try { video.currentTime = 0; } catch {}
    }
    this.media = video;
    this.mediaLife = new AbortController();
    const { signal } = this.mediaLife;
    video.controls = false;
    video.playsInline = true;
    video.loop = this.settings.videoPlayback === "loop";
    video.playbackRate = this.rate;
    video.volume = this.volume;
    video.muted = this.muted;
    this.parts.progress.disabled = false;
    this.parts.media.replaceChildren(video);
    video.addEventListener("ended", () => {
      this.updatePlayback();
      if (!video.loop && !this.loading && this.media === video) void this.navigate(this.index + 1, true);
    }, { signal });
    for (const name of ["play", "pause", "ended", "timeupdate", "loadedmetadata", "volumechange"]) {
      video.addEventListener(name, () => this.updatePlayback(), { signal });
    }
    for (const name of ["play", "pause", "loadedmetadata"]) {
      video.addEventListener(name, () => this.reveal(), { signal });
    }
    video.addEventListener("error", () => this.show("X could not play this video."), { signal });
    this.updatePlayback();
    void this.play(video);
  }

  async play(video) {
    try { await video.play(); } catch {
      if (this.media !== video || this.life.signal.aborted) return;
      if (!video.muted) {
        this.muted = true;
        video.muted = true;
        try { await video.play(); return; } catch {}
      }
      this.updatePlayback();
    }
  }

  mountImage(item) {
    const image = document.createElement("img");
    image.src = item.source;
    image.alt = "";
    this.media = image;
    this.parts.media.replaceChildren(image);
    this.parts.progress.disabled = true;
    this.parts.progress.value = 0;
    this.parts.elapsed.textContent = "–:––";
    this.imageRemaining = (Number(this.settings.imageIntervalSeconds) || 3) * 1000;
    this.resumeImage();
  }

  resumeImage() {
    this.imageStarted = performance.now();
    this.imageTimer = setTimeout(() => {
      this.imageTimer = null;
      this.parts.play.textContent = "Play";
      void this.navigate(this.index + 1, true);
    }, this.imageRemaining);
    this.parts.play.textContent = "Pause";
  }

  unmountMedia() {
    this.mediaLife?.abort();
    clearTimeout(this.imageTimer);
    this.imageTimer = null;
    if (this.restoreVideo) {
      this.restoreVideo();
      this.restoreVideo = null;
    } else if (this.media?.tagName === "VIDEO") {
      this.media.pause();
      this.media.removeAttribute("src");
      this.media.load();
    }
    this.parts.media.replaceChildren();
    this.media = null;
  }

  togglePlayback() {
    clearTimeout(this.clickTimer);
    if (!this.media) return;
    if (this.media.tagName === "VIDEO") {
      if (this.media.paused) void this.play(this.media);
      else this.media.pause();
    } else if (this.imageTimer !== null) {
      this.imageRemaining = Math.max(0, this.imageRemaining - (performance.now() - this.imageStarted));
      clearTimeout(this.imageTimer);
      this.imageTimer = null;
      this.parts.play.textContent = "Play";
    } else this.resumeImage();
    this.reveal();
  }

  updatePlayback() {
    const video = this.media;
    if (video?.tagName !== "VIDEO") return;
    const remaining = video.duration - video.currentTime;
    const seconds = Math.max(0, Math.ceil(remaining));
    this.parts.elapsed.textContent = Number.isFinite(seconds)
      ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "–:––";
    this.parts.progress.value = Number.isFinite(video.duration) && video.duration > 0 ? String(video.currentTime / video.duration * 1000) : "0";
    this.parts.play.textContent = video.paused ? "Play" : "Pause";
    this.parts.mute.textContent = video.muted ? "Unmute" : "Mute";
    const host = this.parts.stage;
    const fittedWidth = video.videoHeight ? host.clientHeight * video.videoWidth / video.videoHeight : host.clientWidth;
    host.style.setProperty("--gutter", `${Math.max(0, (host.clientWidth - fittedWidth) / 2)}px`);
  }

  show(message) {
    this.parts.notice.textContent = message;
    this.parts.notice.hidden = !message;
  }

  refreshLike() {
    const item = this.current;
    const button = item && likeControl(item.id);
    if (button) this.likes.set(item.id, button.dataset.testid === "unlike");
    const active = item ? this.likes.get(item.id) ?? item.liked === true : false;
    this.parts.like.textContent = active ? "Liked" : "Like";
    this.parts.like.setAttribute("aria-pressed", String(active));
    this.parts.like.disabled = !item || this.likePending.has(item.id);
  }

  async setLike(onlyAdd = false) {
    const item = this.current;
    if (!item || this.likePending.has(item.id)) return;
    const native = likeControl(item.id);
    const liked = native ? native.dataset.testid === "unlike" : this.likes.get(item.id) ?? item.liked === true;
    if (liked && onlyAdd) return;
    const next = !liked;
    this.likePending.add(item.id);
    this.refreshLike();
    try {
      if (native) {
        native.click();
        for (let attempt = 0; attempt < 8; attempt++) {
          await delay(150);
          const control = likeControl(item.id);
          if (control && (control.dataset.testid === "unlike") === next) {
            this.likes.set(item.id, next);
            return;
          }
        }
        if (this.current === item && !this.life.signal.aborted) this.show("Check the Like state on the original post.");
      } else {
        this.likes.set(item.id, await this.api.like(item, next));
      }
    } catch (error) {
      if (this.current === item && !this.life.signal.aborted) this.show(error.message);
    } finally {
      this.likePending.delete(item.id);
      if (!this.life.signal.aborted) this.refreshLike();
    }
  }

  async copyPostLink(embed) {
    const item = this.current;
    if (!item) return;
    const host = embed ? "fixvx.com" : "x.com";
    const url = `https://${host}/${item.handle}/status/${item.id}`;
    let message = embed ? "Embed link copied." : "Post link copied.";
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      message = "Could not copy the link.";
    }
    if (this.current === item && !this.life.signal.aborted) this.show(message);
  }

  renderCaption(item, preserve = false) {
    const elements = this.parts;
    if (!preserve) elements.caption.removeAttribute("data-expanded");
    elements.card.hidden = false;
    elements.profile.href = localURL(`/${item.handle}`);
    elements.profile.querySelector("strong").textContent = item.name;
    elements.profile.querySelector("small").textContent = `@${item.handle}`;
    avatar(elements.profile.querySelector("img"), item.avatar);
    elements["post-link"].href = localURL(`/${item.handle}/status/${item.id}`);
    const author = item.attribution;
    elements.from.hidden = !author;
    if (author) {
      elements.from.href = localURL(item.sourcePostId ? `/${author.handle}/status/${item.sourcePostId}` : `/${author.handle}`);
      elements.from.querySelector("strong").textContent = author.name;
      avatar(elements.from.querySelector("img"), author.avatar);
    } else if (item.sourcePostId && item.sourcePostId !== item.id && !item.sourceLookup) {
      item.sourceLookup = true;
      void this.api.post(item.sourcePostId, this.life.signal).then(source => {
        if (!source || this.current !== item || this.life.signal.aborted) return;
        item.attribution = source;
        this.renderCaption(item, true);
      }).catch(() => {});
    }
    const scroll = preserve ? elements.caption.scrollTop : 0;
    elements.caption.replaceChildren();
    const text = (item.caption || "").replace(/&(amp|lt|gt);/g, (_, key) => ({ amp: "&", lt: "<", gt: ">" })[key]);
    let offset = 0;
    for (const tag of text.matchAll(/(?<![\p{L}\p{N}_])#[\p{L}\p{M}\p{N}_]+/gu)) {
      elements.caption.append(text.slice(offset, tag.index));
      const anchor = document.createElement("a");
      anchor.textContent = tag[0];
      anchor.href = localURL(`/hashtag/${encodeURIComponent(tag[0].slice(1))}`);
      elements.caption.append(anchor);
      offset = tag.index + tag[0].length;
    }
    elements.caption.append(text.slice(offset));
    elements.caption.scrollTop = scroll;
    this.updateCaptionButton();
    if (!preserve) void this.refreshFollow(item);
  }

  updateCaptionButton() {
    const { caption, more } = this.parts;
    const expanded = caption.hasAttribute("data-expanded");
    more.hidden = !expanded && caption.scrollHeight <= caption.clientHeight;
    more.textContent = expanded ? "Show less" : "Read more";
    more.setAttribute("aria-expanded", String(expanded));
  }

  followUI(state, message = "") {
    const { follow, "follow-status": status } = this.parts;
    follow.textContent = ({
      following: "Following", "not-following": "Follow", unknown: "Retry status",
      loading: "Checking…", requested: "Requested",
    })[state];
    follow.disabled = state === "loading" || this.followPending.has(this.current?.handle.toLowerCase());
    if (state === "loading" || state === "unknown") follow.removeAttribute("aria-pressed");
    else follow.setAttribute("aria-pressed", String(state !== "not-following"));
    status.hidden = !message;
    status.textContent = message;
  }

  async readFollow(item, signal) {
    const info = await this.api.relationship(item.handle, signal);
    if (item.accountId && info.accountId !== item.accountId) throw new Error("X returned a different account.");
    return info;
  }

  async refreshFollow(item) {
    this.followRead?.abort();
    this.relationshipState = null;
    this.followUI("loading");
    if (this.followPending.has(item.handle.toLowerCase())) return;
    const read = new AbortController();
    this.followRead = read;
    try {
      const info = await this.readFollow(item, read.signal);
      if (read.signal.aborted || this.current !== item) return;
      this.relationshipState = info.state;
      this.followUI(info.state);
    } catch (error) {
      if (!read.signal.aborted && this.current === item) this.followUI("unknown", error.message);
    }
  }

  async toggleFollow() {
    const item = this.current;
    if (!item) return;
    const key = item.handle.toLowerCase();
    if (this.followPending.has(key)) return;
    if (!this.relationshipState) { await this.refreshFollow(item); return; }
    const displayed = this.relationshipState;
    this.followPending.add(key);
    this.followUI("loading");
    let state, message = "";
    try {
      const before = await this.readFollow(item);
      if (this.current !== item || this.life.signal.aborted) return;
      state = before.state;
      if (before.state !== displayed) {
        message = "The follow state changed on X. Check it and try again.";
        return;
      }
      const active = before.state === "not-following";
      await this.api.follow(before.accountId, active);
      let updated = await this.readFollow(item);
      if (updated.state === before.state) {
        await delay(400);
        updated = await this.readFollow(item);
      }
      state = updated.state;
      if (state === before.state) message = "X has not confirmed the follow change.";
    } catch (error) {
      state = (await this.readFollow(item).catch(() => null))?.state;
      message = error.message;
    } finally {
      this.followPending.delete(key);
      if (!this.life.signal.aborted && this.current === item) {
        this.relationshipState = state || null;
        this.followUI(state || "unknown", message);
      } else if (!this.life.signal.aborted && this.current?.handle.toLowerCase() === key) {
        void this.refreshFollow(this.current);
      }
    }
  }

  reveal() {
    clearTimeout(this.idleTimer);
    this.host.removeAttribute("data-idle");
    if (this.fullscreen && this.playing) this.idleTimer = setTimeout(() => {
      const focus = this.root.activeElement;
      if (this.fullscreen && this.playing && this.parts.menu.hidden &&
          !(this.parts.controls.contains(focus) && focus.matches(":focus-visible"))) this.host.setAttribute("data-idle", "");
    }, 2200);
  }

  async toggleFullscreen() {
    if (this.fullscreenPending) return;
    this.fullscreenPending = true;
    try {
      if (document.fullscreenElement === this.host) await document.exitFullscreen();
      else if (this.fullscreen) this.host.removeAttribute("data-expanded");
      else {
        try { await this.host.requestFullscreen(); }
        catch { if (!this.life.signal.aborted) this.host.setAttribute("data-expanded", ""); }
      }
    } finally {
      this.fullscreenPending = false;
      this.fullscreenChanged();
    }
  }

  fullscreenChanged() {
    const button = this.parts.fullscreen;
    button.setAttribute("aria-pressed", String(this.fullscreen));
    button.textContent = this.fullscreen ? "Exit fullscreen" : "Fullscreen";
    this.reveal();
  }

  resetTaps(hide = false) {
    this.pressedAt = null;
    this.tapCount = 0;
    clearTimeout(this.tapTimer);
    if (hide) {
      clearTimeout(this.menuTimer);
      this.parts.menu.hidden = true;
    }
  }

  openMenu() {
    this.parts.menu.hidden = false;
    clearTimeout(this.menuTimer);
    this.menuTimer = setTimeout(() => { this.resetTaps(true); this.reveal(); }, 4000);
  }

  keyDown(event) {
    const target = event.composedPath()[0];
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        target?.matches?.("input, textarea, select, [contenteditable='true'], [role='textbox']")) return;
    const key = event.key.toLowerCase();
    const directions = { a: -1, arrowleft: -1, d: 1, arrowright: 1 };
    if (this.mode === "related") Object.assign(directions, { arrowup: -1, arrowdown: 1 });
    if (key === " " && target?.closest?.("button, a")) return;
    if (!(key in directions) && !["s", "f", "escape", " "].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    this.reveal();
    if (event.repeat) return;
    if (key in directions) void this.navigate(this.index + directions[key]);
    else if (key === "f") void this.toggleFullscreen();
    else if (key === " ") this.togglePlayback();
    else if (key === "escape") {
      if (this.fullscreen) void this.toggleFullscreen();
      else if (!this.parts.menu.hidden) this.resetTaps(true);
      else this.close();
    } else if (this.pressedAt == null) {
      this.openMenu();
      clearTimeout(this.tapTimer);
      this.pressedAt = performance.now();
    }
  }

  keyUp(event) {
    if (event.key.toLowerCase() !== "s" || this.pressedAt == null) return;
    event.preventDefault();
    event.stopPropagation();
    const duration = performance.now() - this.pressedAt;
    this.pressedAt = null;
    this.openMenu();
    if (duration >= 700) { this.resetTaps(); return; }
    this.tapCount = (this.tapCount || 0) + 1;
    this.tapTimer = setTimeout(() => {
      const count = this.tapCount;
      this.resetTaps();
      if (count === 2) void this.setLike();
    }, 420);
  }

  listen() {
    const p = this.parts;
    const { signal } = this.life;
    const on = (target, type, listener, options = {}) => target.addEventListener(type, listener, { ...options, signal });
    const click = (key, action) => on(p[key], "click", action);
    click("close", () => this.close());
    click("play", () => this.togglePlayback());
    click("mute", () => {
      this.muted = !this.muted;
      if (this.media?.tagName === "VIDEO") this.media.muted = this.muted;
      p.mute.textContent = this.muted ? "Unmute" : "Mute";
    });
    click("like", () => void this.setLike());
    click("menu-like", () => { this.resetTaps(); void this.setLike(); });
    for (const key of ["back", "previous"]) click(key, () => { if (!this.loading) void this.navigate(this.index - 1); });
    for (const key of ["forward", "next"]) click(key, () => { if (!this.loading) void this.navigate(this.index + 1); });
    click("fullscreen", () => void this.toggleFullscreen());
    click("follow", () => void this.toggleFollow());
    click("copy-link", () => void this.copyPostLink(false));
    click("copy-embed", () => void this.copyPostLink(true));
    const toggleCaption = () => {
      if (p.more.hidden) return;
      p.caption.toggleAttribute("data-expanded");
      p.caption.scrollTop = 0;
      this.updateCaptionButton();
    };
    click("more", toggleCaption);
    click("caption", event => { if (!event.target.closest("a") && !p.caption.hasAttribute("data-expanded")) toggleCaption(); });
    click("backdrop", event => {
      if (!this.fullscreen && [p.frame, p.backdrop].includes(event.target)) this.close();
    });
    on(p.progress, "input", () => {
      const video = this.media;
      if (video?.tagName === "VIDEO" && Number.isFinite(video.duration)) video.currentTime = Number(p.progress.value) / 1000 * video.duration;
    });
    on(p.volume, "input", () => {
      this.volume = Number(p.volume.value);
      this.muted = this.volume === 0;
      if (this.media?.tagName === "VIDEO") { this.media.volume = this.volume; this.media.muted = this.muted; }
    });
    on(p.speed, "change", () => { this.rate = Number(p.speed.value); if (this.media?.tagName === "VIDEO") this.media.playbackRate = this.rate; });
    on(p.media, "click", event => {
      if (event.target !== this.media || event.target.tagName !== "VIDEO") return;
      clearTimeout(this.clickTimer);
      if (event.detail < 2) this.clickTimer = setTimeout(() => this.togglePlayback(), 500);
    });
    on(p.media, "dblclick", event => {
      if (event.target !== this.media || event.target.tagName !== "VIDEO") return;
      event.preventDefault();
      clearTimeout(this.clickTimer);
      void this.setLike(true);
    });
    on(p.stage, "pointermove", event => {
      if (event.pointerType !== "mouse") return;
      p.frame.setAttribute("data-pointer", "");
      clearTimeout(this.edgeTimer);
      this.edgeTimer = setTimeout(() => p.frame.removeAttribute("data-pointer"), 900);
    });
    on(p.stage, "pointerleave", () => p.frame.removeAttribute("data-pointer"));
    for (const name of ["pointermove", "pointerdown", "focusin", "focusout"]) on(this.root, name, () => this.reveal());
    if (this.mode === "related") {
      on(this.root, "wheel", event => {
        if (p.card.contains(event.target) || event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        event.preventDefault();
        const now = performance.now();
        const direction = Math.sign(event.deltaY);
        const oneGesture = now - (this.lastWheel || 0) < 180 && direction === this.wheelDirection;
        this.lastWheel = now;
        this.wheelDirection = direction;
        if (!oneGesture && direction && !this.loading) void this.navigate(this.index + direction);
      }, { passive: false });
      on(p.stage, "touchstart", event => { this.touchY = event.touches.length === 1 ? event.touches[0].clientY : null; }, { passive: true });
      on(p.stage, "touchend", event => {
        if (this.touchY == null || event.touches.length) return;
        const delta = this.touchY - event.changedTouches[0].clientY;
        this.touchY = null;
        if (Math.abs(delta) >= 48 && !this.loading) { event.preventDefault(); void this.navigate(this.index + Math.sign(delta)); }
      }, { passive: false });
      on(p.stage, "touchcancel", () => { this.touchY = null; });
    }
    on(document, "fullscreenchange", () => this.fullscreenChanged());
    on(document, "keydown", event => this.keyDown(event), { capture: true });
    on(document, "keyup", event => this.keyUp(event), { capture: true });
    on(window, "blur", () => this.resetTaps());
    on(window, "focus", () => { if (this.current) { void this.refreshFollow(this.current); this.refreshLike(); } });
    const resize = new ResizeObserver(() => { this.updatePlayback(); this.updateCaptionButton(); });
    resize.observe(p.stage);
    resize.observe(p.caption);
    signal.addEventListener("abort", () => resize.disconnect(), { once: true });
    const changeSettings = (changes, area) => {
      if (area !== "local" || !changes.videoPlayback) return;
      this.settings.videoPlayback = changes.videoPlayback.newValue;
      if (this.media?.tagName === "VIDEO") this.media.loop = this.settings.videoPlayback === "loop";
      if (this.settings.videoPlayback === "loop") { this.cancelWait?.(); this.releasePreload(); }
      else void this.warmNext(this.navigation);
    };
    browser.storage.onChanged.addListener(changeSettings);
    signal.addEventListener("abort", () => browser.storage.onChanged.removeListener(changeSettings), { once: true });
  }

  close() {
    if (this.life.signal.aborted) return;
    this.life.abort();
    this.followRead?.abort();
    this.resetTaps(true);
    for (const timer of [this.clickTimer, this.idleTimer, this.edgeTimer]) clearTimeout(timer);
    this.cancelWait?.();
    this.releasePreload();
    this.unmountMedia();
    if (document.fullscreenElement === this.host) void document.exitFullscreen().catch(() => {});
    this.host.remove();
    this.onClose();
  }
}
