export const defaults = Object.freeze({ videoPlayback: "advance", includeImages: false, imageIntervalSeconds: 3 });
export const historyLimit = 150;
export const postIdPattern = /^\d{1,25}$/;
export const handlePattern = /^[\w]{1,15}$/;

export function postIdentity(path) {
  const match = /^\/([\w]{1,15})\/status\/(\d{1,25})(?:\/|$)/.exec(path);
  return match && { handle: match[1], id: match[2] };
}

export function mediaKeys(item) {
  const media = /^(?:https:\/\/video\.twimg\.com\/(?:amplify_video|ext_tw_video)\/)(\d+)\//.exec(item.source || "");
  return [`post:${item.id}`, ...(media ? [`media:${media[1]}`] : [])];
}

export function recentHistory(existing, additions) {
  const valid = keys => Array.isArray(keys) ? keys.filter(key => /^(?:post|media):\d{1,25}$/.test(key)) : [];
  const newKeys = new Set(valid(additions));
  return [...new Set([...valid(existing).filter(key => !newKeys.has(key)), ...newKeys])].slice(-historyLimit);
}

export class RelatedQueue {
  constructor(start, history) {
    this.items = [start];
    this.recent = new Set(history);
    this.seen = new Set(mediaKeys(start));
    this.cursors = new Set();
    this.finished = false;
  }

  add({ items, cursor }) {
    for (const item of items) {
      const keys = mediaKeys(item);
      if (keys.some(key => this.seen.has(key) || this.recent.has(key))) continue;
      keys.forEach(key => this.seen.add(key));
      this.items.push(item);
    }
    this.finished = !cursor || this.cursors.has(cursor);
    if (cursor) this.cursors.add(cursor);
    this.cursor = cursor;
  }
}
