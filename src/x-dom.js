import { postIdentity } from "./model.js";

const owned = (article, selector) => [...article.querySelectorAll(selector)]
  .filter(node => node.closest("article") === article);

export function identityOf(article) {
  for (const stamp of owned(article, "time")) {
    const anchor = stamp.closest("a");
    const post = anchor && postIdentity(anchor.pathname);
    if (post) return post;
  }
  return null;
}

export function articleFor(id) {
  return [...document.querySelectorAll("article")].find(article => identityOf(article)?.id === id);
}

function localPost(article, identity, element, kind) {
  const profile = owned(article, '[data-testid="User-Name"] a').find(link =>
    link.pathname.toLowerCase() === `/${identity.handle.toLowerCase()}` &&
    link.textContent.trim() && !link.textContent.trim().startsWith("@"));
  const avatar = owned(article, "a img").find(image =>
    image.closest("a")?.pathname.toLowerCase() === `/${identity.handle.toLowerCase()}` &&
    (image.currentSrc || image.src).startsWith("https://pbs.twimg.com/profile_images/"));
  const text = owned(article, '[data-testid="tweetText"]')[0];
  return {
    ...identity, element, kind,
    source: element?.currentSrc || element?.src || (kind === "video" ? element?.querySelector("source")?.src : undefined),
    name: profile?.textContent.trim() || identity.handle,
    avatar: avatar?.currentSrc || avatar?.src,
    caption: text?.innerText || "",
  };
}

export function postFromClick(event) {
  if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const surface = target.closest('video, [data-testid="videoPlayer"], [data-testid="videoComponent"]');
  if (!surface) return null;
  const control = target.closest('button, [role="button"], input');
  if (control && control !== surface && !["playButton", "videoPlayer", "videoComponent"].includes(control.dataset.testid)) return null;
  const article = surface.closest("article");
  if (!article) return null;
  const mediaLink = surface.closest('a[href*="/status/"]');
  const identity = mediaLink ? postIdentity(mediaLink.pathname) : identityOf(article);
  if (!identity) return null;
  return localPost(article, identity, surface.matches("video") ? surface : surface.querySelector("video"), "video");
}

export function timelineItems(includeImages) {
  const clips = [];
  for (const article of document.querySelectorAll("article")) {
    const identity = identityOf(article);
    if (!identity) continue;
    const nodes = owned(article, includeImages ? 'video, [data-testid="tweetPhoto"] img' : "video");
    for (const element of nodes) {
      const kind = element.tagName === "VIDEO" ? "video" : "image";
      const item = localPost(article, identity, element, kind);
      if (kind === "image" && !item.source?.startsWith("https://pbs.twimg.com/media/")) continue;
      clips.push(item);
    }
  }
  return clips;
}

export function likeControl(id) {
  const article = articleFor(id);
  return article && owned(article, '[data-testid="like"], [data-testid="unlike"]')
    .find(button => !button.matches(':disabled, [aria-disabled="true"]'));
}

export function takeVideo(video) {
  const marker = document.createComment("XScroll video position");
  const parent = video.parentNode;
  const settings = {
    controls: video.controls, muted: video.muted, loop: video.loop,
    volume: video.volume, playbackRate: video.playbackRate,
  };
  const inline = video.getAttribute("playsinline");
  parent.insertBefore(marker, video);
  return () => {
    video.pause();
    if (marker.parentNode) marker.replaceWith(video);
    else video.remove();
    Object.assign(video, settings);
    if (inline === null) video.removeAttribute("playsinline");
    else video.setAttribute("playsinline", inline);
  };
}
