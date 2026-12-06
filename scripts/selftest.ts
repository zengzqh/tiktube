// 自检脚本：用真实网络请求验证 YouTube / TikTok 的网页解析是否可用
//   npm run selftest
import { ytSearch, ytMore, ytWatch, ytComments, ytChannel, ytSuggest } from "../src/lib/youtube";
import { ttCreator, ttForYouPage, ttDetail, TTFeed, ttSearch, ttSearchVideos, ttSearchUsers, ttHashtag, ttSuggest } from "../src/lib/tiktok";

const ok = (n: string, c: boolean, extra = "") => console.log(`${c ? "PASS" : "FAIL"}  ${n} ${extra}`);

async function main() {
  const s = await ytSearch("funny cats");
  ok("YT 搜索", s.videos.length > 5, `videos=${s.videos.length} token=${!!s.token}`);
  console.log("   ", JSON.stringify(s.videos[0]));
  if (s.token) { const m = await ytMore(s.token); ok("YT 搜索翻页", m.videos.length > 3, `videos=${m.videos.length}`); }
  const sh = await ytSearch("funny cats #shorts");
  ok("YT Shorts", sh.shorts.length > 5, `shorts=${sh.shorts.length}`);
  console.log("   ", JSON.stringify(sh.shorts[0]));
  const w = await ytWatch(s.videos[0].id);
  ok("YT 观看页", !!w.title && w.related.length > 5, `title=${w.title.slice(0, 30)} related=${w.related.length} channel=${w.channel.name} handle=${w.channel.handle} views=${w.views}`);
  console.log("    desc:", (w.description || "").slice(0, 60), "| commentToken:", !!w.commentToken, w.commentCount);
  console.log("   ", JSON.stringify(w.related[0]));
  if (w.commentToken) {
    const c = await ytComments(w.commentToken);
    ok("YT 评论", c.comments.length > 3, `comments=${c.comments.length} more=${!!c.token}`);
    console.log("   ", JSON.stringify(c.comments[0]).slice(0, 200));
  }
  const ch = await ytChannel("@MrBeast");
  ok("YT 频道", ch.videos.length > 5, `name=${ch.name} videos=${ch.videos.length}`);
  console.log("   ", JSON.stringify(ch.videos[0]));
  const sg = await ytSuggest("猫");
  ok("YT 搜索建议", sg.length > 0, sg.join(","));

  const c = await ttCreator("khaby.lame", "funny");
  ok("TT 创作者", c.videos.length > 5 && !!c.videos[0].play, `videos=${c.videos.length} user=${c.user.nick} followers=${c.user.followers}`);
  console.log("   ", JSON.stringify({ ...c.videos[0], play: (c.videos[0].play || "").slice(0, 60), cover: (c.videos[0].cover || "").slice(0, 60) }));
  const fy = await ttForYouPage();
  ok("TT 网页推荐页", fy.length >= 1, `items=${fy.length}`);
  const dt = await ttDetail("scout2015", "6718335390845095173");
  ok("TT 视频详情", !!dt?.play, `play=${(dt?.play || "").slice(0, 50)} likes=${dt?.likes}`);
  const feed = new TTFeed();
  const f1 = await feed.more(3);
  ok("TT 推荐流", f1.length > 8, `videos=${f1.length} authors=${new Set(f1.map((v) => v.author)).size}`);
  const f2 = await feed.more(3);
  ok("TT 推荐流(第2批)", f2.length > 5, `videos=${f2.length}`);
  const ss = await ttSearch("funny cats");
  ok("TT 综合搜索", ss.videos.length > 0 || ss.users.length > 0, `users=${ss.users.length} videos=${ss.videos.length} tags=${ss.hashtags.length}`);
  const sv = await ttSearchVideos("dance");
  ok("TT 视频搜索", sv.videos.length > 0, `videos=${sv.videos.length} more=${!!sv.hasMore}`);
  const su = await ttSearchUsers("nasa");
  ok("TT 用户搜索", su.users.length > 0, `users=${su.users.slice(0, 5).map((u) => u.id).join(",")}`);
  const st = await ttHashtag("cat");
  ok("TT 话题页", st.videos.length > 0, `tag=#${st.info.name} videos=${st.videos.length} views=${st.info.views}`);
  const tsg = await ttSuggest("cat");
  ok("TT 搜索建议", tsg.length > 0, tsg.slice(0, 5).join(","));
}
main().catch((e) => { console.error("ERROR", e); process.exit(1); });
