import { handlePattern, postIdPattern } from "./model.js";

const operations = new Set(["ImmersiveMedia", "TweetResultByRestId", "FavoriteTweet", "UnfavoriteTweet", "UserByScreenName"]);
const bundlePath = /^https:\/\/abs\.twimg\.com\/responsive-web\/[\w-]+\/[\w.-]+\.js$/;
const mediaOrigin = /^https:\/\/video\.twimg\.com\//;

export function parseBundle(source) {
  const entries = new Map();
  const pattern = /\bqueryId\s*:\s*["']([\w-]+)["']\s*,\s*operationName\s*:\s*["'](\w+)["']/g;
  const definitions = [...source.matchAll(pattern)];
  for (let index = 0; index < definitions.length; index++) {
    const match = definitions[index];
    const [, id, name] = match;
    if (!operations.has(name)) continue;
    const fields = source.slice(match.index + match[0].length,
      Math.min(definitions[index + 1]?.index ?? Infinity, match.index + 2200));
    const readKeys = key => [...(new RegExp(`\\b${key}\\s*:\\s*\\[([^\\]]*)\\]`).exec(fields)?.[1] || "")
      .matchAll(/["']([\w]+)["']/g)].map(result => result[1]);
    entries.set(name, { id, features: readKeys("featureSwitches"), toggles: readKeys("fieldToggles") });
  }
  return {
    authorization: /["'](Bearer A[\w%+/=.-]{24,})["']/.exec(source)?.[1],
    entries,
  };
}

function account(result) {
  const user = result?.result || result;
  const handle = user?.core?.screen_name || user?.legacy?.screen_name || user?.screen_name;
  if (!handlePattern.test(handle || "")) return null;
  return {
    handle,
    name: user.core?.name || user.legacy?.name || user.name || handle,
    avatar: user.avatar?.image_url || user.legacy?.profile_image_url_https || user.profile_image_url_https,
    accountId: user.rest_id || user.legacy?.id_str || user.id_str,
  };
}

export function decodePost(value) {
  const entry = value?.tweet || value;
  const repost = entry?.retweeted_status_result?.result || entry?.legacy?.retweeted_status_result?.result;
  const post = repost?.tweet || repost || entry;
  const legacy = post?.legacy;
  const author = account(post?.core?.user_results?.result);
  const id = post?.rest_id || legacy?.id_str;
  if (!author || typeof id !== "string" || !postIdPattern.test(id)) return null;
  const media = (legacy?.extended_entities?.media || legacy?.entities?.media || [])
    .find(asset => asset.type === "video" || asset.type === "animated_gif");
  const clips = (media?.video_info?.variants || [])
    .filter(asset => asset.content_type === "video/mp4" && mediaOrigin.test(asset.url))
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
  const caption = post.note_tweet?.note_tweet_results?.result?.text || legacy?.full_text || "";
  const originalAuthor = account(media?.additional_media_info?.source_user) ||
    account(media?.additional_media_info?.source_user_results);
  const sourcePostId = typeof media?.source_status_id_str === "string" && postIdPattern.test(media.source_status_id_str)
    ? media.source_status_id_str : (repost && !originalAuthor ? id : undefined);
  return {
    id, ...author, kind: "video", source: clips[0]?.url,
    caption: media?.url && caption.endsWith(media.url) ? caption.slice(0, -media.url.length).trimEnd() : caption,
    liked: legacy?.favorited === true,
    attribution: originalAuthor || (repost && (!sourcePostId || sourcePostId === id) ? author : undefined),
    sourcePostId,
  };
}

export function readRecommendations(data) {
  const items = new Map();
  let cursor;
  const stack = [data];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (typeof node.cursorType === "string" && node.cursorType.toLowerCase() === "bottom") cursor = node.value;
    const result = node.tweet_results?.result || node.tweetResult?.result || node.tweetResultByRestId?.result;
    if (result) {
      const clip = decodePost(result);
      if (clip?.source && !items.has(clip.id)) items.set(clip.id, clip);
      continue;
    }
    for (const child of Object.values(node).reverse()) stack.push(child);
  }
  return { items: [...items.values()], cursor: typeof cursor === "string" ? cursor : undefined };
}

export class XWeb {
  #operations = new Map();
  #bundleReads = new Map();
  #authorization;
  #discovery;

  #readBundle(url) {
    if (!this.#bundleReads.has(url)) {
      this.#bundleReads.set(url, browser.runtime.sendMessage({ type: "scrollx:bundle", url }).then(source => {
        const parsed = parseBundle(typeof source === "string" ? source : "");
        this.#authorization ||= parsed.authorization;
        for (const [name, entry] of parsed.entries) {
          if (!this.#operations.has(name)) this.#operations.set(name, entry);
        }
      }).catch(() => {}));
    }
    return this.#bundleReads.get(url);
  }

  async #discover() {
    const scripts = [...document.scripts];
    const loaded = [...new Set([...scripts.map(script => script.src), ...performance.getEntriesByType("resource").map(entry => entry.name)])]
      .filter(url => bundlePath.test(url));
    const main = loaded.find(url => /\/main\./.test(url));
    if (main) await this.#readBundle(main);
    const immersive = loaded.find(url => /\/bundle\.ImmersiveMediaViewer\./.test(url));
    if (immersive) await this.#readBundle(immersive);
    if (!immersive && main && !this.#operations.has("ImmersiveMedia")) {
      const runtime = scripts.filter(script => !script.src).map(script => script.textContent).join("\n");
      const key = /(?:^|[{,])\s*(\d+):\s*["']bundle\.ImmersiveMediaViewer["']/.exec(runtime)?.[1];
      const hash = key && new RegExp(`(?:^|[{,])\\s*${key}:\\s*["']([a-f0-9]{8,32})["']`).exec(runtime)?.[1];
      if (hash) {
        for (const suffix of ["a", ""]) {
          await this.#readBundle(new URL(`bundle.ImmersiveMediaViewer.${hash}${suffix}.js`, main).href);
          if (this.#operations.has("ImmersiveMedia")) break;
        }
      }
    }
    for (let start = 0; start < loaded.length && this.#operations.size < operations.size; start += 8) {
      await Promise.all(loaded.slice(start, start + 8).map(url => this.#readBundle(url)));
    }
  }

  async #initialise() {
    this.#discovery ||= this.#discover().finally(() => { this.#discovery = null; });
    await this.#discovery;
  }

  #headers() {
    const token = document.cookie.split(";").map(part => part.trim()).find(part => part.startsWith("ct0="))?.slice(4);
    if (!token || !this.#authorization) throw new Error("An active X session is required.");
    return {
      authorization: this.#authorization, "x-csrf-token": token,
      "x-twitter-auth-type": "OAuth2Session", "x-twitter-active-user": "yes",
    };
  }

  async #fetch(path, options, signal) {
    const timeout = AbortSignal.timeout(10000);
    const response = await fetch(new URL(path, location.origin), {
      ...options, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      credentials: "same-origin", redirect: "error", cache: "no-store",
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload || payload.errors?.length) {
      const code = payload?.errors?.[0]?.code;
      const error = new Error(`X did not confirm the request (HTTP ${response.status}${Number.isInteger(code) ? `, code ${code}` : ""}).`);
      error.code = code;
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  async #graphql(name, variables, { write = false, signal } = {}) {
    if (!this.#operations.has(name) || !this.#authorization) await this.#initialise();
    signal?.throwIfAborted();
    const op = this.#operations.get(name);
    if (!op) throw new Error("This feature is unavailable in the current X web client.");
    const path = `/i/api/graphql/${op.id}/${name}`;
    const headers = this.#headers();
    if (write) {
      return this.#fetch(path, {
        method: "POST", headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ variables, queryId: op.id }),
      }, signal);
    }
    const params = new URLSearchParams({ variables: JSON.stringify(variables) });
    if (op.features.length) params.set("features", JSON.stringify(Object.fromEntries(op.features.map(key => [key, true]))));
    if (op.toggles.length) params.set("fieldToggles", JSON.stringify(Object.fromEntries(op.toggles.map(key => [key, false]))));
    return this.#fetch(`${path}?${params}`, { headers }, signal);
  }

  async recommendations(seed, cursor, signal) {
    const variables = { pinned_tweet_id: seed.id, page_name: seed.handle, includePromotedContent: false };
    if (cursor) variables.cursor = cursor;
    const { data } = await this.#graphql("ImmersiveMedia", variables, { signal });
    if (!data) throw new Error("X returned no recommendation data.");
    return readRecommendations(data);
  }

  async post(id, signal) {
    const { data } = await this.#graphql("TweetResultByRestId", { tweetId: id, withCommunity: false }, { signal });
    const post = decodePost(data?.tweetResult?.result || data?.tweetResultByRestId?.result);
    return post?.id === id ? post : null;
  }

  async like(post, active) {
    const op = active ? "FavoriteTweet" : "UnfavoriteTweet";
    const key = active ? "favorite_tweet" : "unfavorite_tweet";
    try {
      const { data } = await this.#graphql(op, { tweet_id: post.id }, { write: true });
      if (data?.[key] !== "Done") throw new Error("X did not confirm the Like change.");
    } catch (error) {
      if (!(active && error.code === 139)) throw error;
    }
    return active;
  }

  async relationship(handle, signal) {
    const { data } = await this.#graphql("UserByScreenName", {
      screen_name: handle, withSafetyModeUserFields: true,
    }, { signal });
    const user = data?.user?.result || data?.user_result_by_screen_name?.result;
    const profile = account(user);
    const following = user?.relationship_perspectives?.following ?? user?.legacy?.following;
    const requested = user?.relationship_perspectives?.follow_request_sent ?? user?.legacy?.follow_request_sent;
    if (profile?.handle.toLowerCase() !== handle.toLowerCase() || typeof following !== "boolean" ||
        typeof profile.accountId !== "string" || !postIdPattern.test(profile.accountId)) {
      throw new Error("X did not provide this account’s follow status.");
    }
    return { accountId: profile.accountId, state: following ? "following" : requested ? "requested" : "not-following" };
  }

  async follow(accountId, active) {
    if (typeof accountId !== "string" || !postIdPattern.test(accountId)) throw new Error("The account could not be identified.");
    const operation = active ? "create" : "destroy";
    await this.#fetch(`/i/api/1.1/friendships/${operation}.json`, {
      method: "POST",
      headers: { ...this.#headers(), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ user_id: accountId }),
    });
  }
}
