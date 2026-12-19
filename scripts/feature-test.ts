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
const { parsePayload, parseUsers, collectHashtags, parseDesktopHtml, biliSources, cleanSnapshot } = await import("../src/web/parse");
const { mediaUrl, videoId, channelLink } = await import("../src/web/model");
const { applyWebVideoFilters, webLocalSuggest, webHotSuggestions } = await import("../src/web/source");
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

// Douyin & Kuaishou TikTok-style store features (likes, follows, search history, speeds)
store.setSpeed("douyin", 1.35, "save");
assert.equal(store.getPrefs().douyinSpeed, 1.35);
assert.equal(store.getPrefs().douyinCustomSpeeds[0], 1.35);
store.setSpeed("kuaishou", 2.25, "save");
assert.equal(store.getPrefs().kuaishouSpeed, 2.25);
for (let i = 0; i < 25; i++) store.pushWebSearchHistory("douyin", `query-${i}`);
assert.equal(store.getPrefs().webSearchHistory.douyin.length, 20);
assert.equal(store.getPrefs().webSearchHistory.douyin[0], "query-24");
store.removeWebSearchHistory("douyin", "query-24");
assert.equal(store.getPrefs().webSearchHistory.douyin[0], "query-23");
store.clearWebSearchHistory("douyin");
assert.equal(store.getPrefs().webSearchHistory.douyin.length, 0);
store.toggleWebLike("douyin", { id: "1234567890", title: "dy", author: "a" });
assert.equal(store.getPrefs().webLikes.douyin.length, 1);
store.toggleWebFollow("kuaishou", { id: "u1", name: "ksuser" });
assert.equal(store.getPrefs().webFollows.kuaishou.length, 1);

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
assert.equal(videoId("kuaishou", "gaming"), undefined);
assert.equal(videoId("kuaishou", "https://www.kuaishou.com/short-video/3xabc12345"), "3xabc12345");
assert.equal(videoId("douyin", "https://www.douyin.com/?modal_id=7123456789012345"), "7123456789012345");

const dy = {
  aweme_id: "123456789012345",
  desc: "hi #音乐 #现场",
  author: { nickname: "a", sec_uid: "MS4wLjAB_test", avatar_thumb: { url_list: ["https://p3.douyinpic.com/a.jpg"] } },
  statistics: { digg_count: 520, comment_count: 30, share_count: 10, play_count: 9000 },
  music: { title: "原创背景音" },
  video: { duration: 12000, width: 720, height: 1280, play_addr: { url_list: ["https://v.douyinvod.com/video.mp4"] } },
};
const parsedDy = parsePayload("douyin", { data: [dy] })[0];
assert.equal(parsedDy.sources?.length, 1);
assert.equal(parsedDy.authorId, "MS4wLjAB_test");
assert.equal(parsedDy.likes, 520);
assert.equal(parsedDy.music, "原创背景音");
assert.equal(parsedDy.w, 720);
assert.equal(collectHashtags([parsedDy]).map((t) => t.name).join(","), "音乐,现场");
assert.equal(parseUsers("douyin", { user_list: [{ user_info: { sec_uid: "u1", nickname: "作者A", follower_count: 1234 } }] })[0].followers, 1234);

const nowSec = Math.floor(Date.now() / 1000);
const filtered = applyWebVideoFilters(
  [
    { id: "1", title: "old", author: "a", likes: 100, createTime: nowSec - 86400 * 10 },
    { id: "2", title: "new", author: "b", likes: 50, createTime: nowSec - 3600 },
    { id: "3", title: "hot", author: "c", likes: 999, createTime: nowSec - 7200 },
  ],
  "1",
  "7"
);
assert.deepEqual(filtered.map((x) => x.id), ["3", "2"]);
assert.ok(webLocalSuggest("douyin", "音乐").includes("音乐"));
assert.ok(webHotSuggestions("kuaishou", ["food"])[0].cat === "food");

assert.equal(parsePayload("douyin", { awemeId: "123456789012345", desc: "camel", video: { playAddrH264: { urlList: ["https://v.douyinvod.com/h264.mp4"] } } })[0].sources?.[0].src, "https://v.douyinvod.com/h264.mp4");
assert.equal(parseDesktopHtml("douyin", `<script id="RENDER_DATA">${encodeURIComponent(JSON.stringify(dy))}</script>`)[0].duration, 12);
assert.equal(parsePayload("kuaishou", { feeds: [{ author: { id: "ks1", name: "a" }, photo: { id: "abcdef12", caption: "v", likeCount: 88, photoUrl: "https://v.kwaivideo.com/v.mp4" } }] })[0].likes, 88);
assert.equal(biliSources({ data: { format: "flv", durl: [{ url: "https://v.bilivideo.com/a.flv" }, { url: "https://v.bilivideo.com/b.flv" }] } }).length, 0);
assert.equal(biliSources({ data: { dash: { video: [{ codecs: "avc1", height: 720, baseUrl: "https://v.bilivideo.com/v.m4s" }], audio: [{ codecs: "mp4a", baseUrl: "https://v.bilivideo.com/a.m4s" }] } } })[0].audio, "https://v.bilivideo.com/a.m4s");
assert.equal(cleanSnapshot("bili", { videos: [{ id: "BV1234567890", sources: [{ src: "https://evil.test/v.mp4" }] }] }).videos[0].sources?.length, 0);

// TV spatial focus navigation tests
const { pickSpatialNext } = await import("../src/tv/focus");
const cards = [
  { item: "top-left", rect: { left: 100, top: 100, right: 300, bottom: 220 } },
  { item: "top-right", rect: { left: 340, top: 100, right: 540, bottom: 220 } },
  { item: "bottom-left", rect: { left: 100, top: 260, right: 300, bottom: 380 } },
  { item: "bottom-right", rect: { left: 340, top: 260, right: 540, bottom: 380 } },
];
assert.equal(pickSpatialNext(cards[0].rect, cards.slice(1), "right"), "top-right");
assert.equal(pickSpatialNext(cards[0].rect, cards.slice(1), "down"), "bottom-left");
assert.equal(pickSpatialNext(cards[3].rect, cards.slice(0, 3), "left"), "bottom-left");
assert.equal(pickSpatialNext(cards[3].rect, cards.slice(0, 3), "up"), "top-right");

// VLESS URI, subscription parser & QR matrix tests
const { parseVlessUri, parseSubscriptionText } = await import("../src/lib/vless");
const { generateQrMatrix } = await import("../src/tv/qr");
const n1 = parseVlessUri("vless://11111111-2222-3333-4444-555555555555@example.com:443?encryption=none&security=tls&type=ws&host=cdn.example.com&path=%2Fws%3Fed%3D2048&sni=example.com#HK-WS");
assert.ok(n1);
assert.equal(n1.network, "ws");
assert.equal(n1.security, "tls");
assert.equal(n1.wsPath, "/ws?ed=2048");
assert.equal(n1.wsHost, "cdn.example.com");
assert.equal(n1.name, "HK-WS");
assert.equal(n1.unsupportedReason, undefined);

const nReality = parseVlessUri("vless://11111111-2222-3333-4444-555555555555@1.2.3.4:443?security=reality&type=tcp#Real");
assert.ok(nReality?.unsupportedReason);

const subLines = [
  "vless://11111111-2222-3333-4444-555555555555@us.example.com:443?type=ws&security=tls#Node1",
  "vless://11111111-2222-3333-4444-555555555555@jp.example.com:8443?type=tcp&security=tls#Node2",
].join("\n");
const b64Sub = Buffer.from(subLines, "utf8").toString("base64");
assert.equal(parseSubscriptionText(b64Sub).length, 2);

const clashYaml = `
proxies:
  - name: SG-VLESS
    type: vless
    server: sg.example.com
    port: 443
    uuid: 11111111-2222-3333-4444-555555555555
    network: ws
    tls: true
    servername: sg.example.com
    ws-opts:
      path: /vless
      headers:
        Host: sg.example.com
`;
const yamlParsed = parseSubscriptionText(clashYaml);
assert.equal(yamlParsed.length, 1);
assert.equal(yamlParsed[0].name, "SG-VLESS");
assert.equal(yamlParsed[0].wsPath, "/vless");

store.saveVlessSubscription(yamlParsed, "https://sub.example.com/list");
assert.equal(store.getPrefs().vlessNodes.length, 1);
assert.equal(store.getPrefs().vlessSubUrl, "https://sub.example.com/list");
store.clearVlessData();
assert.equal(store.getPrefs().vlessNodes.length, 0);

const qr = generateQrMatrix("http://192.168.1.50:41234/?t=abcdef123456");
assert.ok(qr.size >= 29 && qr.size <= 49);
assert.equal(qr.modules[0][0], true);
assert.equal(qr.modules[0][qr.size - 1], true);
assert.equal(qr.modules[qr.size - 1][0], true);

// Android 6.0 TV CSS & JS compatibility pipeline tests
const { transformCssForAndroid6, transformJsForAndroid6 } = await import("../scripts/android6-compat");
const compatCss = transformCssForAndroid6(`
  :root { --spacing: 0.25rem; --color-rose-500: oklch(0.645 0.246 16.439); }
  @property --tw-scale { syntax: "*"; inherits: false; }
  @supports (color: lab(0% 0 0)) { .b { color: oklab(0.7 0.1 0.1); } }
  @layer utilities {
    .a { inset: 0; padding: calc(var(--spacing) * 4); color: var(--color-rose-500); background-color: color-mix(in oklab, var(--color-rose-500) 20%, transparent); }
    :where(.space-y-2>:not(:last-child)) { margin-block-end: 8px; }
  }
`);
assert.equal(compatCss.includes("@layer"), false);
assert.equal(compatCss.includes("@property"), false);
assert.equal(compatCss.includes("oklch"), false);
assert.equal(compatCss.includes("oklab"), false);
assert.equal(compatCss.includes("color-mix"), false);
assert.equal(compatCss.includes(":where("), false);
assert.equal(compatCss.includes("var(--spacing)"), false);
assert.equal(compatCss.includes("var(--color-rose-500)"), false);
assert.ok(compatCss.includes("padding:1rem") || compatCss.includes("padding: 1rem"));
assert.ok(compatCss.includes("top:0") && compatCss.includes("rgba("));

const compatJs = await transformJsForAndroid6(`const f = async (x) => x?.a ?? 1; console.log(f());`);
assert.equal(compatJs.includes("?."), false);
assert.equal(compatJs.includes("??"), false);

// Douyin iesdouyin _ROUTER_DATA SSR parsing & TV spatial left-edge check
const routerHtml = `<html><script>window._ROUTER_DATA = {"loaderData":{"video_page":{"videoInfoRes":{"item_list":[{"aweme_id":"7333444555666777888","desc":"SSR测试","author":{"nickname":"测试号","sec_uid":"MS4wLjAB_test"},"video":{"play_addr":{"url_list":["https://v26-web.douyinvod.com/test.mp4"]}}}]}}}}</script></html>`;
const routerVideos = parseDesktopHtml("douyin", routerHtml, "7333444555666777888");
assert.equal(routerVideos.length, 1);
assert.equal(routerVideos[0].id, "7333444555666777888");
assert.ok(routerVideos[0].sources?.[0]?.src.includes("douyinvod.com"));

assert.equal(
  pickSpatialNext(
    { left: 20, top: 100, right: 220, bottom: 200 },
    [{ item: "rightCard", rect: { left: 260, top: 100, right: 460, bottom: 200 } }],
    "left"
  ),
  undefined
);

const { handleBackPress, setRootBackHandler } = await import("../src/lib/nav");
let backIntercepted = 0;
setRootBackHandler(() => {
  backIntercepted++;
  return backIntercepted === 1;
});
assert.equal(handleBackPress(), "handled");
assert.equal(handleBackPress(), "exit");
setRootBackHandler(null);

// Android 6.0 JS & CDN compatibility checks (no BigInt, expanded domestic CDN allowlist)
assert.ok(mediaUrl("kuaishou", "https://alimov2.a.kwimgs.com/upic/2026/01/01/test.mp4"));
assert.ok(mediaUrl("douyin", "https://aweme.snssdk.com/aweme/v1/play/?video_id=abc"));
assert.ok(mediaUrl("bili", "https://xy123.mcdn.bilivideo.cn/test.mp4"));
assert.ok(mediaUrl("bili", "https://cdn.szbdyd.com/test.mp4"));
const { ttVideoTimestamp } = await import("../src/lib/tiktok");
assert.equal(ttVideoTimestamp({ id: "7333444555666777888" }), 1707450616);
const { signTikTokQuery } = await import("../src/lib/tiktokSign");
const signedQuery = signTikTokQuery([["aid", "1988"], ["count", "12"]], { userAgent: "Mozilla/5.0" });
assert.ok(signedQuery.includes("X-Bogus=") && signedQuery.includes("X-Gnarly="));

store.resetAll();
assert.equal(memory.has(progress.PROGRESS_KEY), false);
console.log("Feature fixtures passed: saved progress, bounds, lists, speeds, TikTok-style Douyin/Kuaishou search & parsing, TV spatial nav, VLESS & QR, Android 6 compat, and URL safety.");
