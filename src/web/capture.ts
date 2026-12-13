// Bundled separately into Android assets. Runs in a disposable desktop WebView, never in the app.
import { mediaUrl, mergeUsers, mergeVideos, ORIGIN, videoId, type Site, type Video, type WebUser } from "./model";
import { parsePayload, parseUsers, readCards } from "./parse";

type DesktopWindow = Window & {
  __liteRead?: (id: string, page: number, last: boolean) => unknown;
  __APOLLO_STATE__?: unknown;
  __playinfo__?: unknown;
  __INITIAL_STATE__?: unknown;
  _ROUTER_DATA?: unknown;
  __INIT_PROPS__?: unknown;
};

function capture(site: Site, page: DesktopWindow) {
  const target = videoId(site, location.href);
  let videos: Video[] = [];
  let users: WebUser[] = [];
  let scrolls = 0;
  const collect = (data: unknown) => {
    if (!data) return;
    try {
      videos = mergeVideos(videos, parsePayload(site, data, target)).slice(-90);
      if (site !== "bili") users = mergeUsers(users, parseUsers(site, data)).slice(-40);
    } catch { /* unsupported payload */ }
  };
  const allowed = (url: string) => {
    try {
      const { origin, pathname, search } = new URL(url);
      if (site === "bili") {
        const bm = (search || "").match(/[?&]bvid=([^&]+)/);
        return origin === "https://api.bilibili.com" && /^\/x\/(web-interface|player)\//.test(pathname)
          && (!target || !bm || decodeURIComponent(bm[1]) === target);
      }
      if (origin !== ORIGIN[site]) return false;
      return site === "douyin"
        ? /^\/aweme\/v1\/web\/(aweme|tab|search|general|channel|discover|user|hot|challenge|sug)\//.test(pathname)
        : pathname === "/graphql";
    } catch { return false; }
  };
  const json = (s: string) => {
    if (!s || s.length > 5_000_000) return;
    try { collect(JSON.parse(s)); } catch { /* HTML, challenge or non-JSON response */ }
  };
  const originalFetch = window.fetch;
  if (originalFetch) window.fetch = async (...args) => {
    const response = await originalFetch(...args);
    if (allowed(response.url)) {
      try { void response.clone().text().then(json).catch(() => {}); } catch { /* already consumed */ }
    }
    return response;
  };
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (body) {
    this.addEventListener("load", () => {
      if (!allowed(this.responseURL)) return;
      if (this.responseType === "json") collect(this.response);
      else if (!this.responseType || this.responseType === "text") json(this.responseText);
    }, { once: true });
    return send.call(this, body);
  };
  const seen = new WeakSet<object>();
  page.__liteRead = (id, number, last) => {
    for (const value of [page.__APOLLO_STATE__, page.__playinfo__, page.__INITIAL_STATE__, page._ROUTER_DATA, page.__INIT_PROPS__]) {
      if (!value || typeof value !== "object" || seen.has(value)) continue;
      seen.add(value);
      collect(value);
    }
    const scripts = Array.prototype.slice.call(document.querySelectorAll("script#RENDER_DATA,script#__NEXT_DATA__"));
    for (let i = 0; i < scripts.length; i++) {
      const script = scripts[i];
      if (seen.has(script)) continue;
      seen.add(script);
      try { json(decodeURIComponent(script.textContent || "")); } catch { json(script.textContent || ""); }
    }
    const cards = readCards(site, document);
    if (id) {
      if (target !== id) return null;
      const match = mergeVideos(videos, cards.videos).find((v) => v.id === id);
      if (match?.sources?.length) return { videos: [match] };
      const player = document.querySelector("video");
      const src = mediaUrl(site, player?.currentSrc || player?.src || player?.querySelector("source")?.src);
      if (src && site !== "bili") return { videos: [{ id, title: document.title, ...match, sources: [{ src }] }] };
      return null;
    }
    const items = mergeVideos(videos, cards.videos);
    const userItems = mergeUsers(users, cards.users || []);
    if (!last && items.length < 1 && userItems.length < 1) return null;
    if (!last && scrolls < number - 1) {
      scrolls++;
      window.scrollTo(0, document.documentElement.scrollHeight);
      const parent = document.querySelector('a[href*="/video/"],a[href*="/short-video/"]');
      let el = parent?.parentElement;
      while (el && el !== document.body) {
        if (el.scrollHeight > el.clientHeight + 100) el.scrollTop = el.scrollHeight;
        el = el.parentElement;
      }
      return null;
    }
    if (items.length || userItems.length || last) {
      return { videos: items.slice(-45), channels: cards.channels.slice(0, 50), users: userItems.slice(0, 24) };
    }
    return null;
  };
}

if (window === top) {
  const site = (Object.keys(ORIGIN) as Site[]).find((s) => ORIGIN[s] === location.origin);
  if (site) capture(site, window);
  else if (location.origin === "https://search.bilibili.com") capture("bili", window);
}
