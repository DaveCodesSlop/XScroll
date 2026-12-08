import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { defaults, mediaKeys, postIdentity, recentHistory, RelatedQueue } from "../src/model.js";
import { decodePost, parseBundle, readRecommendations, XWeb } from "../src/x-web.js";
import { Viewer } from "../src/viewer.js";

const source = id => `https://video.twimg.com/ext_tw_video/${id}/clip.mp4`;
const item = (id, media) => ({ id, handle: "author", source: source(media) });
const record = (id, media) => ({
  rest_id: id,
  core: { user_results: { result: { rest_id: "789", core: { name: "Author", screen_name: "author" } } } },
  note_tweet: { note_tweet_results: { result: { text: "A longer caption #test" } } },
  legacy: { favorited: true, extended_entities: { media: [{
    type: "video",
    source_status_id_str: "765",
    additional_media_info: { source_user: { screen_name: "original", name: "Original" } },
    video_info: { variants: [
      { content_type: "application/x-mpegURL", url: "https://video.twimg.com/playlist" },
      { content_type: "video/mp4", bitrate: 100, url: source(media) },
      { content_type: "video/mp4", bitrate: 200, url: `${source(media)}?high=1` },
    ] },
  }] } },
});
const fixture = (id, media) => ({ tweet_results: { result: record(id, media) } });

test("post identity stays distinct from media and source attribution", () => {
  assert.deepEqual(postIdentity("/author/status/123/video/1"), { handle: "author", id: "123" });
  assert.equal(postIdentity("/author/video/123"), null);
  const clip = decodePost(record("123", "456"));
  assert.equal(clip.id, "123");
  assert.equal(clip.sourcePostId, "765");
  assert.equal(clip.attribution.handle, "original");
  assert.equal(clip.caption, "A longer caption #test");
  assert.equal(clip.source, source("456") + "?high=1");
  assert.deepEqual(mediaKeys(clip), ["post:123", "media:456"]);
});

test("reposts unwrap to the original post and recommendations preserve ordering", () => {
  const repost = { tweet_results: { result: { retweeted_status_result: { result: { tweet: record("3", "33") } } } } };
  const page = readRecommendations({ data: [fixture("1", "11"), repost, fixture("2", "22"), { cursorType: "Bottom", value: "next" }] });
  assert.deepEqual(page.items.map(clip => clip.id), ["1", "3", "2"]);
  assert.equal(page.cursor, "next");
});

test("bounded history keeps the deliberate seed and filters duplicate recommendations", () => {
  const history = recentHistory(Array.from({ length: 160 }, (_, i) => `post:${i}`), ["post:1", "media:20", "unknown"]);
  assert.equal(history.length, 150);
  assert.deepEqual(history.slice(-2), ["post:1", "media:20"]);
  const queue = new RelatedQueue(item("1", "10"), history);
  queue.add({ cursor: "a", items: [item("155", "12"), item("999", "20"), item("555", "30"), item("556", "30")] });
  assert.deepEqual(queue.items.map(clip => clip.id), ["1", "555"]);
  queue.add({ cursor: "a", items: [] });
  assert.equal(queue.finished, true);
});

test("only allowlisted operation definitions are extracted from public data", () => {
  const parsed = parseBundle(`"Bearer AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", {queryId:"op",operationName:"FavoriteTweet",metadata:{featureSwitches:["one"],fieldToggles:["two"]}},{queryId:"other",operationName:"CreateBookmark"}`);
  assert.deepEqual([...parsed.entries.keys()], ["FavoriteTweet"]);
  assert.deepEqual(parsed.entries.get("FavoriteTweet"), { id: "op", features: ["one"], toggles: ["two"] });
  assert.ok(parsed.authorization.startsWith("Bearer "));
});

test("web adapter uses the exact post ID for Like and separates follow state", async t => {
  const writes = [];
  const bundle = '"Bearer AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",' +
    ["ImmersiveMedia", "TweetResultByRestId", "FavoriteTweet", "UnfavoriteTweet", "UserByScreenName"]
      .map((name,index) => `{queryId:"id${index}",operationName:"${name}"}`).join(",");
  t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(url.origin, "https://x.com");
    assert.equal(request.credentials, "same-origin");
    const operation = url.pathname.split("/").at(-1);
    const params = url.searchParams.get("variables");
    if (operation === "ImmersiveMedia") {
      assert.equal(JSON.parse(params).pinned_tweet_id, "123");
      return { ok: true, json: async () => ({ data: [fixture("123", "456")] }) };
    }
    if (operation === "UserByScreenName") {
      assert.equal(JSON.parse(params).screen_name, "author");
      return { ok: true, json: async () => ({ data: { user: { result: {
        rest_id: "789", core: { screen_name: "author" }, relationship_perspectives: { following: false },
      } } } }) };
    }
    const key = operation === "FavoriteTweet" ? "favorite_tweet" : "unfavorite_tweet";
    writes.push([operation, JSON.parse(request.body).variables.tweet_id]);
    return { ok: true, json: async () => ({ data: { [key]: "Done" } }) };
  });
  const globals = {
    browser: { runtime: { sendMessage: async () => bundle } },
    document: { cookie: "ct0=fixture", scripts: [{ src: "https://abs.twimg.com/responsive-web/client-web/main.fixture.js" }] },
    location: { origin: "https://x.com" },
  };
  Object.assign(globalThis, globals);
  try {
    const api = new XWeb();
    const { items: [clip] } = await api.recommendations({ id: "123", handle: "author" });
    assert.equal(await api.like(clip, true), true);
    assert.equal(await api.like(clip, false), false);
    assert.deepEqual(await api.relationship("author"), { accountId: "789", state: "not-following" });
    assert.deepEqual(writes, [["FavoriteTweet", "123"], ["UnfavoriteTweet", "123"]]);
  } finally {
    for (const key of Object.keys(globals)) delete globalThis[key];
  }
});

test("retired triple taps and holds do not become Likes; navigation resets a pending gesture", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let elapsed = 100;
  t.mock.method(performance, "now", () => elapsed);
  const calls = [];
  const context = Object.assign(Object.create(Viewer.prototype), {
    parts: { menu: { hidden: true } },
    setLike: async () => { calls.push("like"); },
    reveal() {},
  });
  const event = { key: "s", composedPath: () => [{}], preventDefault() {}, stopPropagation() {} };
  function tap(duration = 45) {
    context.keyDown(event);
    elapsed += duration;
    context.keyUp(event);
    elapsed += 80;
  }
  tap(); tap(); tap();
  t.mock.timers.tick(421);
  assert.deepEqual(calls, []);
  tap(800);
  t.mock.timers.tick(421);
  assert.deepEqual(calls, []);
  tap(); tap();
  context.resetTaps(true);
  t.mock.timers.tick(421);
  assert.deepEqual(calls, []);
  tap(); tap();
  t.mock.timers.tick(421);
  assert.deepEqual(calls, ["like"]);
});

test("extension metadata uses a distinct ID and scoped entry points", async () => {
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.version, "0.1");
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.browser_specific_settings.gecko.id, "xscroll@local.invalid");
  assert.deepEqual(manifest.permissions, ["storage"]);
  assert.equal(defaults.videoPlayback, "advance");
  for (const path of [manifest.action.default_popup, ...manifest.background.scripts, ...manifest.content_scripts[0].js]) {
    assert.ok((await readFile(new URL(`../${path}`, import.meta.url))).length);
  }
});
