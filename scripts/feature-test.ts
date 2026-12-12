import assert from "node:assert/strict";
const memory = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k),
} });
const { BriefCache } = await import("../src/lib/briefCache");
const clock = Date.now;
let now = clock();
Date.now = () => now;
const cache = new BriefCache<number>(2, 100);
cache.set("a", 1); cache.set("b", 2);
assert.equal(cache.get("a"), 1);
cache.set("c", 3);
assert.equal(cache.get("b"), undefined); // bounded LRU
now += 101;
assert.equal(cache.get("a"), undefined); // expired links are never reused
cache.set("d", 4); cache.clear();
assert.equal(cache.get("d"), undefined);
Date.now = clock;
const store = await import("../src/lib/store");
const progress = await import("../src/lib/progress");
const { parsePayload, parseDesktopHtml, biliSources, cleanSnapshot } = await import("../src/web/parse");
const { mediaUrl, videoId, channelLink } = await import("../src/web/model");
const v = { id: "testvideo01", title: "fixture", channel: "author" };
progress.recordPosition("yt:testvideo01", 21, 100);
assert.equal(progress.positionOf("yt:testvideo01"), 0);
store.toggleYTList("favorites", v);
progress.recordPosition("yt:testvideo01", 21.9, 100);
assert.equal(progress.positionOf("yt:testvideo01"), 21);
assert.equal(store.editYTList("Music", undefined, v), "");
assert.notEqual(store.editYTList("music"), "");
store.toggleYTList("favorites", v);
assert.equal(progress.positionOf("yt:testvideo01"), 21);
store.deleteYTList(store.getPrefs().ytLists.find((l) => l.name === "Music")!.id);
assert.equal(progress.positionOf("yt:testvideo01"), 0);
assert.equal(Object.keys(store.getPrefs().ytListVideos).length, 0);
for (let i = 0; i < 200; i++) store.toggleYTList("favorites", { ...v, id: `v${i}` });
assert.equal(store.getPrefs().ytLists[0].ids.length, 80);
assert.equal(Object.keys(store.getPrefs().ytListVideos).length, 80);
for (let i = 0; i < 20; i++) store.setSpeed("yt", 1.01 + i / 100, "save");
assert.equal(store.getPrefs().ytCustomSpeeds.length, 8);
store.setSpeed("yt", 10); assert.equal(store.getPrefs().ytSpeed, 4);
store.setSpeed("yt", NaN); assert.equal(store.getPrefs().ytSpeed, 1);
store.toggleWebMark("douyin", { id: "1234567890", title: "v", author: "a", sources: ["SECRET"] } as any, "favorite");
assert.equal(JSON.stringify(store.getPrefs().webSaved).includes("SECRET"), false);
progress.recordPosition("douyin:1234567890", 40, 100);
store.toggleWebMark("douyin", { id: "1234567890", title: "v", author: "a" }, "later");
store.toggleWebMark("douyin", { id: "1234567890", title: "v", author: "a" }, "favorite");
assert.equal(progress.positionOf("douyin:1234567890"), 40);
progress.recordPosition("douyin:1234567890", 99, 100);
assert.equal(progress.positionOf("douyin:1234567890"), 0);
assert.equal(mediaUrl("bili", "https://evil.test/v.mp4"), undefined);
assert.equal(mediaUrl("bili", "https://foo.bilivideo.com.evil.test/v.mp4"), undefined);
assert.equal(mediaUrl("bili", "https://foo.bilivideo.com/v.mp4"), "https://foo.bilivideo.com/v.mp4");
assert.equal(channelLink("douyin", "https://evil.test/channel/music"), undefined);
assert.equal(videoId("bili", "BV1234567890"), "BV1234567890");
const dy = { aweme_id: "123456789012345", desc: "hi", author: { nickname: "a" }, video: { duration: 12000, play_addr: { url_list: ["https://v.douyinvod.com/video.mp4"] } } };
assert.equal(parsePayload("douyin", { data: [dy] })[0].sources?.length, 1);
assert.equal(parsePayload("douyin", { awemeId: "123456789012345", desc: "camel", video: { playAddrH264: { urlList: ["https://v.douyinvod.com/h264.mp4"] } } })[0].sources?.[0].src, "https://v.douyinvod.com/h264.mp4");
assert.equal(parseDesktopHtml("douyin", `<script id="RENDER_DATA">${encodeURIComponent(JSON.stringify(dy))}</script>`)[0].duration, 12);
assert.equal(parsePayload("kuaishou", { feeds: [{ author: { name: "a" }, photo: { id: "abcdef12", caption: "v", photoUrl: "https://v.kwaivideo.com/v.mp4" } }] })[0].author, "a");
assert.equal(biliSources({ data: { format: "flv", durl: [{ url: "https://v.bilivideo.com/a.flv" }, { url: "https://v.bilivideo.com/b.flv" }] } }).length, 0);
assert.equal(biliSources({ data: { dash: { video: [{ codecs: "avc1", height: 720, baseUrl: "https://v.bilivideo.com/v.m4s" }], audio: [{ codecs: "mp4a", baseUrl: "https://v.bilivideo.com/a.m4s" }] } } })[0].audio, "https://v.bilivideo.com/a.m4s");
assert.equal(cleanSnapshot("bili", { videos: [{ id: "BV1234567890", sources: [{ src: "https://evil.test/v.mp4" }] }] }).videos[0].sources?.length, 0);
store.resetAll();
assert.equal(memory.has(progress.PROGRESS_KEY), false);
console.log("Feature fixtures passed: saved progress, bounds, lists, speeds, desktop parsing and URL safety.");
